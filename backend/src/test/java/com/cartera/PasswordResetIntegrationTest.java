package com.cartera;

import com.cartera.repository.PasskeyChallengeRepository;
import com.cartera.repository.PasswordResetTokenRepository;
import com.cartera.repository.UserRepository;
import com.cartera.service.mail.EmailSender;
import com.cartera.service.market.composition.IsinLookup;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.after;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.atLeast;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Recuperar la contraseña de punta a punta: pedir el enlace, usarlo una vez y cerrar las sesiones abiertas. */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=",
        "app.public-url=https://cartera.test",
        "app.rate-limiting.enabled=false",
        "app.alerts.scheduler-enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class PasswordResetIntegrationTest {

    private static final String ORIGIN = "http://localhost:5173";
    /** Las llaves de acceso van ligadas al dominio público de la app (app.public-url). */
    private static final String PUBLIC_URL = "https://cartera.test";
    private static final String RP_ID = "cartera.test";
    private static final String COOKIE = "__Secure-cartera_refresh";
    private static final String PASSWORD = "una-contraseña-de-prueba-larga";
    private static final String NEW_PASSWORD = "otra-contraseña-distinta-larga";
    private static final Pattern LINK = Pattern.compile("https://cartera\\.test/reset-password\\?token=([A-Za-z0-9_-]+)");

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    @MockitoBean private IsinLookup isins;
    @MockitoBean private EmailSender mail;

    @Autowired private MockMvc mvc;
    @Autowired private JsonMapper json;
    @Autowired private PasswordResetTokenRepository resetTokens;
    @Autowired private UserRepository users;
    @Autowired private PasskeyChallengeRepository challenges;

    @Test
    void resetWithTheLinkChangesThePasswordAndClosesEverySession() throws Exception {
        String email = email("recuperar");
        String refreshA = register(email).getCookie(COOKIE).getValue();
        String refreshB = mvc.perform(login(email, PASSWORD)).andExpect(status().isOk())
                .andReturn().getResponse().getCookie(COOKIE).getValue();

        String token = requestLink(email);
        assertThat(resetTokens.findByTokenHash(token)).isEmpty(); // en la base solo está el hash

        mvc.perform(reset(token, "corta")).andExpect(status().isBadRequest());
        mvc.perform(reset("no-es-un-token", NEW_PASSWORD)).andExpect(status().isBadRequest());
        mvc.perform(reset(token, NEW_PASSWORD)).andExpect(status().isNoContent());

        // Un solo uso.
        mvc.perform(reset(token, "y-otra-contraseña-mas-larga")).andExpect(status().isBadRequest());
        // Las sesiones abiertas se cierran.
        mvc.perform(refresh(refreshA)).andExpect(status().isUnauthorized());
        mvc.perform(refresh(refreshB)).andExpect(status().isUnauthorized());
        mvc.perform(login(email, PASSWORD)).andExpect(status().isUnauthorized());
        mvc.perform(login(email, NEW_PASSWORD)).andExpect(status().isOk());
    }

    /**
     * Alguien abre una cuenta con el correo de otra persona (el registro no lo comprueba) y le añade su llave de acceso
     * y su Google. Cuando el dueño del correo recupera la cuenta, esas dos entradas desaparecen y se le avisa.
     */
    @Test
    void resetRemovesThePasskeysAndTheGoogleLinkOfWhoeverOpenedTheAccount() throws Exception {
        String email = email("pre-registro");
        String intruder = json.readTree(register(email).getContentAsString()).get("accessToken").asString();
        SoftAuthenticator intruderDevice = new SoftAuthenticator(PUBLIC_URL);
        addPasskey(intruder, intruderDevice);
        verify(mail, timeout(5_000)).send(argThat(e -> e.to().equals(email) && e.subject().contains("llave de acceso")));
        users.findByEmail(email).ifPresent(user -> {
            user.setGoogleSubject("google-del-intruso-" + UUID.randomUUID());
            users.save(user);
        });
        // Un registro de llave que el intruso dejó a medias antes del cambio.
        JsonNode pending = registrationOptions(intruder);

        mvc.perform(reset(requestLink(email), NEW_PASSWORD)).andExpect(status().isNoContent());

        // La llave del intruso ya no entra...
        JsonNode ceremony = json.readTree(mvc.perform(post("/api/auth/passkeys/login/options").header(HttpHeaders.ORIGIN, ORIGIN))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        Map<String, Object> signed = intruderDevice.get(ceremony.at("/options/publicKey/challenge").asString(), RP_ID);
        mvc.perform(post("/api/auth/passkeys/login").header(HttpHeaders.ORIGIN, ORIGIN).contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("requestId", ceremony.get("requestId").asString(), "credential", signed))))
                .andExpect(status().isUnauthorized());
        // ... ni queda vinculado su Google, ni vale el registro de llave que tenía a medias.
        assertThat(users.findByEmail(email).orElseThrow().getGoogleSubject()).isNull();
        assertThat(challenges.findById(pending.get("requestId").asString())).isEmpty();
        // El dueño entra con su contraseña nueva, no ve llaves y recibe el aviso de lo que se ha quitado.
        String owner = json.readTree(mvc.perform(login(email, NEW_PASSWORD)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString()).get("accessToken").asString();
        assertThat(json.readTree(mvc.perform(get("/api/users/me/passkeys").header(HttpHeaders.AUTHORIZATION, "Bearer " + owner))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString())).isEmpty();
        verify(mail, timeout(5_000)).send(argThat(e -> e.to().equals(email) && e.subject().contains("Has cambiado la contraseña")
                && e.text().contains("1 llave de acceso") && e.text().contains("el vínculo con Google")));
    }

    @Test
    void sameAnswerWhetherTheAccountExistsOrNot() throws Exception {
        String known = email("existe");
        register(known);
        String unknown = email("no-existe");

        String a = mvc.perform(forgot(unknown)).andExpect(status().isAccepted()).andReturn().getResponse().getContentAsString();
        String b = mvc.perform(forgot(known)).andExpect(status().isAccepted()).andReturn().getResponse().getContentAsString();
        assertThat(a).isEqualTo(b);
        verify(mail, timeout(5_000)).send(argThat(e -> e.to().equals(known)));
        verify(mail, after(300).never()).send(argThat(e -> e.to().equals(unknown)));
    }

    @Test
    void aNewLinkInvalidatesThePreviousOne() throws Exception {
        String email = email("dos-enlaces");
        register(email);
        mvc.perform(forgot(email)).andExpect(status().isAccepted());
        mvc.perform(forgot(email)).andExpect(status().isAccepted());
        ArgumentCaptor<EmailSender.Email> sent = ArgumentCaptor.forClass(EmailSender.Email.class);
        verify(mail, timeout(5_000).times(2)).send(argThat(e -> e.to().equals(email)));
        verify(mail, atLeast(2)).send(sent.capture());
        List<String> links = sent.getAllValues().stream().filter(e -> e.to().equals(email)).map(e -> token(e.text())).toList();

        mvc.perform(reset(links.get(0), NEW_PASSWORD)).andExpect(status().isBadRequest());
        mvc.perform(reset(links.get(1), NEW_PASSWORD)).andExpect(status().isNoContent());
    }

    @Test
    void badRequestsAreRejected() throws Exception {
        mvc.perform(post("/api/auth/password/forgot").header(HttpHeaders.ORIGIN, ORIGIN)
                .contentType(MediaType.APPLICATION_JSON).content("{\"email\":\"no-es-un-correo\"}"))
                .andExpect(status().isBadRequest());
        // Desde otra web, no.
        mvc.perform(post("/api/auth/password/forgot").header(HttpHeaders.ORIGIN, "https://malicioso.test")
                .contentType(MediaType.APPLICATION_JSON).content("{\"email\":\"a@test.invalid\"}"))
                .andExpect(status().isForbidden())
                .andExpect(content().string(org.hamcrest.Matchers.containsString("Origen")));
        verify(mail, never()).send(argThat(e -> e.to().equals("a@test.invalid")));
    }

    // --- ayudas ---

    private String requestLink(String email) throws Exception {
        mvc.perform(forgot(email)).andExpect(status().isAccepted());
        ArgumentCaptor<EmailSender.Email> sent = ArgumentCaptor.forClass(EmailSender.Email.class);
        // La cuenta puede haber recibido antes otros correos (los avisos de seguridad): se busca el del enlace.
        verify(mail, timeout(5_000)).send(argThat(e -> e.to().equals(email) && LINK.matcher(e.text()).find()));
        verify(mail, atLeast(1)).send(sent.capture());
        return sent.getAllValues().stream().filter(e -> e.to().equals(email) && LINK.matcher(e.text()).find())
                .map(e -> token(e.text())).findFirst().orElseThrow();
    }

    private JsonNode registrationOptions(String accessToken) throws Exception {
        return json.readTree(mvc.perform(post("/api/users/me/passkeys/options").header(HttpHeaders.ORIGIN, ORIGIN)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"password\":\"" + PASSWORD + "\"}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private void addPasskey(String accessToken, SoftAuthenticator device) throws Exception {
        JsonNode options = registrationOptions(accessToken);
        Map<String, Object> created = device.create(options.at("/options/publicKey/challenge").asString(), RP_ID,
                options.at("/options/publicKey/user/id").asString());
        mvc.perform(post("/api/users/me/passkeys").header(HttpHeaders.ORIGIN, ORIGIN)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken).contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("requestId", options.get("requestId").asString(), "credential", created))))
                .andExpect(status().isCreated());
    }

    private static String token(String text) {
        Matcher m = LINK.matcher(text);
        assertThat(m.find()).as("el correo lleva el enlace").isTrue();
        return m.group(1);
    }

    private static String email(String prefix) {
        return prefix + "-" + UUID.randomUUID() + "@test.invalid";
    }

    private MockHttpServletResponse register(String email) throws Exception {
        return mvc.perform(post("/api/auth/password/register").header(HttpHeaders.ORIGIN, ORIGIN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"" + email + "\",\"password\":\"" + PASSWORD + "\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse();
    }

    private static MockHttpServletRequestBuilder forgot(String email) {
        return post("/api/auth/password/forgot").header(HttpHeaders.ORIGIN, ORIGIN)
                .contentType(MediaType.APPLICATION_JSON).content("{\"email\":\"" + email + "\"}");
    }

    private static MockHttpServletRequestBuilder reset(String token, String password) {
        return post("/api/auth/password/reset").header(HttpHeaders.ORIGIN, ORIGIN)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"token\":\"" + token + "\",\"newPassword\":\"" + password + "\"}");
    }

    private static MockHttpServletRequestBuilder login(String email, String password) {
        return post("/api/auth/password/login").header(HttpHeaders.ORIGIN, ORIGIN)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"" + email + "\",\"password\":\"" + password + "\"}");
    }

    private static MockHttpServletRequestBuilder refresh(String refreshToken) {
        return post("/api/auth/session/refresh").header(HttpHeaders.ORIGIN, ORIGIN).cookie(new Cookie(COOKIE, refreshToken));
    }
}

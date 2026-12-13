package com.cartera;

import com.cartera.repository.PasswordResetTokenRepository;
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

import java.util.List;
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
    private static final String COOKIE = "__Secure-cartera_refresh";
    private static final String PASSWORD = "una-contraseña-de-prueba-larga";
    private static final String NEW_PASSWORD = "otra-contraseña-distinta-larga";
    private static final Pattern LINK = Pattern.compile("https://cartera\\.test/reset-password\\?token=([A-Za-z0-9_-]+)");

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    @MockitoBean private IsinLookup isins;
    @MockitoBean private EmailSender mail;

    @Autowired private MockMvc mvc;
    @Autowired private PasswordResetTokenRepository resetTokens;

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
        verify(mail, timeout(5_000)).send(argThat(e -> e.to().equals(email)));
        verify(mail, atLeast(1)).send(sent.capture());
        return sent.getAllValues().stream().filter(e -> e.to().equals(email)).map(e -> token(e.text())).findFirst().orElseThrow();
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

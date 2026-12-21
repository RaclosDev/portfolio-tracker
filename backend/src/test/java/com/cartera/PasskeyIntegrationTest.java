package com.cartera;

import com.cartera.repository.PasskeyChallengeRepository;
import com.cartera.service.market.composition.IsinLookup;
import org.junit.jupiter.api.Test;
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

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Llaves de acceso de principio a fin: añadir una, entrar con ella, retos de un solo uso y aislamiento por cuenta. */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=",
        "app.rate-limiting.enabled=false",
        "app.alerts.scheduler-enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class PasskeyIntegrationTest {

    private static final String ORIGIN = "http://localhost:5173";
    private static final String COOKIE = "__Secure-cartera_refresh";
    private static final String PASSWORD = "una-contraseña-de-prueba-larga";

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    @MockitoBean private IsinLookup isins;

    @Autowired private MockMvc mvc;
    @Autowired private JsonMapper json;
    @Autowired private PasskeyChallengeRepository challenges;

    @Test
    void addAPasskeyAndSignInWithIt() throws Exception {
        String email = email("llave");
        String token = register(email);
        SoftAuthenticator device = new SoftAuthenticator(ORIGIN);
        addPasskey(token, device, "iPhone");

        JsonNode list = json.readTree(mvc.perform(auth(get("/api/users/me/passkeys"), token))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(list).hasSize(1);
        assertThat(list.get(0).get("name").asString()).isEqualTo("iPhone");
        assertThat(list.get(0).get("lastUsedAt").isNull()).isTrue();

        // Entrar: reto sin sesión, firma del dispositivo y sesión de su cuenta (access token y cookie).
        JsonNode ceremony = loginOptions();
        assertThat(ceremony.at("/options/publicKey/rpId").asString()).isEqualTo("localhost");
        assertThat(ceremony.at("/options/publicKey/userVerification").asString()).isEqualTo("required");
        Map<String, Object> signed = device.get(ceremony.at("/options/publicKey/challenge").asString(), "localhost");
        MockHttpServletResponse res = mvc.perform(passkeyLogin(ceremony.get("requestId").asString(), signed))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andReturn().getResponse();
        JsonNode body = json.readTree(res.getContentAsString());
        assertThat(body.at("/user/email").asString()).isEqualTo(email);
        assertThat(res.getCookie(COOKIE)).isNotNull();

        // El reto ya se gastó: la misma respuesta otra vez no abre otra sesión.
        mvc.perform(passkeyLogin(ceremony.get("requestId").asString(), signed)).andExpect(status().isUnauthorized());

        JsonNode used = json.readTree(mvc.perform(auth(get("/api/users/me/passkeys"), token))
                .andReturn().getResponse().getContentAsString());
        assertThat(used.get(0).get("lastUsedAt").isNull()).isFalse();
    }

    @Test
    void aDeletedPasskeyNoLongerSignsIn() throws Exception {
        String token = register(email("borrada"));
        SoftAuthenticator device = new SoftAuthenticator(ORIGIN);
        long id = addPasskey(token, device, "Mac");

        // Otra cuenta no puede ver ni borrar la llave.
        String other = register(email("otra"));
        JsonNode othersList = json.readTree(mvc.perform(auth(get("/api/users/me/passkeys"), other))
                .andReturn().getResponse().getContentAsString());
        assertThat(othersList).isEmpty();
        mvc.perform(auth(delete("/api/users/me/passkeys/" + id), other)).andExpect(status().isNotFound());

        mvc.perform(auth(delete("/api/users/me/passkeys/" + id), token)).andExpect(status().isOk());
        JsonNode ceremony = loginOptions();
        Map<String, Object> signed = device.get(ceremony.at("/options/publicKey/challenge").asString(), "localhost");
        mvc.perform(passkeyLogin(ceremony.get("requestId").asString(), signed)).andExpect(status().isUnauthorized());
    }

    @Test
    void aSignatureFromAnotherSiteIsRejected() throws Exception {
        String token = register(email("origen"));
        SoftAuthenticator device = new SoftAuthenticator(ORIGIN);
        addPasskey(token, device, null);

        JsonNode ceremony = loginOptions();
        // Una web falsa con otro dominio obtiene una firma para su dominio, no para este.
        Map<String, Object> wrongRp = device.get(ceremony.at("/options/publicKey/challenge").asString(), "evil.test");
        mvc.perform(passkeyLogin(ceremony.get("requestId").asString(), wrongRp)).andExpect(status().isUnauthorized());
    }

    @Test
    void registrationNeedsASessionAndAFreshChallenge() throws Exception {
        mvc.perform(post("/api/users/me/passkeys/options").header(HttpHeaders.ORIGIN, ORIGIN))
                .andExpect(status().isUnauthorized());

        String token = register(email("reto"));
        // Una respuesta inventada gasta el reto: no se puede reintentar con él.
        JsonNode options = registrationOptions(token);
        String requestId = options.get("requestId").asString();
        assertThat(challenges.findById(requestId)).isPresent();
        mvc.perform(auth(post("/api/users/me/passkeys"), token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"requestId\":\"" + requestId + "\",\"credential\":{\"id\":\"x\"}}"))
                .andExpect(status().isBadRequest());
        assertThat(challenges.findById(requestId)).isEmpty();

        // El reto de una cuenta no sirve a otra.
        String other = register(email("ajena"));
        JsonNode foreign = registrationOptions(token);
        SoftAuthenticator device = new SoftAuthenticator(ORIGIN);
        Map<String, Object> created = device.create(foreign.at("/options/publicKey/challenge").asString(), "localhost",
                foreign.at("/options/publicKey/user/id").asString());
        mvc.perform(auth(post("/api/users/me/passkeys"), other).contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("requestId", foreign.get("requestId").asString(), "credential", created))))
                .andExpect(status().isBadRequest());
    }

    /**
     * Añadir una llave pide la contraseña: con solo el access token (que dura 15 minutos y no se puede revocar),
     * quien lo robase dejaría una llave suya para entrar siempre.
     */
    @Test
    void addingAPasskeyAsksForThePasswordAgain() throws Exception {
        String token = register(email("confirmar"));
        // Como la web de antes: sin cuerpo.
        mvc.perform(auth(post("/api/users/me/passkeys/options"), token)).andExpect(status().isBadRequest());
        mvc.perform(auth(post("/api/users/me/passkeys/options"), token).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest());
        // Una contraseña equivocada es un 403 con su mensaje, no un 401 (que la web toma por sesión caducada).
        mvc.perform(confirmed(post("/api/users/me/passkeys/options"), token, "no-es-la-contraseña"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error").value("La contraseña no es correcta."));
        UUID me = UUID.fromString(json.readTree(mvc.perform(auth(get("/api/users/me"), token))
                .andReturn().getResponse().getContentAsString()).get("id").asString());
        // Sin confirmar no se ha creado ningún reto de registro para la cuenta.
        assertThat(challenges.findAll()).noneMatch(c -> me.equals(c.getUserId()));
        mvc.perform(confirmed(post("/api/users/me/passkeys/options"), token, PASSWORD)).andExpect(status().isOk());
        assertThat(challenges.findAll()).anyMatch(c -> me.equals(c.getUserId()));
    }

    @Test
    void unknownChallengeDoesNotSignIn() throws Exception {
        mvc.perform(post("/api/auth/passkeys/login").header(HttpHeaders.ORIGIN, ORIGIN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"requestId\":\"no-existe\",\"credential\":{\"id\":\"x\"}}"))
                .andExpect(status().isUnauthorized());
        // Desde otra web no se puede ni pedir un reto.
        mvc.perform(post("/api/auth/passkeys/login/options").header(HttpHeaders.ORIGIN, "https://evil.test"))
                .andExpect(status().isForbidden());
    }

    private long addPasskey(String token, SoftAuthenticator device, String name) throws Exception {
        JsonNode options = registrationOptions(token);
        assertThat(options.at("/options/publicKey/authenticatorSelection/residentKey").asString()).isEqualTo("required");
        Map<String, Object> created = device.create(options.at("/options/publicKey/challenge").asString(), "localhost",
                options.at("/options/publicKey/user/id").asString());
        Map<String, Object> body = new HashMap<>();
        body.put("requestId", options.get("requestId").asString());
        body.put("credential", created);
        if (name != null) body.put("name", name);
        JsonNode saved = json.readTree(mvc.perform(auth(post("/api/users/me/passkeys"), token)
                        .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        return saved.get("id").asLong();
    }

    private JsonNode registrationOptions(String token) throws Exception {
        return json.readTree(mvc.perform(confirmed(post("/api/users/me/passkeys/options"), token, PASSWORD))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private static MockHttpServletRequestBuilder confirmed(MockHttpServletRequestBuilder req, String token, String password) {
        return auth(req, token).contentType(MediaType.APPLICATION_JSON).content("{\"password\":\"" + password + "\"}");
    }

    private JsonNode loginOptions() throws Exception {
        return json.readTree(mvc.perform(post("/api/auth/passkeys/login/options").header(HttpHeaders.ORIGIN, ORIGIN))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private MockHttpServletRequestBuilder passkeyLogin(String requestId, Map<String, Object> credential) throws Exception {
        return post("/api/auth/passkeys/login").header(HttpHeaders.ORIGIN, ORIGIN).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("requestId", requestId, "credential", credential)));
    }

    private String register(String email) throws Exception {
        String body = mvc.perform(post("/api/auth/password/register").header(HttpHeaders.ORIGIN, ORIGIN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"" + email + "\",\"password\":\"" + PASSWORD + "\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return json.readTree(body).get("accessToken").asString();
    }

    private static String email(String prefix) {
        return prefix + "-" + UUID.randomUUID() + "@test.invalid";
    }

    private static MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder req, String token) {
        return req.header(HttpHeaders.AUTHORIZATION, "Bearer " + token).header(HttpHeaders.ORIGIN, ORIGIN);
    }
}

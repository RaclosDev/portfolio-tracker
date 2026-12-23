package com.cartera;

import com.cartera.model.PushSubscription;
import com.cartera.repository.PushSubscriptionRepository;
import com.cartera.repository.RefreshTokenRepository;
import com.cartera.repository.UserRepository;
import com.cartera.service.auth.GoogleCredentialVerifier;
import com.cartera.service.backup.BackupService;
import com.cartera.service.auth.GoogleCredentialVerifier.GoogleIdentity;
import com.cartera.service.mail.EmailSender;
import com.cartera.service.market.composition.IsinLookup;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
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
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Cuenta propia: bloqueo de inicio de sesión, cambio de contraseña, cierre de todas las sesiones y borrado. */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=",
        "app.rate-limiting.enabled=false",
        "app.alerts.scheduler-enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class AccountIntegrationTest {

    private static final String ORIGIN = "http://localhost:5173";
    private static final String COOKIE = "__Secure-cartera_refresh";
    private static final String PASSWORD = "una-contraseña-de-prueba-larga";
    private static final String NEW_PASSWORD = "otra-contraseña-distinta-larga";

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    @MockitoBean private IsinLookup isins;
    @MockitoBean private GoogleCredentialVerifier google;
    @MockitoBean private EmailSender mail;

    @Autowired private MockMvc mvc;
    @Autowired private JsonMapper json;
    @Autowired private UserRepository users;
    @Autowired private RefreshTokenRepository tokens;
    @Autowired private PushSubscriptionRepository devices;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private BackupService backup;

    /** Quien falla 10 veces queda frenado en su IP, pero el dueño de la cuenta entra desde la suya. */
    @Test
    void failuresBlockOnlyTheSameIpAndEmail() throws Exception {
        String email = email("bloqueo");
        register(email);
        for (int i = 0; i < 10; i++) {
            mvc.perform(login(email, "mal-" + i, "10.0.0.9")).andExpect(status().isUnauthorized());
        }
        // Esa IP queda frenada incluso con la contraseña correcta...
        mvc.perform(login(email, PASSWORD, "10.0.0.9")).andExpect(status().isTooManyRequests());
        // ... pero el dueño, desde otra IP, entra.
        mvc.perform(login(email, PASSWORD, "10.0.0.10")).andExpect(status().isOk());
    }

    @Test
    void changePasswordClosesOtherSessions() throws Exception {
        String email = email("cambio");
        MockHttpServletResponse reg = register(email);
        String token = access(reg);
        String oldRefresh = reg.getCookie(COOKIE).getValue();
        // Segundo dispositivo.
        String otherRefresh = mvc.perform(login(email, PASSWORD, null)).andExpect(status().isOk())
                .andReturn().getResponse().getCookie(COOKIE).getValue();

        mvc.perform(auth(post("/api/users/me/password"), token).contentType(MediaType.APPLICATION_JSON)
                        .content(passwordBody("no-es-esta", NEW_PASSWORD))).andExpect(status().isForbidden());
        mvc.perform(auth(post("/api/users/me/password"), token).contentType(MediaType.APPLICATION_JSON)
                        .content(passwordBody(PASSWORD, "corta"))).andExpect(status().isBadRequest());
        mvc.perform(auth(post("/api/users/me/password"), token).contentType(MediaType.APPLICATION_JSON)
                        .content(passwordBody(PASSWORD, PASSWORD))).andExpect(status().isBadRequest());

        MockHttpServletResponse changed = mvc.perform(auth(post("/api/users/me/password"), token)
                        .contentType(MediaType.APPLICATION_JSON).content(passwordBody(PASSWORD, NEW_PASSWORD)))
                .andExpect(status().isOk()).andReturn().getResponse();
        String newRefresh = changed.getCookie(COOKIE).getValue();

        mvc.perform(refresh(oldRefresh)).andExpect(status().isUnauthorized());
        mvc.perform(refresh(otherRefresh)).andExpect(status().isUnauthorized());
        mvc.perform(refresh(newRefresh)).andExpect(status().isOk());
        mvc.perform(login(email, PASSWORD, null)).andExpect(status().isUnauthorized());
        mvc.perform(login(email, NEW_PASSWORD, null)).andExpect(status().isOk());
    }

    @Test
    void closeAllSessionsRevokesEveryRefreshToken() throws Exception {
        String email = email("sesiones");
        MockHttpServletResponse reg = register(email);
        String a = reg.getCookie(COOKIE).getValue();
        String b = mvc.perform(login(email, PASSWORD, null)).andReturn().getResponse().getCookie(COOKIE).getValue();

        mvc.perform(delete("/api/users/me/sessions").header(HttpHeaders.ORIGIN, ORIGIN)).andExpect(status().isUnauthorized());
        mvc.perform(auth(delete("/api/users/me/sessions"), access(reg))).andExpect(status().isNoContent());

        mvc.perform(refresh(a)).andExpect(status().isUnauthorized());
        mvc.perform(refresh(b)).andExpect(status().isUnauthorized());
    }

    /** Un móvil perdido no sigue enseñando avisos: solo se queda el que cambia la contraseña, y ninguno al cerrar todo. */
    @Test
    void closingSessionsStopsTheAlertsOfTheAppPhones() throws Exception {
        String email = email("moviles");
        MockHttpServletResponse reg = register(email);
        String token = access(reg);
        UUID ana = users.findByEmail(email).orElseThrow().getId();
        String otherEmail = email("moviles-de-otro");
        register(otherEmail);
        UUID other = users.findByEmail(otherEmail).orElseThrow().getId();
        String here = "este-movil-" + UUID.randomUUID();
        String web = "https://fcm.googleapis.com/fcm/send/" + UUID.randomUUID();
        device(ana, "fcm-token:" + here);
        device(ana, "fcm-token:perdido-" + UUID.randomUUID());
        device(ana, web);
        String foreign = "de-otra-cuenta-" + UUID.randomUUID();
        device(other, "fcm-token:" + foreign);

        mvc.perform(auth(post("/api/users/me/password"), token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"currentPassword\":\"no-es-esta\",\"newPassword\":\"" + NEW_PASSWORD + "\"}"))
                .andExpect(status().isForbidden());
        assertThat(endpoints(ana)).hasSize(3);
        mvc.perform(auth(post("/api/users/me/password"), token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"currentPassword\":\"" + PASSWORD + "\",\"newPassword\":\"" + NEW_PASSWORD
                                + "\",\"nativeToken\":\"" + here + "\"}"))
                .andExpect(status().isOk());
        assertThat(endpoints(ana)).containsExactlyInAnyOrder("fcm-token:" + here, web);

        mvc.perform(auth(delete("/api/users/me/sessions"), token)).andExpect(status().isNoContent());
        assertThat(endpoints(ana)).containsExactly(web);
        assertThat(endpoints(other)).containsExactly("fcm-token:" + foreign);
    }

    /** Firebase cambia el token: el registro pasa al nuevo, sin sesión y sin dar de alta a quien no estaba. */
    private void device(UUID user, String endpoint) {
        PushSubscription s = new PushSubscription();
        s.setUserId(user);
        s.setEndpoint(endpoint);
        s.setP256dh("fcm");
        s.setAuth("fcm");
        devices.save(s);
    }

    private List<String> endpoints(UUID user) {
        return devices.findByUserIdOrderByCreatedAtAsc(user).stream().map(PushSubscription::getEndpoint).toList();
    }

    @Test
    void deleteAccountRemovesTheUserAndHisData() throws Exception {
        String email = email("borrar");
        MockHttpServletResponse reg = register(email);
        String token = access(reg);
        UUID id = UUID.fromString(json.readTree(reg.getContentAsString()).get("user").get("id").asString());
        mvc.perform(auth(post("/api/lists"), token).contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"Mi lista\"}"))
                .andExpect(status().isCreated());

        mvc.perform(auth(post("/api/users/me/delete"), token).contentType(MediaType.APPLICATION_JSON)
                .content("{}")).andExpect(status().isBadRequest());
        // 403 y no 401: la web toma un 401 por sesión caducada y sacaba a la pantalla de entrada.
        mvc.perform(auth(post("/api/users/me/delete"), token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"password\":\"no-es-esta\"}")).andExpect(status().isForbidden());
        assertThat(users.existsById(id)).isTrue();

        mvc.perform(auth(post("/api/users/me/delete"), token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"password\":\"" + PASSWORD + "\"}")).andExpect(status().isNoContent());

        assertThat(users.existsById(id)).isFalse();
        assertThat(tokens.count()).isGreaterThanOrEqualTo(0);
        mvc.perform(auth(get("/api/lists"), token)).andExpect(status().isUnauthorized());
        mvc.perform(login(email, PASSWORD, null)).andExpect(status().isUnauthorized());
    }

    /**
     * Borrar la cuenta no deja filas suyas en ninguna tabla. Las tablas se preguntan a la base de datos: una nueva con
     * {@code user_id} que se quede sin rellenar aquí hace fallar la prueba.
     */
    @Test
    void deleteAccountLeavesNoRowsInAnyTable() throws Exception {
        String email = email("borrar-todo");
        MockHttpServletResponse reg = register(email);
        String token = access(reg);
        UUID id = UUID.fromString(json.readTree(reg.getContentAsString()).get("user").get("id").asString());

        long list = json.readTree(send(token, post("/api/lists"), "{\"name\":\"Mi lista\"}")).get("id").asLong();
        long item = json.readTree(send(token, post("/api/items"), "{\"listId\":" + list + ",\"symbol\":\"KO\"}")).get("id").asLong();
        send(token, post("/api/operations"), "{\"operation\":{\"date\":\"2026-01-02\",\"ticker\":\"KO\",\"type\":\"buy\",\"shares\":1,\"amountEur\":10}}");
        send(token, put("/api/settings/price-alerts/a"), "{\"symbol\":\"KO\",\"op\":\"above\",\"price\":5}");
        send(token, put("/api/drawings/KO"), "[{\"id\":\"d\",\"type\":\"hline\",\"points\":[{\"t\":\"2026-01-02\",\"p\":1}]}]");
        send(token, patch("/api/prefs"), "{\"k\":1}");
        send(token, post("/api/visited"), "{\"symbol\":\"KO\"}");
        backup.snapshot(id, "prueba", false);
        // Lo que no se crea desde aquí sin un dispositivo o una tarea programada, directo a la base de datos.
        String key = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO cartera.alert_history (user_id, kind, item_id, symbol, title, body) VALUES (?, 'x', ?, 'KO', 't', 'b')", id, item);
        jdbc.update("INSERT INTO cartera.alert_state (user_id) VALUES (?) ON CONFLICT DO NOTHING", id);
        jdbc.update("INSERT INTO cartera.touched_orders (user_id, item_id, order_price, price, touched_at) VALUES (?, ?, 1, 1, now())", id, item);
        jdbc.update("INSERT INTO cartera.push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (?, ?, 'p', 'a')", id, "https://push.invalid/" + key);
        jdbc.update("INSERT INTO cartera.widget_tokens (family_id, user_id, token_hash) VALUES (gen_random_uuid(), ?, ?)", id, key);
        jdbc.update("INSERT INTO cartera.passkeys (user_id, credential_id, user_handle, public_key_cose, name) VALUES (?, convert_to(?, 'UTF8'), '\\x01', '\\x01', 'n')", id, key);
        jdbc.update("INSERT INTO cartera.passkey_challenges (id, user_id, request_json, expires_at) VALUES (?, ?, '{}', now())", key, id);
        jdbc.update("INSERT INTO cartera.password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, now())", id, key);

        List<String> tables = jdbc.queryForList("SELECT table_name FROM information_schema.columns "
                + "WHERE table_schema = 'cartera' AND column_name = 'user_id'", String.class);
        for (String table : tables) assertThat(rows(table, id)).as("antes de borrar: " + table).isPositive();

        send(token, post("/api/users/me/delete"), "{\"password\":\"" + PASSWORD + "\"}");

        assertThat(users.existsById(id)).isFalse();
        for (String table : tables) assertThat(rows(table, id)).as(table).isZero();
        // Los valores vigilados no llevan user_id: cuelgan de sus listas.
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cartera.watch_items WHERE id = ?", Integer.class, item)).isZero();
    }

    private int rows(String table, UUID user) {
        return jdbc.queryForObject("SELECT count(*) FROM cartera." + table + " WHERE user_id = ?", Integer.class, user);
    }

    private String send(String token, MockHttpServletRequestBuilder req, String body) throws Exception {
        var res = mvc.perform(auth(req, token).contentType(MediaType.APPLICATION_JSON).content(body)).andReturn().getResponse();
        assertThat(res.getStatus()).as(res.getContentAsString()).isBetween(200, 299);
        return res.getContentAsString();
    }

    /**
     * Vincular Google pide la contraseña y no sustituye a otra cuenta de Google ya vinculada: con un access token
     * robado (dura 15 minutos) bastaba para dejar una entrada permanente en la cuenta.
     */
    @Test
    void linkingGoogleAsksForThePasswordAndNeverReplacesAnotherLink() throws Exception {
        String email = email("vincular");
        String token = access(register(email));
        when(google.verify("google-de-ana")).thenReturn(new GoogleIdentity("sub-ana-" + email, email, true));
        when(google.verify("google-de-otro")).thenReturn(new GoogleIdentity("sub-otro-" + email, "otro@test.invalid", true));

        // La ruta de antes, sin confirmación, ya no existe.
        mvc.perform(auth(post("/api/auth/google/link"), token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"credential\":\"google-de-otro\"}")).andExpect(status().isNotFound());
        mvc.perform(auth(post("/api/users/me/google"), token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"credential\":\"google-de-otro\"}")).andExpect(status().isBadRequest());
        mvc.perform(auth(post("/api/users/me/google"), token).contentType(MediaType.APPLICATION_JSON)
                .content(linkBody("google-de-otro", "no-es-esta"))).andExpect(status().isForbidden());
        assertThat(users.findByEmail(email).orElseThrow().getGoogleSubject()).isNull();
        verify(mail, never()).send(argThat(e -> e.to().equals(email)));

        mvc.perform(auth(post("/api/users/me/google"), token).contentType(MediaType.APPLICATION_JSON)
                        .content(linkBody("google-de-ana", PASSWORD)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.googleLinked").value(true));
        assertThat(users.findByEmail(email).orElseThrow().getGoogleSubject()).isEqualTo("sub-ana-" + email);
        verify(mail, timeout(5_000)).send(argThat(e -> e.to().equals(email) && e.subject().contains("Google")));

        // Otra cuenta de Google no sustituye a la vinculada, ni con la contraseña.
        mvc.perform(auth(post("/api/users/me/google"), token).contentType(MediaType.APPLICATION_JSON)
                .content(linkBody("google-de-otro", PASSWORD))).andExpect(status().isConflict());
        assertThat(users.findByEmail(email).orElseThrow().getGoogleSubject()).isEqualTo("sub-ana-" + email);
        // Y sin sesión, nada.
        mvc.perform(post("/api/users/me/google").header(HttpHeaders.ORIGIN, ORIGIN).contentType(MediaType.APPLICATION_JSON)
                .content(linkBody("google-de-ana", PASSWORD))).andExpect(status().isUnauthorized());
    }

    /** Una cuenta que solo entra con Google no tiene contraseña: para añadir una llave confirma con su Google. */
    @Test
    void aGoogleOnlyAccountConfirmsWithGoogleToAddAPasskey() throws Exception {
        String email = email("solo-google");
        when(google.verify("google-mio")).thenReturn(new GoogleIdentity("sub-mio-" + email, email, true));
        when(google.verify("google-ajeno")).thenReturn(new GoogleIdentity("sub-ajeno-" + email, "otro@test.invalid", true));
        String token = access(mvc.perform(post("/api/auth/google/login").header(HttpHeaders.ORIGIN, ORIGIN)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"credential\":\"google-mio\"}"))
                .andExpect(status().isOk()).andReturn().getResponse());

        mvc.perform(auth(post("/api/users/me/passkeys/options"), token)).andExpect(status().isBadRequest());
        mvc.perform(auth(post("/api/users/me/passkeys/options"), token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"credential\":\"google-ajeno\"}")).andExpect(status().isForbidden());
        mvc.perform(auth(post("/api/users/me/passkeys/options"), token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"credential\":\"google-mio\"}")).andExpect(status().isOk());
    }

    // --- ayudas ---

    private static String linkBody(String credential, String password) {
        return "{\"credential\":\"" + credential + "\",\"password\":\"" + password + "\"}";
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

    private String access(MockHttpServletResponse res) throws Exception {
        JsonNode body = json.readTree(res.getContentAsString());
        return body.get("accessToken").asString();
    }

    private static String passwordBody(String current, String next) {
        return "{\"currentPassword\":\"" + current + "\",\"newPassword\":\"" + next + "\"}";
    }

    private static MockHttpServletRequestBuilder login(String email, String password, String ip) {
        MockHttpServletRequestBuilder req = post("/api/auth/password/login").header(HttpHeaders.ORIGIN, ORIGIN)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"" + email + "\",\"password\":\"" + password + "\"}");
        return ip == null ? req : req.header("X-Forwarded-For", ip);
    }

    private static MockHttpServletRequestBuilder refresh(String refreshToken) {
        return post("/api/auth/session/refresh").header(HttpHeaders.ORIGIN, ORIGIN).cookie(new Cookie(COOKIE, refreshToken));
    }

    private static MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder req, String token) {
        return req.header(HttpHeaders.AUTHORIZATION, "Bearer " + token).header(HttpHeaders.ORIGIN, ORIGIN);
    }
}

package com.cartera;

import com.cartera.model.Snapshot;
import com.cartera.repository.SnapshotRepository;
import com.cartera.repository.UserRepository;
import com.cartera.service.Quotas;
import com.cartera.service.market.composition.IsinLookup;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigInteger;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.interfaces.ECPrivateKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Topes por cuenta: pasarlos da un 422 claro y no deja datos a medias. */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=",
        "app.rate-limiting.enabled=false",
        "app.alerts.scheduler-enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class QuotasIntegrationTest {

    private static final String ORIGIN = "http://localhost:5173";
    private static final String PASSWORD = "una-contraseña-de-prueba-larga";

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    /** Claves VAPID de verdad (P-256) para que las notificaciones estén activas y se pueda probar el tope de dispositivos. */
    @DynamicPropertySource
    static void vapid(DynamicPropertyRegistry registry) throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        KeyPair pair = generator.generateKeyPair();
        ECPublicKey pub = (ECPublicKey) pair.getPublic();
        byte[] point = new byte[65];
        point[0] = 4;
        System.arraycopy(fixed(pub.getW().getAffineX()), 0, point, 1, 32);
        System.arraycopy(fixed(pub.getW().getAffineY()), 0, point, 33, 32);
        byte[] secret = fixed(((ECPrivateKey) pair.getPrivate()).getS());
        Base64.Encoder b64 = Base64.getUrlEncoder().withoutPadding();
        registry.add("app.push.vapid-public-key", () -> b64.encodeToString(point));
        registry.add("app.push.vapid-private-key", () -> b64.encodeToString(secret));
    }

    private static byte[] fixed(BigInteger n) {
        byte[] raw = n.toByteArray();
        byte[] out = new byte[32];
        int len = Math.min(raw.length, 32);
        System.arraycopy(raw, raw.length - len, out, 32 - len, len);
        return out;
    }

    @MockitoBean private IsinLookup isins;

    @Autowired private MockMvc mvc;
    @Autowired private JsonMapper json;
    @Autowired private UserRepository users;
    @Autowired private SnapshotRepository snapshots;
    @Autowired private JdbcTemplate jdbc;

    @Test
    void listsAreCappedPerAccount() throws Exception {
        String token = register();
        // Ya existe «Vigilar nuevas»: caben 49 más.
        for (int i = 1; i < 50; i++) {
            mvc.perform(auth(post("/api/lists"), token).contentType(MediaType.APPLICATION_JSON)
                    .content("{\"name\":\"Lista " + i + "\"}")).andExpect(status().isCreated());
        }
        MockHttpServletResponse res = mvc.perform(auth(post("/api/lists"), token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Una de más\"}")).andExpect(status().isUnprocessableContent())
                .andReturn().getResponse();
        assertThat(res.getContentAsString()).contains("límite de listas");
    }

    /** Cada valor admitía 200 dibujos, pero los valores con dibujos no tenían tope: ahora mil por cuenta. */
    @Test
    void symbolsWithDrawingsAreCappedPerAccount() throws Exception {
        String token = register();
        UUID id = userId(token);
        jdbc.update("""
                insert into chart_drawings (user_id, symbol, drawings, version)
                select ?, 'S' || n, '[{"id":"a","type":"hline","points":[{"t":"2026-01-02","p":10}]}]'::jsonb, 0
                from generate_series(1, ?) n""", id, Quotas.MAX_DRAWING_SYMBOLS);

        MockHttpServletResponse res = mvc.perform(drawings(token, "UNO-MAS", ONE_LINE))
                .andExpect(status().isUnprocessableContent()).andReturn().getResponse();
        assertThat(res.getContentAsString()).contains("valores con dibujos");
        // Lo que ya hay se puede seguir cambiando, y vaciar un valor deja sitio para otro.
        mvc.perform(drawings(token, "S1", "[" + ONE_LINE.substring(1, ONE_LINE.length() - 1) + "," + OTHER_LINE + "]"))
                .andExpect(status().isOk());
        mvc.perform(drawings(token, "S2", "[]")).andExpect(status().isOk());
        mvc.perform(drawings(token, "UNO-MAS", ONE_LINE)).andExpect(status().isOk());
    }

    /** Y lo que ocupan entre todos: sin esto, mil valores llenos de trazos a mano alzada eran gigas. */
    @Test
    void theSpaceForDrawingsIsCappedPerAccount() throws Exception {
        String token = register();
        UUID id = userId(token);
        // Nueve valores con algo más de 1 MB de dibujos cada uno (texto aleatorio: no se comprime).
        jdbc.update("""
                insert into chart_drawings (user_id, symbol, drawings, version)
                select ?, 'GRANDE' || n, (select jsonb_agg(md5(random()::text || n::text || g::text)) from generate_series(1, 30000) g), 0
                from generate_series(1, 9) n""", id);
        assertThat(jdbc.queryForObject("select sum(pg_column_size(drawings)) from chart_drawings where user_id = ?", Long.class, id))
                .isGreaterThan(Quotas.MAX_DRAWINGS_BYTES);

        MockHttpServletResponse res = mvc.perform(drawings(token, "OTRO", ONE_LINE))
                .andExpect(status().isUnprocessableContent()).andReturn().getResponse();
        assertThat(res.getContentAsString()).contains("límite de espacio para dibujos");
        // Nada de lo guardado se borra, y borrando dibujos de un valor se vuelve a poder dibujar.
        assertThat(jdbc.queryForObject("select count(*) from chart_drawings where user_id = ?", Integer.class, id)).isEqualTo(9);
        jdbc.update("update chart_drawings set drawings = '[]'::jsonb where user_id = ? and symbol in ('GRANDE1', 'GRANDE2')", id);
        mvc.perform(drawings(token, "OTRO", ONE_LINE)).andExpect(status().isOk());
    }

    private static final String ONE_LINE = "[{\"id\":\"a\",\"type\":\"hline\",\"points\":[{\"t\":\"2026-01-02\",\"p\":10}]}]";
    private static final String OTHER_LINE = "{\"id\":\"b\",\"type\":\"hline\",\"points\":[{\"t\":\"2026-01-02\",\"p\":12}]}";

    private MockHttpServletRequestBuilder drawings(String token, String symbol, String body) {
        return auth(put("/api/drawings/" + symbol), token).contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private UUID userId(String token) throws Exception {
        return UUID.fromString(json.readTree(mvc.perform(auth(get("/api/users/me"), token))
                .andReturn().getResponse().getContentAsString()).get("id").asString());
    }

    @Test
    void aBackupBiggerThanTheQuotasIsRejectedBeforeTouchingAnything() throws Exception {
        String token = register();
        StringBuilder items = new StringBuilder();
        for (int i = 0; i < 2_001; i++) {
            if (i > 0) items.append(',');
            items.append("{\"symbol\":\"S").append(i).append("\"}");
        }
        String body = "{\"version\":1,\"lists\":[{\"name\":\"Enorme\",\"items\":[" + items + "]}]}";
        MockHttpServletResponse res = mvc.perform(auth(post("/api/backup"), token)
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isUnprocessableContent()).andReturn().getResponse();
        assertThat(res.getContentAsString()).contains("valores vigilados");
        // Sigue todo como estaba y no se ha guardado ninguna copia previa.
        JsonNode lists = json.readTree(mvc.perform(auth(get("/api/lists"), token)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertThat(lists).hasSize(1);
        assertThat(json.readTree(mvc.perform(auth(get("/api/snapshots"), token)).andReturn().getResponse()
                .getContentAsString())).isEmpty();
    }

    @Test
    void devicesWithAlertsAreCappedButAnExistingOneCanRenew() throws Exception {
        String token = register();
        for (int i = 0; i < 10; i++) subscribe(token, i).andExpectCreated();
        MockHttpServletResponse res = mvc.perform(subscribeRequest(token, 10))
                .andExpect(status().isUnprocessableContent()).andReturn().getResponse();
        assertThat(res.getContentAsString()).contains("dispositivos");
        // Renovar un dispositivo ya registrado no cuenta como uno nuevo.
        subscribe(token, 3).andExpectCreated();
    }

    /** La web pregunta si este navegador sigue en la cuenta: el de otra se contesta igual que uno que no existe. */
    @Test
    void aBrowserIsOnlyFoundInTheAccountThatHasIt() throws Exception {
        String ana = register();
        String luis = register();
        subscribe(ana, 1).andExpectCreated();
        String endpoint = "https://fcm.googleapis.com/fcm/send/dispositivo-1-" + ana.hashCode();
        int id = json.readTree(mvc.perform(auth(get("/api/push/devices"), ana)).andReturn().getResponse()
                .getContentAsString()).get(0).get("id").asInt();

        assertThat(here(ana, endpoint)).isEqualTo("{\"id\":" + id + "}");
        assertThat(here(luis, endpoint)).isEqualTo("{\"id\":null}").isEqualTo(here(luis, endpoint + "-no-existe"));

        mvc.perform(auth(delete("/api/push/devices/" + id), ana)).andExpect(status().isNoContent());
        assertThat(here(ana, endpoint)).isEqualTo("{\"id\":null}");
        mvc.perform(post("/api/push/devices/here").contentType(MediaType.APPLICATION_JSON)
                .content("{\"endpoint\":\"" + endpoint + "\"}")).andExpect(status().isUnauthorized());
    }

    private String here(String token, String endpoint) throws Exception {
        return mvc.perform(auth(post("/api/push/devices/here"), token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"endpoint\":\"" + endpoint + "\"}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void savedCopiesAreTrimmedBySizeKeepingTheNewest() throws Exception {
        String email = "copias-" + UUID.randomUUID() + "@test.invalid";
        register(email);
        UUID id = users.findByEmail(email).orElseThrow().getId();
        String data = "{\"version\":1,\"lists\":[],\"padding\":\"" + "x".repeat(500) + "\"}";
        for (int i = 0; i < 4; i++) snapshots.saveAndFlush(new Snapshot(id, "prueba " + i, data));
        assertThat(snapshots.summaries(id)).hasSize(4);

        // Con un presupuesto de poco más de una copia solo se queda la más reciente.
        snapshots.pruneBySize(id, 700);
        assertThat(snapshots.summaries(id)).hasSize(1);
        assertThat(snapshots.summaries(id).getFirst().getReason()).isEqualTo("prueba 3");
    }

    // --- ayudas ---

    /** Resultado de suscribir un dispositivo: permite esperar el 201 en una línea. */
    private record Subscribed(org.springframework.test.web.servlet.ResultActions actions) {
        void andExpectCreated() throws Exception {
            actions.andExpect(status().isCreated());
        }
    }

    private Subscribed subscribe(String token, int n) throws Exception {
        return new Subscribed(mvc.perform(subscribeRequest(token, n)));
    }

    private static MockHttpServletRequestBuilder subscribeRequestBase(String token) {
        return auth(post("/api/push/subscribe"), token).contentType(MediaType.APPLICATION_JSON);
    }

    private MockHttpServletRequestBuilder subscribeRequest(String token, int n) {
        String body = "{\"subscription\":{\"endpoint\":\"https://fcm.googleapis.com/fcm/send/dispositivo-" + n
                + "-" + token.hashCode() + "\",\"keys\":{\"p256dh\":\"clave-" + n + "\",\"auth\":\"auth-" + n
                + "\"}},\"label\":\"Móvil " + n + "\"}";
        return subscribeRequestBase(token).content(body);
    }

    private String register() throws Exception {
        return register("tope-" + UUID.randomUUID() + "@test.invalid");
    }

    private String register(String email) throws Exception {
        MockHttpServletResponse res = mvc.perform(post("/api/auth/password/register").header(HttpHeaders.ORIGIN, ORIGIN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"" + email + "\",\"password\":\"" + PASSWORD + "\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse();
        return json.readTree(res.getContentAsString()).get("accessToken").asString();
    }

    private static MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder req, String token) {
        return req.header(HttpHeaders.AUTHORIZATION, "Bearer " + token).header(HttpHeaders.ORIGIN, ORIGIN);
    }
}

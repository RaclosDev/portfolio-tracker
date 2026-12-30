package com.cartera;

import com.cartera.service.backup.BackupService;
import com.cartera.service.market.composition.IsinLookup;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Datos mal formados o imposibles: 400 con su motivo, sin tocar nada, y sin estorbar a lo que ya está guardado. */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=",
        "app.rate-limiting.enabled=false",
        "app.alerts.scheduler-enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class InputValidationIntegrationTest {

    private static final String ORIGIN = "http://localhost:5173";
    /** El carácter nulo tal como llega en un JSON. */
    private static final String NUL = "a\\u0000b";

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    @MockitoBean private IsinLookup isins;

    @Autowired private MockMvc mvc;
    @Autowired private JsonMapper json;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private BackupService backup;

    /** 18: un campo que debería ser una lista y no lo es daba 200 y vaciaba la cartera. */
    @Test
    void unaCopiaConListasMalFormadasNoTocaNada() throws Exception {
        String token = account();
        operation(token, "KO");
        for (String body : new String[]{
                "{\"version\":2,\"lists\":[],\"portfolio\":{\"instruments\":3,\"operations\":\"x\"}}",
                "{\"version\":2,\"lists\":[],\"portfolio\":{\"instruments\":[],\"operations\":{}}}",
                "{\"version\":2,\"lists\":[],\"portfolio\":{\"instruments\":null,\"operations\":[]}}",
                "{\"version\":2,\"lists\":[],\"portfolio\":{\"operations\":null}}",
                "{\"version\":2,\"lists\":[{\"name\":\"x\",\"items\":5}]}",
                "{\"version\":2,\"lists\":[{\"name\":\"x\",\"items\":null}]}"}) {
            restore(token, body).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value(containsString("dañada")));
        }
        assertThat(read(token, "/api/backup").path("portfolio").path("operations").size()).isEqualTo(1);
        // Un campo que falta se sigue aceptando, como antes.
        restore(token, "{\"version\":2,\"lists\":[{\"name\":\"Sin valores\"}]}").andExpect(status().isOk());
        restore(token, "{\"version\":2,\"lists\":[],\"portfolio\":{}}").andExpect(status().isOk());
    }

    /** 19: eran 500. */
    @Test
    void unTipoEquivocadoOUnNuloEsUn400() throws Exception {
        String token = account();
        operation(token, "KO");
        for (String currency : new String[]{"[]", "{}", "[null]"}) {
            bad(token, put("/api/instruments/KO"), "{\"currency\":" + currency + "}");
            bad(token, post("/api/operations"), "{\"operation\":" + op("KO", "2026-01-03") + ",\"instrument\":{\"currency\":" + currency + "}}");
        }
        long list = firstList(token);
        bad(token, post("/api/lists/" + list + "/import"), "{\"items\":[null]}");
        bad(token, post("/api/backup"), "{\"version\":2,\"lists\":[],\"portfolio\":{\"instruments\":[null],\"operations\":[]}}");
        bad(token, post("/api/backup"), "{\"version\":2,\"lists\":[],\"portfolio\":{\"instruments\":[],\"operations\":[null]}}");
        assertThat(read(token, "/api/backup").path("portfolio").path("operations").size()).isEqualTo(1);
    }

    /** 20: el carácter nulo daba un 409 que hablaba de un duplicado. */
    @Test
    void elCaracterNuloEsUn400EnCualquierTexto() throws Exception {
        String token = account();
        long list = firstList(token);
        long item = id(send(token, post("/api/items"), "{\"listId\":" + list + ",\"symbol\":\"KO\"}").andExpect(status().isCreated()));
        operation(token, "KO");
        nul(token, post("/api/lists"), "{\"name\":\"" + NUL + "\"}");
        nul(token, patch("/api/lists/" + list), "{\"name\":\"" + NUL + "\"}");
        nul(token, post("/api/items"), "{\"listId\":" + list + ",\"symbol\":\"ZZ\",\"notes\":\"" + NUL + "\"}");
        nul(token, patch("/api/items/" + item), "{\"notes\":\"" + NUL + "\"}");
        nul(token, post("/api/lists/" + list + "/import"), "{\"items\":[{\"symbol\":\"ZZ\",\"notes\":\"" + NUL + "\"}]}");
        nul(token, put("/api/instruments/KO"), "{\"notes\":\"" + NUL + "\"}");
        nul(token, post("/api/operations"), "{\"operation\":" + op(NUL, "2026-01-03") + "}");
        nul(token, patch("/api/settings"), "{\"statusNames\":{\"near\":\"" + NUL + "\"}}");
        nul(token, patch("/api/prefs"), "{\"k\":\"" + NUL + "\"}");
        nul(token, post("/api/visited"), "{\"symbol\":\"KO\",\"name\":\"" + NUL + "\"}");
        nul(token, post("/api/push/unsubscribe"), "{\"endpoint\":\"" + NUL + "\"}");
        nul(token, post("/api/backup"), "{\"version\":2,\"lists\":[{\"name\":\"x\",\"items\":[{\"symbol\":\"A\",\"notes\":\"" + NUL + "\"}]}]}");
        nul(token, post("/api/backup"), "{\"version\":2,\"lists\":[{\"name\":\"" + NUL + "\",\"items\":[]}]}");
        // Los choques de verdad siguen siendo 409 con su motivo.
        send(token, post("/api/items"), "{\"listId\":" + list + ",\"symbol\":\"KO\"}")
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("Ese valor ya está en la lista."));
        send(token, post("/api/lists"), "{\"name\":\"Dos\"}").andExpect(status().isCreated());
        send(token, post("/api/lists"), "{\"name\":\"Dos\"}")
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("Ya tienes una lista con ese nombre."));
        send(token, patch("/api/lists/" + list), "{\"name\":\"Dos\"}").andExpect(status().isConflict());
    }

    /** 21: una fecha que la base de datos no puede guardar daba el 409 de duplicado. */
    @Test
    void unaFechaQueNoCabeEnLaBaseEsUn400() throws Exception {
        String token = account();
        long list = firstList(token);
        long item = id(send(token, post("/api/items"), "{\"listId\":" + list + ",\"symbol\":\"KO\"}").andExpect(status().isCreated()));
        for (String field : new String[]{"orderUntil", "sellOrderUntil"}) {
            for (String date : new String[]{"+999999999-01-01", "-999999999-01-01"}) {
                bad(token, post("/api/items"), "{\"listId\":" + list + ",\"symbol\":\"ZZ\",\"" + field + "\":\"" + date + "\"}")
                        .andExpect(jsonPath("$.error").value(containsString("fecha")));
                bad(token, patch("/api/items/" + item), "{\"" + field + "\":\"" + date + "\"}");
                bad(token, post("/api/lists/" + list + "/import"), "{\"items\":[{\"symbol\":\"ZZ\",\"" + field + "\":\"" + date + "\"}]}");
                bad(token, post("/api/backup"), "{\"version\":2,\"lists\":[{\"name\":\"x\",\"items\":[{\"symbol\":\"A\",\"" + field + "\":\"" + date + "\"}]}]}");
            }
            // Lo que la base de datos sí admite, también lo lejano o lo pasado, sigue entrando.
            send(token, patch("/api/items/" + item), "{\"" + field + "\":\"9999-12-31\"}").andExpect(status().isOk());
            send(token, patch("/api/items/" + item), "{\"" + field + "\":\"1999-01-01\"}").andExpect(status().isOk());
        }
    }

    /** 22: el mismo ticker dos veces en la cartera de una copia daba «Otra petición ha cambiado estos datos». */
    @Test
    void unaCopiaConUnTickerRepetidoLoDice() throws Exception {
        bad(account(), post("/api/backup"), "{\"version\":2,\"lists\":[],\"portfolio\":{\"instruments\":["
                + "{\"ticker\":\"ABC\",\"currency\":\"EUR\"},{\"ticker\":\" abc\",\"currency\":\"EUR\"}],\"operations\":[]}}")
                .andExpect(jsonPath("$.error").value(containsString("ABC")));
    }

    /** 23: horas y fechas que no existen ya no se guardan. */
    @Test
    void lasHorasYFechasImposiblesNoSeGuardan() throws Exception {
        String token = account();
        for (String field : new String[]{"quietFrom", "quietTo", "dailySummaryAt"}) {
            bad(token, patch("/api/settings"), "{\"notifications\":{\"" + field + "\":\"99:99\"}}");
            bad(token, patch("/api/settings"), "{\"notifications\":{\"" + field + "\":\"12:60\"}}");
        }
        send(token, patch("/api/settings"), "{\"notifications\":{\"quietFrom\":\"23:59\",\"quietTo\":\"24:00\",\"dailySummaryAt\":\"00:00\"}}")
                .andExpect(status().isOk());
        bad(token, put("/api/settings/price-alerts/l"), line("2026-13-40", "2026-02-01"));
        bad(token, put("/api/settings/price-alerts/l"), line("2026-01-01", "2026-02-01T99:99Z"));
        bad(token, patch("/api/settings"), "{\"priceAlerts\":[{\"id\":\"l\",\"symbol\":\"KO\",\"op\":\"above\",\"price\":0,\"kind\":\"line\","
                + "\"line\":{\"t1\":\"2026-02-30\",\"p1\":1,\"t2\":\"2026-03-01\",\"p2\":2}}]}");
        send(token, put("/api/settings/price-alerts/l"), line("2028-02-29", "2026-02-01T15:30Z")).andExpect(status().isOk());
        bad(token, put("/api/drawings/KO"), "[" + drawing("d", "2026-99-99") + "]");
        bad(token, put("/api/drawings/KO"), "[" + drawing("d", "2026-02-01T25:00Z") + "]");
        send(token, put("/api/drawings/KO"), "[" + drawing("d", "2026-02-28") + "]").andExpect(status().isOk());
    }

    /** 23: lo que ya estaba guardado se lee como está y no estorba al cambiar lo demás ni al restaurar su copia. */
    @Test
    void loImposibleYaGuardadoNoEstorba() throws Exception {
        String token = account();
        UUID user = userId(token);
        send(token, patch("/api/settings"), "{\"notifications\":{\"quietFrom\":\"01:11\"}}").andExpect(status().isOk());
        send(token, put("/api/settings/price-alerts/l"), line("2026-01-01", "2026-02-01")).andExpect(status().isOk());
        send(token, put("/api/drawings/KO"), "[" + drawing("d", "2026-01-02") + "]").andExpect(status().isOk());
        jdbc.update("UPDATE cartera.user_settings SET data = replace(replace(data::text, '01:11', '99:99'), '2026-01-01', '2026-13-40')::jsonb WHERE user_id = ?", user);
        jdbc.update("UPDATE cartera.chart_drawings SET drawings = replace(drawings::text, '2026-01-02', '2026-99-99')::jsonb WHERE user_id = ?", user);

        expectStored(token);
        // Cambiar otra cosa, o reenviar lo mismo (lo hace la web), sigue funcionando.
        send(token, patch("/api/settings"), "{\"theme\":\"dark\",\"notifications\":{\"quietFrom\":\"99:99\",\"near\":false}}").andExpect(status().isOk());
        send(token, put("/api/settings/price-alerts/l"), line("2026-13-40", "2026-02-01")).andExpect(status().isOk());
        send(token, put("/api/drawings/KO"), "[" + drawing("d", "2026-99-99") + "," + drawing("e", "2026-03-02") + "]").andExpect(status().isOk());

        Long snapshot = backup.snapshot(user, "prueba", false);
        String copy = send(token, get("/api/backup"), null).andReturn().getResponse().getContentAsString();
        // En la misma cuenta vuelve todo tal cual, desde el fichero y desde la copia guardada.
        restore(token, copy).andExpect(status().isOk());
        expectStored(token);
        send(token, post("/api/snapshots/" + snapshot + "/restore"), null).andExpect(status().isOk());
        expectStored(token);

        // En una cuenta que no los tenía, entra el resto y lo imposible no se escribe.
        String other = account();
        restore(other, copy).andExpect(status().isOk());
        JsonNode settings = read(other, "/api/settings");
        assertThat(settings.path("theme").asString()).isEqualTo("dark");
        assertThat(settings.path("notifications").path("quietFrom").asString()).isEqualTo("22:00");
        assertThat(settings.path("notifications").path("near").asBoolean()).isFalse();
        assertThat(settings.path("priceAlerts").size()).isZero();
        assertThat(read(other, "/api/drawings/KO").size()).isEqualTo(1);
        assertThat(read(other, "/api/drawings/KO").path(0).path("id").asString()).isEqualTo("e");
    }

    private void expectStored(String token) throws Exception {
        JsonNode settings = read(token, "/api/settings");
        assertThat(settings.path("notifications").path("quietFrom").asString()).isEqualTo("99:99");
        assertThat(settings.path("priceAlerts").path(0).path("line").path("t1").asString()).isEqualTo("2026-13-40");
        assertThat(read(token, "/api/drawings/KO").path(0).path("points").path(0).path("t").asString()).isEqualTo("2026-99-99");
    }

    // --- ayudas ---

    private static String op(String ticker, String date) {
        return "{\"date\":\"" + date + "\",\"ticker\":\"" + ticker + "\",\"type\":\"buy\",\"shares\":1,\"price\":10,\"amountEur\":10}";
    }

    private static String line(String t1, String t2) {
        return "{\"symbol\":\"KO\",\"op\":\"above\",\"price\":0,\"kind\":\"line\",\"line\":{\"t1\":\"" + t1 + "\",\"p1\":1,\"t2\":\"" + t2 + "\",\"p2\":2}}";
    }

    private static String drawing(String id, String t) {
        return "{\"id\":\"" + id + "\",\"type\":\"hline\",\"points\":[{\"t\":\"" + t + "\",\"p\":1}]}";
    }

    private void operation(String token, String ticker) throws Exception {
        send(token, post("/api/operations"), "{\"operation\":" + op(ticker, "2026-01-02") + "}").andExpect(status().isCreated());
    }

    private ResultActions send(String token, MockHttpServletRequestBuilder req, String body) throws Exception {
        req.header(HttpHeaders.AUTHORIZATION, "Bearer " + token).header(HttpHeaders.ORIGIN, ORIGIN);
        if (body != null) req.contentType(MediaType.APPLICATION_JSON).content(body);
        return mvc.perform(req);
    }

    private ResultActions bad(String token, MockHttpServletRequestBuilder req, String body) throws Exception {
        return send(token, req, body).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").isString());
    }

    private void nul(String token, MockHttpServletRequestBuilder req, String body) throws Exception {
        bad(token, req, body).andExpect(jsonPath("$.error").value(containsString("carácter")));
    }

    private ResultActions restore(String token, String body) throws Exception {
        return send(token, post("/api/backup"), body);
    }

    private JsonNode read(String token, String path) throws Exception {
        return json.readTree(send(token, get(path), null).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private long firstList(String token) throws Exception {
        return read(token, "/api/lists").path(0).path("id").asLong();
    }

    private long id(ResultActions result) throws Exception {
        return json.readTree(result.andReturn().getResponse().getContentAsString()).path("id").asLong();
    }

    private UUID userId(String token) throws Exception {
        return UUID.fromString(read(token, "/api/users/me").path("id").asString());
    }

    private String account() throws Exception {
        String res = mvc.perform(post("/api/auth/password/register").header(HttpHeaders.ORIGIN, ORIGIN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"entrada-" + UUID.randomUUID() + "@test.invalid\",\"password\":\"una-contraseña-de-prueba-larga\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return json.readTree(res).path("accessToken").asString();
    }
}

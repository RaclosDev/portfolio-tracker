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
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Copias de seguridad (auditoría del 20-dic, B9 y B16): el formato 2 lleva los dibujos y las preferencias, el 1 se
 * sigue pudiendo restaurar sin que borre nada de eso, la copia diaria no se repite si no ha cambiado nada, y una copia
 * con operaciones de un valor que no trae se restaura creando el valor.
 */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=",
        "app.rate-limiting.enabled=false",
        "app.alerts.scheduler-enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class BackupFormatIntegrationTest {

    private static final String ORIGIN = "http://localhost:5173";
    private static final String PASSWORD = "una-contraseña-de-prueba-larga";
    private static final String LINE = "[{\"id\":\"a\",\"type\":\"hline\",\"points\":[{\"t\":\"2026-01-02\",\"p\":10.5}]}]";
    private static final String ONE_LIST = "\"lists\":[{\"name\":\"Bancos\",\"items\":[{\"symbol\":\"SANCOPIA.MC\"}]}]";

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    // El mismo doble que AuditRegressionTest: así comparten contexto de Spring (y la restauración no sale a la red).
    @MockitoBean private IsinLookup isins;

    @Autowired private MockMvc mvc;
    @Autowired private JsonMapper json;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private BackupService backup;

    @Test
    void laCopiaLlevaDibujosYPreferenciasYRestaurarlaLosDevuelve() throws Exception {
        String token = register("formato2-" + UUID.randomUUID() + "@test.invalid");
        restore(token, "{\"version\":1," + ONE_LIST + "}");
        drawings(token, "AMZN", LINE);
        prefs(token, "{\"grafico.indicadores\":[\"sma\"],\"tabla.orden\":\"nombre\"}");

        String copy = mvc.perform(auth(get("/api/backup"), token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2))
                .andExpect(jsonPath("$.drawings.AMZN[0].id").value("a"))
                .andExpect(jsonPath("$.prefs['tabla.orden']").value("nombre"))
                .andReturn().getResponse().getContentAsString();

        // Después de la copia cambian los dibujos (uno retocado y otro valor nuevo) y las preferencias.
        drawings(token, "AMZN", "[]");
        drawings(token, "MSFT", LINE);
        prefs(token, "{\"tabla.orden\":\"precio\",\"nueva\":1,\"grafico.indicadores\":null}");

        restore(token, copy);

        mvc.perform(auth(get("/api/drawings/AMZN"), token)).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value("a"));
        mvc.perform(auth(get("/api/drawings/MSFT"), token)).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(auth(get("/api/prefs"), token)).andExpect(jsonPath("$['tabla.orden']").value("nombre"))
                .andExpect(jsonPath("$['grafico.indicadores'][0]").value("sma"))
                .andExpect(jsonPath("$.nueva").doesNotExist());
        // La copia de «antes de importar» también los lleva: restaurar se puede deshacer.
        JsonNode before = json.readTree(jdbc.queryForObject(
                "SELECT data::text FROM cartera.snapshots WHERE user_id = ? ORDER BY id DESC LIMIT 1", String.class, userId(token)));
        assertThat(before.path("drawings").path("MSFT").size()).isEqualTo(1);
        assertThat(before.path("prefs").path("nueva").asInt()).isEqualTo(1);
    }

    @Test
    void unaCopiaDelFormato1SeRestauraSinBorrarDibujosNiPreferencias() throws Exception {
        String token = register("formato1-" + UUID.randomUUID() + "@test.invalid");
        drawings(token, "AMZN", LINE);
        prefs(token, "{\"tabla.orden\":\"nombre\"}");

        restore(token, "{\"version\":1," + ONE_LIST + "}");

        mvc.perform(auth(get("/api/drawings/AMZN"), token)).andExpect(jsonPath("$.length()").value(1));
        mvc.perform(auth(get("/api/prefs"), token)).andExpect(jsonPath("$['tabla.orden']").value("nombre"));
        mvc.perform(auth(post("/api/backup"), token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"version\":3,\"lists\":[]}")).andExpect(status().isBadRequest());
        // Unos dibujos con mala forma se rechazan antes de tocar nada.
        mvc.perform(auth(post("/api/backup"), token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"version\":2,\"lists\":[],\"drawings\":{\"AMZN\":\"no es una lista\"}}"))
                .andExpect(status().isBadRequest());
        mvc.perform(auth(get("/api/lists"), token)).andExpect(jsonPath("$[0].name").value("Bancos"));
    }

    @Test
    void laCopiaDiariaNoSeRepiteSiNoHaCambiadoNada() throws Exception {
        String token = register("diaria-" + UUID.randomUUID() + "@test.invalid");
        UUID user = userId(token);
        assertThat(backup.dailySnapshot(user)).as("cuenta vacía: sin copia").isNull();
        restore(token, "{\"version\":1," + ONE_LIST + "}");

        assertThat(backup.dailySnapshot(user)).as("primera copia con datos").isNotNull();
        assertThat(backup.dailySnapshot(user)).as("nada ha cambiado").isNull();
        assertThat(backup.dailySnapshot(user)).isNull();

        prefs(token, "{\"tabla.orden\":\"nombre\"}");
        assertThat(backup.dailySnapshot(user)).as("ha cambiado una preferencia").isNotNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cartera.snapshots WHERE user_id = ? AND reason = 'diaria'",
                Integer.class, user)).isEqualTo(2);
    }

    @Test
    void restaurarOperacionesDeUnValorQueLaCopiaNoTraeCreaElValor() throws Exception {
        String token = register("huerfana-" + UUID.randomUUID() + "@test.invalid");
        restore(token, "{\"version\":1,\"lists\":[],\"portfolio\":{\"instruments\":[],\"operations\":[{\"date\":\"2026-01-05\","
                + "\"ticker\":\"SINVALOR\",\"type\":\"buy\",\"shares\":1,\"price\":10,\"fees\":0,\"amountEur\":10}]}}");
        assertThat(jdbc.queryForObject("SELECT currency FROM cartera.instruments WHERE user_id = ? AND ticker = 'SINVALOR'",
                String.class, userId(token))).isEqualTo("EUR");
    }

    private void restore(String token, String body) throws Exception {
        mvc.perform(auth(post("/api/backup"), token).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk());
    }

    private void drawings(String token, String symbol, String body) throws Exception {
        mvc.perform(auth(put("/api/drawings/" + symbol), token).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk());
    }

    private void prefs(String token, String body) throws Exception {
        mvc.perform(auth(patch("/api/prefs"), token).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk());
    }

    private UUID userId(String token) throws Exception {
        String me = mvc.perform(auth(get("/api/users/me"), token)).andReturn().getResponse().getContentAsString();
        return UUID.fromString(json.readTree(me).get("id").asString());
    }

    private String register(String email) throws Exception {
        String res = mvc.perform(post("/api/auth/password/register").header(HttpHeaders.ORIGIN, ORIGIN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"" + email + "\",\"password\":\"" + PASSWORD + "\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return json.readTree(res).get("accessToken").asString();
    }

    private static MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder req, String token) {
        return req.header(HttpHeaders.AUTHORIZATION, "Bearer " + token).header(HttpHeaders.ORIGIN, ORIGIN);
    }
}

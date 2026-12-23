package com.cartera;

import com.cartera.service.Quotas;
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

import java.time.LocalDate;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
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

    /** El estilo y el icono «paper» se retiraron: lo guardado con ellos se sigue leyendo, sin perder nada más. */
    @Test
    void losAjustesConElEstiloRetiradoPasanAlNormalSinPerderLosDemas() throws Exception {
        String token = register("retirado-" + UUID.randomUUID() + "@test.invalid");
        // Una app sin actualizar los manda con los demás.
        String old = "\"skin\":\"paper\",\"appIcon\":\"paper\",\"theme\":\"dark\",\"defaultInvest\":900,\"colors\":{\"up\":\"#123456\"}";
        mvc.perform(auth(patch("/api/settings"), token).contentType(MediaType.APPLICATION_JSON).content("{" + old + "}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.appIcon").value("ink")).andExpect(jsonPath("$.skin").doesNotExist());
        expectConverted(token);
        // Lo que ya estaba guardado en la base de datos no se toca: se convierte al leer.
        UUID user = userId(token);
        jdbc.update("UPDATE cartera.user_settings SET data = CAST(? AS jsonb) WHERE user_id = ?", "{" + old + "}", user);
        expectConverted(token);
        assertThat(jdbc.queryForObject("SELECT data->>'skin' FROM cartera.user_settings WHERE user_id = ?", String.class, user)).isEqualTo("paper");
        mvc.perform(auth(patch("/api/settings"), token).contentType(MediaType.APPLICATION_JSON).content("{\"density\":\"compact\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.density").value("compact"));
        expectConverted(token);
        // Una copia de entonces, restaurada en otra cuenta.
        String other = register("retirado2-" + UUID.randomUUID() + "@test.invalid");
        restore(other, "{\"version\":2,\"settings\":{" + old + "}," + ONE_LIST + "}");
        expectConverted(other);
    }

    private void expectConverted(String token) throws Exception {
        mvc.perform(auth(get("/api/settings"), token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.appIcon").value("ink")).andExpect(jsonPath("$.skin").doesNotExist())
                .andExpect(jsonPath("$.theme").value("dark")).andExpect(jsonPath("$.defaultInvest").value(900))
                .andExpect(jsonPath("$.colors.up").value("#123456"));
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

    /** P3-5: el nombre largo daba «Ya tienes una lista con ese nombre». */
    @Test
    void unNombreDeListaDemasiadoLargoORepetidoSeExplica() throws Exception {
        String token = register("nombre-" + UUID.randomUUID() + "@test.invalid");
        rejected(token, "{\"version\":2,\"lists\":[{\"name\":\"" + "x".repeat(61) + "\",\"items\":[]}]}", 400)
                .andExpect(jsonPath("$.error").value(containsString("demasiado largo")));
        rejected(token, "{\"version\":2,\"lists\":[{\"name\":\"Bancos\",\"items\":[]},{\"name\":\"Bancos \",\"items\":[]}]}", 400)
                .andExpect(jsonPath("$.error").value(containsString("mismo nombre")));
        restore(token, "{\"version\":2,\"lists\":[{\"name\":\"" + "x".repeat(60) + "\",\"items\":[]}]}");
    }

    /** P3-5: se guarda lo mismo que al dibujar. Lo que ya no se entiende se descarta sin perder el resto de la copia. */
    @Test
    void losDibujosRestauradosPasanLasMismasReglas() throws Exception {
        String token = register("dibujos-" + UUID.randomUUID() + "@test.invalid");
        String good = LINE.substring(1, LINE.length() - 1);
        String legacy = "{\"id\":\"viejo\",\"type\":\"hline\",\"price\":7.5}";
        String unknown = "{\"id\":\"b\",\"type\":\"no-existe\",\"points\":[{\"t\":\"2026-01-02\",\"p\":1}]}";
        String huge = "{\"id\":\"c\",\"type\":\"text\",\"points\":[{\"t\":\"2026-01-02\",\"p\":1}],\"text\":\"" + "x".repeat(5000) + "\"}";
        restore(token, "{\"version\":2," + ONE_LIST + ",\"drawings\":{\"AMZN\":[" + String.join(",", good, legacy, unknown, huge) + "]}}");
        mvc.perform(auth(get("/api/drawings/AMZN"), token)).andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].id").value("a"))
                .andExpect(jsonPath("$[1].points[0].p").value(7.5));

        StringBuilder many = new StringBuilder();
        for (int i = 0; i <= Quotas.MAX_DRAWING_SYMBOLS; i++) many.append(i == 0 ? "" : ",").append("\"S").append(i).append("\":").append(LINE);
        rejected(token, "{\"version\":2,\"lists\":[],\"drawings\":{" + many + "}}", 422);
        // Se ha deshecho todo: siguen la lista y los dibujos de antes.
        mvc.perform(auth(get("/api/lists"), token)).andExpect(jsonPath("$[0].name").value("Bancos"));
        mvc.perform(auth(get("/api/drawings/AMZN"), token)).andExpect(jsonPath("$.length()").value(2));
    }

    /** P3-6: lo desmedido no entra por ninguna puerta, y lo que ya estaba guardado se puede restaurar y corregir. */
    @Test
    void fechasEImportesFueraDeLoRazonable() throws Exception {
        String token = register("limites-" + UUID.randomUUID() + "@test.invalid");
        String soon = LocalDate.now().plusMonths(3).toString();
        String[] wrong = {operation("0001-01-01", "10"), operation("1899-12-31", "10"),
                operation(LocalDate.now().plusYears(3).toString(), "10"), operation("2026-01-05", "1e308")};
        for (String op : wrong) {
            mvc.perform(auth(post("/api/operations"), token).contentType(MediaType.APPLICATION_JSON).content("{\"operation\":" + op + "}"))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.issues.length()").value(1));
            mvc.perform(auth(post("/api/portfolio/import"), token).contentType(MediaType.APPLICATION_JSON)
                    .content("{\"instruments\":[],\"operations\":[" + op + "]}")).andExpect(status().isBadRequest());
            rejected(token, copyWith(op), 400);
        }
        // Una fecha futura cercana (un cobro anunciado) sí.
        mvc.perform(auth(post("/api/operations"), token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"operation\":" + operation(soon, "10") + "}")).andExpect(status().isCreated());

        // Una de antes de haber límites: su copia vuelve a entrar en la cuenta y se puede cambiar lo demás.
        UUID user = userId(token);
        jdbc.update("UPDATE cartera.operations SET date = DATE '0201-01-05' WHERE user_id = ?", user);
        Long snapshot = backup.snapshot(user, "prueba", false);
        String copy = mvc.perform(auth(get("/api/backup"), token)).andReturn().getResponse().getContentAsString();
        restore(token, copy);
        Long id = jdbc.queryForObject("SELECT id FROM cartera.operations WHERE user_id = ?", Long.class, user);
        mvc.perform(auth(put("/api/operations/" + id), token).contentType(MediaType.APPLICATION_JSON)
                .content(operation("0201-01-05", "12"))).andExpect(status().isOk());
        restore(token, "{\"version\":1,\"lists\":[],\"portfolio\":{\"instruments\":[],\"operations\":[]}}");
        mvc.perform(auth(post("/api/snapshots/" + snapshot + "/restore"), token)).andExpect(status().isOk());
    }

    private static String operation(String date, String amount) {
        return "{\"date\":\"" + date + "\",\"ticker\":\"LIMITE\",\"type\":\"buy\",\"shares\":1,\"price\":10,\"fees\":0,\"amountEur\":" + amount + "}";
    }

    private static String copyWith(String operation) {
        return "{\"version\":1,\"lists\":[],\"portfolio\":{\"instruments\":[],\"operations\":[" + operation + "]}}";
    }

    private ResultActions rejected(String token, String body, int status) throws Exception {
        return mvc.perform(auth(post("/api/backup"), token).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().is(status));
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

package com.cartera;

import com.cartera.repository.UserRepository;
import com.cartera.service.alerts.AlertWorkset;
import com.cartera.service.market.composition.IsinLookup;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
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
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.cookie;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** La API de punta a punta con Postgres real: cuentas, listas, valores, ajustes e importación de la cartera. */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=",
        "app.rate-limiting.enabled=false",
        "app.alerts.scheduler-enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class ApiIntegrationTest {

    private static final String ORIGIN = "http://localhost:5173";

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    /** Sin red: el ISIN automático preguntaría a Yahoo y Financial Hub. */
    @MockitoBean private IsinLookup isins;

    @Autowired private MockMvc mvc;
    @Autowired private JsonMapper json;
    @Autowired private UserRepository users;
    @Autowired private AlertWorkset workset;

    @Test
    void healthAndConfigArePublic() throws Exception {
        // Sin sesión solo «ok» y la versión; el detalle se comprueba en HealthIntegrationTest.
        mvc.perform(get("/api/health")).andExpect(status().isOk()).andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.version").isString())
                .andExpect(jsonPath("$.alerts").doesNotExist());
        mvc.perform(get("/api/auth/config")).andExpect(status().isOk()).andExpect(jsonPath("$.registrationEnabled").value(true));
        mvc.perform(get("/actuator/health/liveness")).andExpect(status().isOk());
    }

    @Test
    void apiNeedsASession() throws Exception {
        mvc.perform(get("/api/lists")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/lists").header(HttpHeaders.AUTHORIZATION, "Bearer no-es-un-token")).andExpect(status().isUnauthorized());
    }

    @Test
    void registerLoginAndProfile() throws Exception {
        String email = "alta-" + UUID.randomUUID() + "@test.invalid";
        mvc.perform(post("/api/auth/password/register").header(HttpHeaders.ORIGIN, ORIGIN).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"" + email + "\",\"password\":\"corta\"}"))
                .andExpect(status().isBadRequest());
        String token = register(email);
        mvc.perform(post("/api/auth/password/login").header(HttpHeaders.ORIGIN, ORIGIN).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"" + email + "\",\"password\":\"otra-contraseña-mala\"}"))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/auth/password/login").header(HttpHeaders.ORIGIN, ORIGIN).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"" + email + "\",\"password\":\"" + PASSWORD + "\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.accessToken").isString())
                // El usuario viene con el token: el front no tiene que pedir /api/users/me al arrancar.
                .andExpect(jsonPath("$.user.email").value(email)).andExpect(jsonPath("$.user.googleLinked").value(false));
        mvc.perform(auth(get("/api/users/me"), token)).andExpect(status().isOk()).andExpect(jsonPath("$.email").value(email));
    }

    @Test
    void listsAndItemsBelongToTheirOwner() throws Exception {
        when(isins.isinOf(anyString())).thenReturn("ES0113900J37");
        String ana = register("ana-" + UUID.randomUUID() + "@test.invalid");
        String luis = register("luis-" + UUID.randomUUID() + "@test.invalid");

        JsonNode list = body(mvc.perform(auth(post("/api/lists"), ana).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Bancos\"}")).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        long listId = list.get("id").asLong();

        JsonNode item = body(mvc.perform(auth(post("/api/items"), ana).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"listId\":" + listId + ",\"symbol\":\"san.mc\",\"buyPrices\":[4.5,4]}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        assertThat(item.get("symbol").asString()).isEqualTo("SAN.MC");
        assertThat(item.get("isin").asString()).isEqualTo("ES0113900J37");
        long itemId = item.get("id").asLong();

        mvc.perform(auth(patch("/api/items/" + itemId), luis).contentType(MediaType.APPLICATION_JSON).content("{\"notes\":\"mío\"}"))
                .andExpect(status().isNotFound());
        mvc.perform(auth(get("/api/lists"), luis)).andExpect(status().isOk()).andExpect(jsonPath("$[?(@.id == " + listId + ")]").isEmpty());

        mvc.perform(auth(patch("/api/items/" + itemId), ana).contentType(MediaType.APPLICATION_JSON).content("{\"notes\":\"vigilar\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.notes").value("vigilar"));
        mvc.perform(auth(delete("/api/items/" + itemId), luis)).andExpect(status().isNotFound());
        mvc.perform(auth(delete("/api/items/" + itemId), ana)).andExpect(status().isNoContent());
    }

    @Test
    void bootstrapBringsTheFirstScreenInOneRequest() throws Exception {
        String ana = register("boot-" + UUID.randomUUID() + "@test.invalid");
        String luis = register("boot-" + UUID.randomUUID() + "@test.invalid");
        long mine = body(mvc.perform(auth(post("/api/lists"), ana).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Bancos\"}")).andReturn().getResponse().getContentAsString()).get("id").asLong();
        // Con datos: un valor en la lista y una posición en cartera (vacías no pasaban por los mismos caminos).
        mvc.perform(auth(post("/api/items"), ana).contentType(MediaType.APPLICATION_JSON)
                .content("{\"listId\":" + mine + ",\"symbol\":\"san.mc\",\"buyPrices\":[4.5]}")).andExpect(status().isCreated());
        mvc.perform(auth(post("/api/portfolio/import"), ana).contentType(MediaType.APPLICATION_JSON).content("""
                {"instruments":[{"ticker":"SAN","symbol":"SAN.MC","currency":"EUR"}],
                 "operations":[{"date":"2026-01-05","ticker":"SAN","type":"buy","shares":100,"price":5,"amountEur":500}]}"""))
                .andExpect(status().isOk());

        mvc.perform(auth(get("/api/bootstrap").param("list", String.valueOf(mine)).param("page", "lista"), ana))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.listId").value(mine))
                .andExpect(jsonPath("$.settings").exists())
                .andExpect(jsonPath("$.lists[?(@.id == " + mine + ")]").exists())
                .andExpect(jsonPath("$.watchlist").exists())
                .andExpect(jsonPath("$.watchlist.rows.length()").value(1))
                .andExpect(jsonPath("$.portfolio.operations.length()").value(1))
                .andExpect(jsonPath("$.visited").isArray())
                .andExpect(jsonPath("$.touchedOrders").isArray());
        mvc.perform(auth(get("/api/bootstrap").param("list", "-1"), ana))
                .andExpect(status().isOk()).andExpect(jsonPath("$.listId").value(-1));
        // Una lista ajena no se abre: se cae a la primera propia.
        mvc.perform(auth(get("/api/bootstrap").param("list", String.valueOf(mine)), luis))
                .andExpect(status().isOk()).andExpect(jsonPath("$.listId").value(org.hamcrest.Matchers.not(mine)));
        mvc.perform(auth(get("/api/bootstrap").param("page", "otra"), ana)).andExpect(status().isBadRequest());
        mvc.perform(get("/api/bootstrap")).andExpect(status().isUnauthorized());
        // En directo, la cartera solo pide precios y divisas: sin operaciones ni instrumentos.
        mvc.perform(auth(get("/api/portfolio/quotes"), ana))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.quotes").exists())
                .andExpect(jsonPath("$.fx").exists())
                .andExpect(jsonPath("$.operations").doesNotExist());
    }

    @Test
    void settingsArePatchedPartially() throws Exception {
        String token = register("ajustes-" + UUID.randomUUID() + "@test.invalid");
        mvc.perform(auth(patch("/api/settings"), token).contentType(MediaType.APPLICATION_JSON).content("{\"baseCurrency\":\"USD\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.baseCurrency").value("USD"));
        mvc.perform(auth(get("/api/settings"), token)).andExpect(status().isOk()).andExpect(jsonPath("$.baseCurrency").value("USD"));
        mvc.perform(auth(patch("/api/settings"), token).contentType(MediaType.APPLICATION_JSON).content("{\"baseCurrency\":\"dólares\"}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void prefsAreSharedAcrossDevicesAndPatchedByKey() throws Exception {
        String token = register("prefs-" + UUID.randomUUID() + "@test.invalid");
        mvc.perform(auth(get("/api/prefs"), token)).andExpect(status().isOk()).andExpect(jsonPath("$").isEmpty());
        mvc.perform(auth(patch("/api/prefs"), token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"watchlist.velas.indicadores\":[{\"id\":\"macd\",\"kind\":\"macd\"}],\"watchlist.velas.tipo\":\"line\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$['watchlist.velas.tipo']").value("line"));
        // Otra clave no pisa las anteriores; null la borra.
        mvc.perform(auth(patch("/api/prefs"), token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"watchlist.velas.tipo\":null,\"watchlist.orden.1\":{\"id\":\"name\",\"dir\":\"asc\"}}"))
                .andExpect(status().isOk());
        mvc.perform(auth(get("/api/prefs"), token)).andExpect(status().isOk())
                .andExpect(jsonPath("$['watchlist.velas.indicadores'][0].kind").value("macd"))
                .andExpect(jsonPath("$['watchlist.velas.tipo']").doesNotExist())
                .andExpect(jsonPath("$['watchlist.orden.1'].dir").value("asc"));
        mvc.perform(auth(get("/api/bootstrap"), token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.prefs['watchlist.velas.indicadores'][0].kind").value("macd"));
        // Los ajustes siguen funcionando y no tocan las preferencias.
        mvc.perform(auth(patch("/api/settings"), token).contentType(MediaType.APPLICATION_JSON).content("{\"baseCurrency\":\"USD\"}"))
                .andExpect(status().isOk());
        mvc.perform(auth(get("/api/prefs"), token)).andExpect(jsonPath("$['watchlist.orden.1'].id").value("name"));
        mvc.perform(auth(patch("/api/prefs"), token).contentType(MediaType.APPLICATION_JSON).content("{\"mal nombre\":1}"))
                .andExpect(status().isBadRequest());
        mvc.perform(auth(patch("/api/prefs"), token).contentType(MediaType.APPLICATION_JSON).content("[1]"))
                .andExpect(status().isBadRequest());
        mvc.perform(auth(patch("/api/prefs"), token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"grande\":\"" + "x".repeat(70_000) + "\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/prefs")).andExpect(status().isUnauthorized());
    }

    @Test
    void importSkipsDuplicatesUnlessAsked() throws Exception {
        String token = register("cartera-" + UUID.randomUUID() + "@test.invalid");
        String req = """
                {"instruments":[{"ticker":"SAN","symbol":"SAN.MC","currency":"EUR"}],
                 "operations":[{"date":"2026-01-05","ticker":"SAN","type":"buy","shares":100,"price":5,"amountEur":500}]}""";
        mvc.perform(auth(post("/api/portfolio/import"), token).contentType(MediaType.APPLICATION_JSON).content(req))
                .andExpect(status().isOk()).andExpect(jsonPath("$.imported").value(1));
        mvc.perform(auth(post("/api/portfolio/import"), token).contentType(MediaType.APPLICATION_JSON).content(req))
                .andExpect(status().isOk()).andExpect(jsonPath("$.imported").value(0)).andExpect(jsonPath("$.skipped").value(1));
        mvc.perform(auth(post("/api/portfolio/import"), token).contentType(MediaType.APPLICATION_JSON)
                        .content(req.replace("\"amountEur\":500", "\"amountEur\":-500")))
                .andExpect(status().isBadRequest());
        // El origen es el que dice el archivo: el Excel propio trae operaciones apuntadas a mano.
        mvc.perform(auth(post("/api/portfolio/import"), token).contentType(MediaType.APPLICATION_JSON)
                        .content(req.replace("2026-01-05", "2026-01-06").replace("\"amountEur\":500", "\"amountEur\":500,\"source\":\"excel\"")))
                .andExpect(status().isOk());
        mvc.perform(auth(get("/api/portfolio"), token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.operations[?(@.source == 'manual')].date").value("2026-01-05"))
                .andExpect(jsonPath("$.operations[?(@.source == 'excel')].date").value("2026-01-06"));
        mvc.perform(auth(get("/api/portfolio/history"), token).param("from", "2026-02-30").param("to", "2026-03-01"))
                .andExpect(status().isBadRequest());
    }

    /** Un valor que estrena ISIN: el extracto siguiente trae el nuevo. Solo si el cliente dice que es el mismo (495). */
    @Test
    void importRenewsTheIsinWhenAsked() throws Exception {
        String token = register("isin-" + UUID.randomUUID() + "@test.invalid");
        String req = """
                {"instruments":[{"ticker":"LIN","currency":"USD","isin":"IE00BZ12WP82"},{"ticker":"KO","currency":"USD","isin":"US1912161007"}],
                 "operations":[{"date":"2026-01-05","ticker":"LIN","type":"buy","shares":3,"price":320,"fxRate":1.1,"amountEur":872.73},
                               {"date":"2026-01-05","ticker":"KO","type":"buy","shares":3,"price":70,"fxRate":1.1,"amountEur":190.91}]}""";
        mvc.perform(auth(post("/api/portfolio/import"), token).contentType(MediaType.APPLICATION_JSON).content(req)).andExpect(status().isOk());
        String next = """
                {"instruments":[{"ticker":"LIN","currency":"USD","isin":"IE000S9YS762"}],
                 "operations":[{"date":"2026-02-05","ticker":"LIN","type":"dividend","fxRate":1.1,"amountEur":4}]}""";
        mvc.perform(auth(post("/api/portfolio/import"), token).contentType(MediaType.APPLICATION_JSON).content(next))
                .andExpect(status().isBadRequest());
        mvc.perform(auth(post("/api/portfolio/import"), token).contentType(MediaType.APPLICATION_JSON)
                        .content(next.replace("\"instruments\"", "\"renewed\":[\"LIN\"],\"instruments\"")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.imported").value(1));
        // También si de ese valor no se añade nada: el cambio venía con operaciones de otros.
        mvc.perform(auth(post("/api/portfolio/import"), token).contentType(MediaType.APPLICATION_JSON).content("""
                        {"renewed":["KO"],"instruments":[{"ticker":"KO","currency":"USD","isin":"US1912161999"}],
                         "operations":[{"date":"2026-02-06","ticker":"LIN","type":"dividend","fxRate":1.1,"amountEur":5}]}"""))
                .andExpect(status().isOk());
        mvc.perform(auth(get("/api/portfolio"), token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.instruments[?(@.ticker == 'LIN')].isin").value("IE000S9YS762"))
                .andExpect(jsonPath("$.instruments[?(@.ticker == 'KO')].isin").value("US1912161999"));
    }

    /** B14: una pestaña que abrió la operación antes de que otra la cambiara no la pisa. */
    @Test
    void operationsRefuseToOverwriteWhatAnotherTabSaved() throws Exception {
        String token = register("version-" + UUID.randomUUID() + "@test.invalid");
        String created = mvc.perform(auth(post("/api/operations"), token).contentType(MediaType.APPLICATION_JSON).content("""
                        {"operation":{"date":"2026-01-05","ticker":"SAN","type":"buy","shares":100,"price":5,"amountEur":500},
                         "instrument":{"symbol":"SAN.MC","currency":"EUR"}}"""))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.version").value(0))
                .andReturn().getResponse().getContentAsString();
        long id = body(created).get("id").asLong();
        String edit = """
                {"operation":{"date":"2026-01-05","ticker":"SAN","type":"buy","shares":100,"price":5,"amountEur":%s,"version":%d}}""";
        // La pestaña A guarda con la versión que leyó (0): pasa y sube a 1.
        mvc.perform(auth(put("/api/operations/" + id), token).contentType(MediaType.APPLICATION_JSON).content(edit.formatted(510, 0)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.version").value(1)).andExpect(jsonPath("$.amountEur").value(510));
        // Repetir ese mismo cambio (se perdió la respuesta) no es un conflicto.
        mvc.perform(auth(put("/api/operations/" + id), token).contentType(MediaType.APPLICATION_JSON).content(edit.formatted(510, 0)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.amountEur").value(510)).andExpect(jsonPath("$.version").value(1));
        // La pestaña B, abierta antes, guarda con la 0: conflicto, y el cambio de A sigue ahí.
        mvc.perform(auth(put("/api/operations/" + id), token).contentType(MediaType.APPLICATION_JSON).content(edit.formatted(490, 0)))
                .andExpect(status().isConflict());
        mvc.perform(auth(put("/api/operations/" + id), token).header(HttpHeaders.IF_MATCH, "\"0\"")
                        .contentType(MediaType.APPLICATION_JSON).content(edit.formatted(490, 1).replace(",\"version\":1", "")))
                .andExpect(status().isConflict());
        mvc.perform(auth(delete("/api/operations/" + id), token).header(HttpHeaders.IF_MATCH, "\"0\""))
                .andExpect(status().isConflict());
        // Con la versión buena, o sin versión (clientes de antes), sí.
        mvc.perform(auth(put("/api/operations/" + id), token).header(HttpHeaders.IF_MATCH, "\"1\"")
                        .contentType(MediaType.APPLICATION_JSON).content(edit.formatted(520, 1).replace(",\"version\":1", "")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.version").value(2));
        mvc.perform(auth(put("/api/operations/" + id), token).contentType(MediaType.APPLICATION_JSON)
                        .content(edit.formatted(530, 2).replace(",\"version\":2", "")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.version").value(3));
        // Cambiar el bróker en bloque también sube la versión.
        mvc.perform(auth(post("/api/operations/broker"), token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"ids\":[" + id + "],\"broker\":\"ING\"}"))
                .andExpect(status().isOk());
        mvc.perform(auth(put("/api/operations/" + id), token).contentType(MediaType.APPLICATION_JSON).content(edit.formatted(540, 3)))
                .andExpect(status().isConflict());
        mvc.perform(auth(delete("/api/operations/" + id), token).header(HttpHeaders.IF_MATCH, "\"4\""))
                .andExpect(status().isNoContent());
    }

    /** P1-1: repetir un alta cuya respuesta se perdió no la duplica, tampoco si llegan dos a la vez o el valor es nuevo. */
    @Test
    void retryingACreateWithTheSameClientIdKeepsOneOperation() throws Exception {
        String token = register("reintento-" + UUID.randomUUID() + "@test.invalid");
        String template = """
                {%s"operation":{"date":"2026-01-05","ticker":"SAN","type":"buy","shares":100,"price":5,"amountEur":500},
                 "instrument":{"symbol":"SAN.MC","name":"Santander","currency":"EUR"}}""";
        String clientId = UUID.randomUUID().toString();
        String withId = template.formatted("\"clientId\":\"" + clientId + "\",");
        java.util.concurrent.Callable<Long> create = () -> body(mvc.perform(auth(post("/api/operations"), token)
                        .contentType(MediaType.APPLICATION_JSON).content(withId))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").asLong();
        java.util.Set<Long> ids = new java.util.HashSet<>();
        try (var pool = java.util.concurrent.Executors.newFixedThreadPool(4)) {
            for (var f : pool.invokeAll(java.util.Collections.nCopies(4, create))) ids.add(f.get());
        }
        ids.add(create.call());
        assertThat(ids).hasSize(1);
        mvc.perform(auth(get("/api/portfolio"), token)).andExpect(jsonPath("$.operations.length()").value(1))
                .andExpect(jsonPath("$.instruments.length()").value(1));

        // El identificador es de cada cuenta y no sale en la copia; restaurarla no choca con él.
        String other = register("reintento-otra-" + UUID.randomUUID() + "@test.invalid");
        mvc.perform(auth(post("/api/operations"), other).contentType(MediaType.APPLICATION_JSON).content(withId))
                .andExpect(status().isCreated());
        mvc.perform(auth(get("/api/portfolio"), other)).andExpect(jsonPath("$.operations.length()").value(1));
        String copy = mvc.perform(auth(get("/api/backup"), token)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat(copy).doesNotContain(clientId);
        mvc.perform(auth(post("/api/backup"), token).contentType(MediaType.APPLICATION_JSON).content(copy))
                .andExpect(status().isOk());

        // Sin identificador (clientes de antes), dos altas iguales son dos; uno mal formado se rechaza.
        for (int i = 0; i < 2; i++) {
            mvc.perform(auth(post("/api/operations"), token).contentType(MediaType.APPLICATION_JSON).content(template.formatted("")))
                    .andExpect(status().isCreated());
        }
        mvc.perform(auth(get("/api/portfolio"), token)).andExpect(jsonPath("$.operations.length()").value(3));
        mvc.perform(auth(post("/api/operations"), token).contentType(MediaType.APPLICATION_JSON)
                .content(template.formatted("\"clientId\":\"no-vale\","))).andExpect(status().isBadRequest());
    }

    /** Deshacer un borrado: la operación vuelve con otro número, pero a su puesto del día, y no cambia lo que gasta la venta. */
    @Test
    void aRecoveredOperationGoesBackToItsPlaceInTheDay() throws Exception {
        String token = register("recuperar-" + UUID.randomUUID() + "@test.invalid");
        String buy = "{\"date\":\"2026-03-02\",\"ticker\":\"SAN\",\"type\":\"buy\",\"shares\":10,\"amountEur\":%d,\"notes\":\"%s\"}";
        java.util.Map<String, Long> ids = new java.util.HashMap<>();
        for (String name : List.of("a", "b", "c", "d")) {
            ids.put(name, createOperation(token, "{\"operation\":" + buy.formatted(100, name) + "}"));
        }
        // La primera: basta con numerarla a ella.
        mvc.perform(auth(delete("/api/operations/" + ids.get("a")), token)).andExpect(status().isNoContent());
        createOperation(token, "{\"operation\":" + buy.formatted(100, "a") + ",\"before\":[" + ids.get("b") + "," + ids.get("c") + "," + ids.get("d") + "]}");
        assertThat(dayOf(token)).containsExactly("a:1", "b:null", "c:null", "d:null");
        // Una de en medio: las de delante se numeran con ella; la versión de las tocadas sube.
        mvc.perform(auth(delete("/api/operations/" + ids.get("c")), token)).andExpect(status().isNoContent());
        createOperation(token, "{\"operation\":" + buy.formatted(100, "c") + ",\"before\":[" + ids.get("d") + "]}");
        assertThat(dayOf(token)).containsExactly("a:1", "b:2", "c:3", "d:null");
        // La última ya queda en su sitio: no se toca nada.
        mvc.perform(auth(delete("/api/operations/" + ids.get("d")), token)).andExpect(status().isNoContent());
        createOperation(token, "{\"operation\":" + buy.formatted(100, "d") + ",\"before\":[]}");
        assertThat(dayOf(token)).containsExactly("a:1", "b:2", "c:3", "d:null");
        // Las de otra cuenta no cuentan, y lo que no son números se rechaza.
        String other = register("recuperar-otra-" + UUID.randomUUID() + "@test.invalid");
        createOperation(other, "{\"operation\":" + buy.formatted(100, "x") + ",\"before\":[" + ids.get("b") + "]}");
        assertThat(dayOf(other)).containsExactly("x:null");
        for (String bad : List.of("7", "[\"a\"]")) {
            mvc.perform(auth(post("/api/operations"), token).contentType(MediaType.APPLICATION_JSON)
                    .content("{\"operation\":" + buy.formatted(100, "z") + ",\"before\":" + bad + "}")).andExpect(status().isBadRequest());
        }
    }

    private long createOperation(String token, String content) throws Exception {
        return body(mvc.perform(auth(post("/api/operations"), token).contentType(MediaType.APPLICATION_JSON).content(content))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").asLong();
    }

    /** «nota:orden» de cada operación, en el orden en que las procesa el motor (todas son compras del mismo día). */
    private List<String> dayOf(String token) throws Exception {
        var ops = body(mvc.perform(auth(get("/api/portfolio"), token)).andReturn().getResponse().getContentAsString()).get("operations");
        List<tools.jackson.databind.JsonNode> list = new java.util.ArrayList<>();
        ops.forEach(list::add);
        list.sort(java.util.Comparator.<tools.jackson.databind.JsonNode>comparingInt(o -> o.get("dayOrder").isNull() ? Integer.MAX_VALUE : o.get("dayOrder").asInt())
                .thenComparingLong(o -> o.get("id").asLong()));
        return list.stream().map(o -> o.get("notes").asString() + ":" + (o.get("dayOrder").isNull() ? "null" : o.get("dayOrder").asInt())).toList();
    }

    /** C2 y C3: el tipo se guarda en el valor y el servidor no acepta un traspaso desde lo que no es un fondo. */
    @Test
    void theStoredKindDecidesWhetherATransferIsAllowed() throws Exception {
        String token = register("tipo-" + UUID.randomUUID() + "@test.invalid");
        mvc.perform(auth(post("/api/portfolio/import"), token).contentType(MediaType.APPLICATION_JSON).content("""
                        {"instruments":[{"ticker":"IWDA","symbol":"IWDA.AS","currency":"EUR","kind":"ETF"},
                                        {"ticker":"FONDO","currency":"EUR","kind":"fund"}],
                         "operations":[{"date":"2025-01-10","ticker":"IWDA","type":"buy","shares":100,"amountEur":10000},
                                       {"date":"2025-01-10","ticker":"FONDO","type":"buy","shares":1,"amountEur":100}]}"""))
                .andExpect(status().isOk());
        String transfer = """
                {"operation":{"date":"2026-01-10","ticker":"%s","type":"%s","shares":%d,"amountEur":12000,"transferRef":"T1"}}""";
        mvc.perform(auth(post("/api/operations"), token).contentType(MediaType.APPLICATION_JSON)
                        .content(transfer.formatted("IWDA", "transfer_out", 100)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value(org.hamcrest.Matchers.containsString("Solo los fondos de inversión")));
        // Un tipo que no existe no se guarda.
        mvc.perform(auth(put("/api/instruments/IWDA"), token).contentType(MediaType.APPLICATION_JSON).content("{\"kind\":\"BONO\"}"))
                .andExpect(status().isBadRequest());
        // Si el usuario lo corrige a fondo, el traspaso entra; y no puede volver a ETF mientras el traspaso exista.
        mvc.perform(auth(put("/api/instruments/IWDA"), token).contentType(MediaType.APPLICATION_JSON).content("{\"kind\":\"FUND\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.kind").value("FUND"));
        mvc.perform(auth(post("/api/operations"), token).contentType(MediaType.APPLICATION_JSON)
                        .content(transfer.formatted("IWDA", "transfer_out", 100)))
                .andExpect(status().isCreated());
        mvc.perform(auth(put("/api/instruments/IWDA"), token).contentType(MediaType.APPLICATION_JSON).content("{\"kind\":\"ETF\"}"))
                .andExpect(status().isBadRequest());
        // Quitarle el tipo (null) vuelve a dejarlo a la deducción del navegador.
        mvc.perform(auth(put("/api/instruments/FONDO"), token).contentType(MediaType.APPLICATION_JSON).content("{\"kind\":null}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.kind").value(org.hamcrest.Matchers.nullValue()));
    }

    /** El importe de un traspaso completo es uno solo: corregirlo en una mitad lo corrige en la otra, o no cambia ninguna. */
    @Test
    void correctingATransferAmountChangesBothHalvesOrNone() throws Exception {
        String token = register("traspaso-" + UUID.randomUUID() + "@test.invalid");
        mvc.perform(auth(post("/api/portfolio/import"), token).contentType(MediaType.APPLICATION_JSON).content("""
                        {"instruments":[{"ticker":"FA","currency":"EUR","kind":"FUND"},{"ticker":"FB","currency":"USD","kind":"FUND"}],
                         "operations":[{"date":"2025-01-10","ticker":"FA","type":"buy","shares":100,"amountEur":2000}]}"""))
                .andExpect(status().isOk());
        String out = """
                {"date":"%s","ticker":"FA","type":"transfer_out","shares":%s,"amountEur":%s,"transferRef":"%s","broker":"ING"}""";
        String in = """
                {"date":"%s","ticker":"FB","type":"transfer_in","shares":83,"fxRate":1.1,"amountEur":%s,"transferRef":"%s","broker":"Otro"}""";
        // En camino: no hay otra mitad que cambiar. Parcial: salen 40 de 100.
        long outId = createOperation(token, "{\"operation\":" + out.formatted("2025-02-01", "40", "990", "T1") + "}");
        saveTransfer(token, outId, out.formatted("2025-02-01", "40", "1000", "T1"), null, 200);
        long inId = createOperation(token, "{\"operation\":" + in.formatted("2025-02-03", "1000", "T1") + "}");
        assertThat(amount(token, outId)).isEqualTo("1000.0 v1");
        // Otro traspaso con otra referencia: no se mueve nunca.
        long otherId = createOperation(token, "{\"operation\":" + out.formatted("2025-03-01", "10", "300", "T2") + "}");

        // Desde la entrada, en otra divisa; y desde la salida. Solo cambia el importe de la otra.
        saveTransfer(token, inId, in.formatted("2025-02-03", "1010", "T1"), outId + ":1", 200);
        assertThat(List.of(amount(token, outId), amount(token, inId))).containsExactly("1010.0 v2", "1010.0 v1");
        saveTransfer(token, outId, out.formatted("2025-02-02", "41", "1020", "T1"), inId + ":1", 200);
        assertThat(List.of(amount(token, outId), amount(token, inId))).containsExactly("1020.0 v3", "1020.0 v2");
        JsonNode half = operation(token, inId);
        assertThat(List.of(half.get("date").asString(), half.get("broker").asString(), half.get("shares").asDouble(), half.get("fxRate").asDouble()))
                .containsExactly("2025-02-03", "Otro", 83.0, 1.1);
        // Repetir lo ya guardado (se perdió la respuesta) no choca con la versión que dejó el propio cambio.
        saveTransfer(token, outId, out.formatted("2025-02-02", "41", "1020", "T1"), inId + ":1", 200);
        // «Deshacer»: la misma ruta con la versión siguiente de la otra.
        saveTransfer(token, outId, out.formatted("2025-02-01", "40", "1010", "T1"), inId + ":2", 200);
        assertThat(List.of(amount(token, outId), amount(token, inId))).containsExactly("1010.0 v4", "1010.0 v3");

        // La otra mitad cambió en otro dispositivo: 409 y no se guarda nada. Sin tocar el importe, no importa.
        saveTransfer(token, outId, out.formatted("2025-02-01", "40", "1030", "T1"), inId + ":2", 409);
        assertThat(List.of(amount(token, outId), amount(token, inId))).containsExactly("1010.0 v4", "1010.0 v3");
        saveTransfer(token, outId, out.formatted("2025-02-01", "39", "1010", "T1"), inId + ":2", 200);
        // Una versión anterior de la web no manda la otra mitad.
        saveTransfer(token, inId, in.formatted("2025-02-03", "1040", "T1"), null, 200);
        assertThat(amount(token, outId)).isEqualTo("1040.0 v6");
        // Con otra referencia es enlazarla a otro traspaso: ahí el importe tiene que ser el de ese.
        saveTransfer(token, inId, in.formatted("2025-03-02", "1000", "T2"), null, 400);
        saveTransfer(token, inId, in.formatted("2025-03-02", "300", "T2"), null, 200);
        assertThat(List.of(amount(token, outId), amount(token, otherId))).containsExactly("1040.0 v6", "300.0 v0");
        // Si el registro no cuadra (más participaciones de las que hay), tampoco cambia la otra.
        saveTransfer(token, otherId, out.formatted("2025-03-01", "500", "350", "T2"), null, 400);
        assertThat(amount(token, inId)).startsWith("300.0");
    }

    private void saveTransfer(String token, long id, String operation, String linked, int status) throws Exception {
        String other = linked == null ? "" : ",\"linked\":{\"id\":" + linked.replace(":", ",\"version\":") + "}";
        mvc.perform(auth(put("/api/operations/" + id), token).contentType(MediaType.APPLICATION_JSON).content("{\"operation\":" + operation + other + "}"))
                .andExpect(status().is(status));
    }

    private JsonNode operation(String token, long id) throws Exception {
        for (JsonNode o : body(mvc.perform(auth(get("/api/portfolio"), token)).andReturn().getResponse().getContentAsString()).get("operations")) {
            if (o.get("id").asLong() == id) return o;
        }
        throw new AssertionError("No está la operación " + id);
    }

    private String amount(String token, long id) throws Exception {
        JsonNode o = operation(token, id);
        return o.get("amountEur").asDouble() + " v" + o.get("version").asLong();
    }

    /** Vender antes de haber comprado: el aviso dice de qué día habla. */
    @Test
    void sellingBeforeBuyingSaysWhichDay() throws Exception {
        String token = register("antes-" + UUID.randomUUID() + "@test.invalid");
        createOperation(token, "{\"operation\":{\"date\":\"2025-11-25\",\"ticker\":\"AAPL\",\"type\":\"buy\",\"shares\":10,\"amountEur\":1000}}");
        mvc.perform(auth(post("/api/operations"), token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"operation\":{\"date\":\"2025-11-05\",\"ticker\":\"AAPL\",\"type\":\"sell\",\"shares\":3,\"amountEur\":500}}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("El 05/11/25 se venden 3 acciones pero solo hay 0."));
    }

    @Test
    void watcherKeepsUserDataInMemoryUntilTheUserChangesSomething() throws Exception {
        when(isins.isinOf(anyString())).thenReturn("ES0113900J37");
        String email = "vigilante-" + UUID.randomUUID() + "@test.invalid";
        String token = register(email);
        UUID userId = users.findByEmail(email).orElseThrow().getId();
        assertThat(workset.users()).contains(userId);

        JsonNode list = body(mvc.perform(auth(post("/api/lists"), token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Vigilar\"}")).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        long itemId = body(mvc.perform(auth(post("/api/items"), token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"listId\":" + list.get("id").asLong() + ",\"symbol\":\"san.mc\",\"buyPrices\":[4.5]}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").asLong();

        AlertWorkset.UserData first = workset.get(userId);
        assertThat(first.lists()).filteredOn(l -> l.list().name().equals("Vigilar")).singleElement()
                .satisfies(l -> assertThat(l.items()).hasSize(1));
        // Sin cambios, la siguiente vuelta usa lo que ya tiene en memoria (no vuelve a leer la base de datos).
        mvc.perform(auth(get("/api/lists"), token)).andExpect(status().isOk());
        assertThat(workset.get(userId)).isSameAs(first);

        // Un cambio por la API lo invalida y la siguiente vuelta ya ve la orden nueva.
        mvc.perform(auth(patch("/api/items/" + itemId), token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"orderPrice\":4.2,\"orderActive\":true}")).andExpect(status().isOk());
        AlertWorkset.UserData second = workset.get(userId);
        assertThat(second).isNotSameAs(first);
        assertThat(second.lists()).flatMap(AlertWorkset.ListData::items).singleElement()
                .satisfies(i -> assertThat(i.orderPrice()).isEqualTo(4.2));
    }

    @Test
    void drawingsAcceptTheTradingViewTools() throws Exception {
        String token = register("herramientas-" + UUID.randomUUID() + "@test.invalid");
        String pt = "{\"t\":\"2026-01-02\",\"p\":10.5}";
        String fork = "{\"id\":\"f\",\"type\":\"pitchfork\",\"points\":[" + pt + "," + pt + "," + pt + "]}";
        String brush = "{\"id\":\"b\",\"type\":\"brush\",\"points\":[" + String.join(",", java.util.Collections.nCopies(30, pt)) + "]}";
        String fib = "{\"id\":\"x\",\"type\":\"fib\",\"points\":[" + pt + "," + pt + "],\"levels\":[0,0.5,1],\"hideOn\":[\"1m\",\"W\"]}";
        mvc.perform(auth(put("/api/drawings/AMZN"), token).header(HttpHeaders.IF_MATCH, "\"new\"")
                        .contentType(MediaType.APPLICATION_JSON).content("[" + fork + "," + brush + "," + fib + "]"))
                .andExpect(status().isOk());
        mvc.perform(auth(get("/api/drawings/AMZN"), token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$[1].points.length()").value(30))
                .andExpect(jsonPath("$[2].levels[1]").value(0.5))
                .andExpect(jsonPath("$[2].hideOn[1]").value("W"));
        // Los patrones y formas nuevos (Cypher, tres impulsos, arco, emoji…), cada uno con sus puntos.
        String more = String.join(",",
                "{\"id\":\"c\",\"type\":\"cypher\",\"points\":[" + String.join(",", java.util.Collections.nCopies(5, pt)) + "]}",
                "{\"id\":\"d\",\"type\":\"threedrives\",\"points\":[" + String.join(",", java.util.Collections.nCopies(7, pt)) + "]}",
                "{\"id\":\"a\",\"type\":\"arc\",\"points\":[" + pt + "," + pt + "," + pt + "]}",
                "{\"id\":\"e\",\"type\":\"emoji\",\"points\":[" + pt + "],\"text\":\"🚀\"}",
                "{\"id\":\"q\",\"type\":\"gannsquare\",\"points\":[" + pt + "," + pt + "]}",
                "{\"id\":\"t\",\"type\":\"anchoredtext\",\"points\":[" + pt + "],\"text\":\"Fijo\",\"levels\":[0.2,0.3]}",
                "{\"id\":\"m\",\"type\":\"comment\",\"points\":[" + pt + "],\"text\":\"Ojo\"}",
                "{\"id\":\"s\",\"type\":\"signpost\",\"points\":[" + pt + "],\"text\":\"Entrada\"}",
                "{\"id\":\"n\",\"type\":\"pricenote\",\"points\":[" + pt + "," + pt + "]}");
        mvc.perform(auth(put("/api/drawings/NVDA"), token).header(HttpHeaders.IF_MATCH, "\"new\"")
                        .contentType(MediaType.APPLICATION_JSON).content("[" + more + "]"))
                .andExpect(status().isOk());
        // Una horquilla necesita tres puntos.
        String bad = "{\"id\":\"g\",\"type\":\"pitchfork\",\"points\":[" + pt + "," + pt + "]}";
        mvc.perform(auth(put("/api/drawings/MSFT"), token).header(HttpHeaders.IF_MATCH, "\"new\"")
                        .contentType(MediaType.APPLICATION_JSON).content("[" + bad + "]"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void drawingsRefuseToOverwriteWhatAnotherDeviceSaved() throws Exception {
        String token = register("dibujos-" + UUID.randomUUID() + "@test.invalid");
        String a = "{\"id\":\"a\",\"type\":\"hline\",\"points\":[{\"t\":\"2026-01-02\",\"p\":10.5}]}";
        String b = "{\"id\":\"b\",\"type\":\"hline\",\"points\":[{\"t\":\"2026-01-02\",\"p\":12.5}]}";

        // Valor sin dibujos: lista vacía y una versión que ninguna fila guardada tendrá.
        String empty = mvc.perform(auth(get("/api/drawings/SAN.MC"), token)).andExpect(status().isOk())
                .andExpect(jsonPath("$").isEmpty()).andReturn().getResponse().getHeader(HttpHeaders.ETAG);
        assertThat(empty).isEqualTo("\"new\"");

        String v1 = mvc.perform(auth(put("/api/drawings/SAN.MC"), token).header(HttpHeaders.IF_MATCH, empty)
                        .contentType(MediaType.APPLICATION_JSON).content("[" + a + "]"))
                .andExpect(status().isOk()).andReturn().getResponse().getHeader(HttpHeaders.ETAG);
        // Quien aún cree que no hay nada (la carga falló o va tarde) no puede sustituir la lista por [b].
        mvc.perform(auth(put("/api/drawings/SAN.MC"), token).header(HttpHeaders.IF_MATCH, empty)
                        .contentType(MediaType.APPLICATION_JSON).content("[" + b + "]"))
                .andExpect(status().isConflict());
        mvc.perform(auth(get("/api/drawings/SAN.MC"), token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].id").value("a"))
                .andExpect(header().string(HttpHeaders.ETAG, v1));

        // Con la versión al día se guarda y la versión cambia; la anterior ya no vale.
        String v2 = mvc.perform(auth(put("/api/drawings/SAN.MC"), token).header(HttpHeaders.IF_MATCH, v1)
                        .contentType(MediaType.APPLICATION_JSON).content("[" + a + "," + b + "]"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2))
                .andReturn().getResponse().getHeader(HttpHeaders.ETAG);
        assertThat(v2).isNotEqualTo(v1);
        mvc.perform(auth(put("/api/drawings/SAN.MC"), token).header(HttpHeaders.IF_MATCH, v1)
                        .contentType(MediaType.APPLICATION_JSON).content("[" + a + "]"))
                .andExpect(status().isConflict());
        mvc.perform(auth(get("/api/drawings/SAN.MC"), token)).andExpect(jsonPath("$.length()").value(2));
    }

    @Test
    void androidAppVersionAndNativePush() throws Exception {
        String email = "android-" + UUID.randomUUID() + "@test.invalid";
        String token = register(email);
        UUID id = users.findByEmail(email).orElseThrow().getId();
        mvc.perform(put("/api/users/me/android-app").contentType(MediaType.APPLICATION_JSON).content("{\"version\":3}"))
                .andExpect(status().isUnauthorized());
        mvc.perform(auth(put("/api/users/me/android-app"), token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"version\":0}")).andExpect(status().isBadRequest());
        mvc.perform(auth(put("/api/users/me/android-app"), token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"version\":3}")).andExpect(status().isNoContent());
        assertThat(users.findById(id).orElseThrow().getAndroidAppVersion()).isEqualTo(3);
        assertThat(users.findById(id).orElseThrow().getAndroidAppSeenAt()).isNotNull();

        // Sin cuenta de servicio de Firebase no se registran móviles con la app, y la web sabe que no hay FCM.
        String device = "{\"token\":\"dXk3:APA91bFakeTokenForTests_0123456789\"}";
        mvc.perform(auth(get("/api/push/key"), token)).andExpect(jsonPath("$.nativeEnabled").value(false));
        mvc.perform(auth(post("/api/push/native-devices"), token).contentType(MediaType.APPLICATION_JSON).content(device))
                .andExpect(status().isServiceUnavailable());
        mvc.perform(post("/api/push/native-devices").contentType(MediaType.APPLICATION_JSON).content(device))
                .andExpect(status().isUnauthorized());
        // La app contesta a las consultas sin sesión: una consulta que no existe no hace nada.
        mvc.perform(post("/api/push/native-state").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"probe\":\"" + UUID.randomUUID() + "\",\"enabled\":true}"))
                .andExpect(status().isNoContent());
        mvc.perform(auth(get("/api/push/native-devices/probes/" + UUID.randomUUID()), token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.enabled").doesNotExist());
    }

    private static final String PASSWORD = "una-contraseña-de-prueba-larga";

    private String register(String email) throws Exception {
        String res = mvc.perform(post("/api/auth/password/register").header(HttpHeaders.ORIGIN, ORIGIN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"" + email + "\",\"password\":\"" + PASSWORD + "\"}"))
                .andExpect(status().isCreated()).andExpect(cookie().exists(refreshCookie()))
                .andReturn().getResponse().getContentAsString();
        return body(res).get("accessToken").asString();
    }

    private static String refreshCookie() {
        return "__Secure-cartera_refresh";
    }

    private static MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder req, String token) {
        return req.header(HttpHeaders.AUTHORIZATION, "Bearer " + token).header(HttpHeaders.ORIGIN, ORIGIN);
    }

    private JsonNode body(String s) {
        return json.readTree(s);
    }
}

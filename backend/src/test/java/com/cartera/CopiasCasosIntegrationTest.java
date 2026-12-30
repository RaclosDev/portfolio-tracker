package com.cartera;

import com.cartera.dto.Settings;
import com.cartera.model.Snapshot;
import com.cartera.repository.SnapshotRepository;
import com.cartera.service.backup.BackupService;
import com.cartera.service.market.composition.IsinLookup;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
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
import tools.jackson.databind.node.ObjectNode;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

/** Copias: la lista cerrada de casos del servidor (ida y vuelta de cada columna, archivos rotos, todo o nada, a la vez…). */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=",
        "app.rate-limiting.enabled=false",
        "app.alerts.scheduler-enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class CopiasCasosIntegrationTest {

    private static final String ORIGIN = "http://localhost:5173";
    private static final String PASSWORD = "una-contraseña-de-prueba-larga";
    private static final String LINE = "[{\"id\":\"a\",\"type\":\"hline\",\"points\":[{\"t\":\"2026-01-02\",\"p\":10.5}]}]";

    /** Lo que va en la copia: por tabla, las columnas que a propósito no vuelven iguales. */
    private static final Map<String, Set<String>> COPIED = Map.of(
            "watch_lists", Set.of("id", "user_id", "created_at"),
            "watch_items", Set.of("id", "list_id", "created_at", "updated_at"),
            "instruments", Set.of("id", "user_id", "created_at", "updated_at"),
            // client_id solo evita altas repetidas al reintentar; version, pisar cambios de otra pestaña.
            "operations", Set.of("id", "user_id", "created_at", "updated_at", "client_id", "version"),
            "user_settings", Set.of("user_id", "updated_at"),
            "chart_drawings", Set.of("user_id", "version"));
    /** Lo que no va, y por qué: sesiones y llaves, dispositivos, las propias copias y lo que rehace el vigilante. */
    private static final Set<String> NOT_COPIED = Set.of("refresh_tokens", "passkeys", "passkey_challenges",
            "password_reset_tokens", "widget_tokens", "push_subscriptions", "snapshots", "alert_state", "alert_history",
            "touched_orders", "visited_symbols");

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    @MockitoBean private IsinLookup isins;

    @Autowired private MockMvc mvc;
    @Autowired private JsonMapper json;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private BackupService backup;
    @Autowired private SnapshotRepository snapshots;

    private record Account(String token, UUID id, String email) {
    }

    // --- Ida y vuelta -------------------------------------------------------------------------------------------

    @Test
    void cadaTablaDelUsuarioEstaEnLaCopiaODescartadaAProposito() {
        List<String> tables = jdbc.queryForList("SELECT table_name FROM information_schema.columns "
                + "WHERE table_schema = 'cartera' AND column_name IN ('user_id', 'list_id', 'item_id')", String.class);
        Set<String> known = new TreeSet<>(COPIED.keySet());
        known.addAll(NOT_COPIED);
        assertThat(new TreeSet<>(tables)).as("tabla nueva del usuario: decide si va en la copia").isEqualTo(known);
    }

    /** Cada columna lleva algo distinto de lo de serie y vuelve igual en otra cuenta: una nueva sin copiar falla aquí. */
    @Test
    void cadaColumnaDeCadaTablaVuelveIgualEnOtraCuenta() throws Exception {
        Account a = full();
        Account b = account();
        ok(b, post("/api/backup"), copy(a).toString());
        for (Map.Entry<String, Set<String>> t : COPIED.entrySet()) {
            List<Map<String, Object>> before = rows(t.getKey(), a);
            List<Map<String, Object>> after = rows(t.getKey(), b);
            assertThat(before).as(t.getKey()).isNotEmpty();
            for (Map<String, Object> column : jdbc.queryForList("SELECT column_name, column_default FROM information_schema.columns "
                    + "WHERE table_schema = 'cartera' AND table_name = ?", t.getKey())) {
                String name = (String) column.get("column_name");
                if (t.getValue().contains(name)) continue;
                String serie = String.valueOf(column.get("column_default")).replaceAll("::.*", "").replace("'", "");
                assertThat(before).as(t.getKey() + "." + name + ": la prueba tiene que rellenarla")
                        .anyMatch(r -> r.get(name) != null && !String.valueOf(r.get(name)).equals(serie));
                assertThat(after.stream().map(r -> String.valueOf(r.get(name))).toList()).as(t.getKey() + "." + name)
                        .isEqualTo(before.stream().map(r -> String.valueOf(r.get(name))).toList());
            }
        }
        assertThat(comparable(copy(b))).isEqualTo(comparable(copy(a)));
    }

    /** Cada ajuste, hasta el último nivel, con un valor que no es el de serie. */
    @Test
    void cadaAjusteVuelveIgual() throws Exception {
        Account a = full();
        ObjectNode saved = (ObjectNode) read(a, "/api/settings");
        differs("", json.valueToTree(Settings.DEFAULTS), saved);
        Account b = account();
        ok(b, post("/api/backup"), copy(a).toString());
        assertThat(read(b, "/api/settings")).isEqualTo(saved);
    }

    private static void differs(String path, JsonNode serie, JsonNode saved) {
        if (serie.isObject()) {
            serie.properties().forEach(e -> differs(path + "." + e.getKey(), e.getValue(), saved.path(e.getKey())));
        } else {
            assertThat(saved).as("ajuste" + path + ": la prueba tiene que cambiarlo").isNotEqualTo(serie);
        }
    }

    @Test
    void decimalesFechasYTextosVuelvenExactos() throws Exception {
        Account a = account();
        String notes = "Ñandú «€» 日本 😀\\n=1+1\\t\\\"x\\\"";
        ok(a, post("/api/backup"), "{\"version\":2,\"lists\":[{\"name\":\"L\",\"items\":[{\"symbol\":\"KO\",\"notes\":\"" + notes + "\","
                + "\"buyPrices\":[0.1,0.30000000000000004,1e-9],\"orderUntil\":\"2024-02-29\"}]}],\"portfolio\":{\"instruments\":[],\"operations\":["
                + op("2024-02-29", "KO", "buy", 0.123456789012345, 1234567.891234567) + "," + op("2026-03-29", "KO", "buy", 1e-8, 0.01) + "]}}");
        Account b = account();
        ok(b, post("/api/backup"), copy(a).toString());
        ok(b, post("/api/backup"), copy(b).toString());
        JsonNode back = copy(b);
        JsonNode item = back.at("/lists/0/items/0");
        assertThat(item.get("notes")).isEqualTo(json.readTree("\"" + notes + "\""));
        assertThat(item.get("buyPrices").toString()).isEqualTo("[0.1,0.30000000000000004,1.0E-9]");
        assertThat(item.get("orderUntil").asString()).isEqualTo("2024-02-29");
        assertThat(back.at("/portfolio/operations/0/shares").asDouble()).isEqualTo(0.123456789012345);
        assertThat(back.at("/portfolio/operations/0/amountEur").asDouble()).isEqualTo(1234567.891234567);
        assertThat(back.at("/portfolio/operations/0/date").asString()).isEqualTo("2024-02-29");
        assertThat(back.at("/portfolio/operations/1/date").asString()).isEqualTo("2026-03-29");
        assertThat(back.at("/portfolio/operations/1/shares").asDouble()).isEqualTo(1e-8);
    }

    // --- Lo que se nombra por número ------------------------------------------------------------------------------

    /** El saldo ya contaba la compra de ese día: al restaurar cambiaba de número y se volvía a restar. */
    @Test
    void elEfectivoSigueContandoLasMismasOperacionesTrasRestaurar() throws Exception {
        Account a = account();
        long counted = create(a, op("2026-05-10", "KO", "buy", 1, 100));
        long recovered = create(a, op("2026-05-10", "KO", "buy", 2, 200));
        ok(a, patch("/api/prefs"), cash(counted, recovered));
        create(a, op("2026-05-10", "KO", "buy", 3, 300));
        JsonNode copy = copy(a);

        ok(a, post("/api/backup"), copy.toString());
        assertThat(countedShares(a)).containsExactly(1.0, 2.0);
        // Otra vez, desde la copia del servidor y en otra cuenta.
        ok(a, post("/api/snapshots/" + backup.snapshot(a.id, "prueba", false) + "/restore"), "");
        assertThat(countedShares(a)).containsExactly(1.0, 2.0);
        Account b = account();
        ok(b, post("/api/backup"), copy.toString());
        assertThat(countedShares(b)).containsExactly(1.0, 2.0);
        // Lo que se apunte después sí lo mueve.
        create(a, op("2026-05-11", "KO", "buy", 4, 400));
        assertThat(countedShares(a)).containsExactly(1.0, 2.0);
    }

    /** Las copias de antes no llevan los números: se sacan de la cuenta, que aún tiene las mismas operaciones y listas. */
    @Test
    void unaCopiaSinNumerosTambienConservaElEfectivoYElOrdenDeLasListas() throws Exception {
        for (int version = 1; version <= 2; version++) {
            Account a = account();
            long counted = create(a, op("2026-05-10", "KO", "buy", 1, 100));
            ok(a, patch("/api/prefs"), cash(counted));
            create(a, op("2026-05-10", "KO", "buy", 3, 300));
            long list = read(a, "/api/lists").get(0).get("id").asLong();
            ok(a, patch("/api/prefs"), "{\"watchlist.orden." + list + "\":{\"id\":\"name\"}}");
            ObjectNode old = copy(a);
            old.put("version", version);
            old.get("lists").forEach(l -> ((ObjectNode) l).remove("id"));
            old.at("/portfolio/operations").forEach(o -> ((ObjectNode) o).remove("id"));
            if (version == 1) old.remove(List.of("prefs", "drawings"));
            ok(a, post("/api/backup"), old.toString());
            assertThat(countedShares(a)).as("versión " + version).containsExactly(1.0);
            long now = read(a, "/api/lists").get(0).get("id").asLong();
            assertThat(now).isNotEqualTo(list);
            assertThat(read(a, "/api/prefs").at("/watchlist.orden." + now + "/id").asString()).isEqualTo("name");
        }
    }

    @Test
    void elOrdenYLosFiltrosDeCadaListaVuelvenALaSuya() throws Exception {
        Account a = account();
        ok(a, post("/api/lists"), "{\"name\":\"Otra\"}");
        JsonNode lists = read(a, "/api/lists");
        long first = lists.get(0).get("id").asLong();
        long second = lists.get(1).get("id").asLong();
        ok(a, patch("/api/prefs"), "{\"watchlist.orden." + first + "\":{\"id\":\"uno\"},\"watchlist.filtros." + second
                + "\":{\"q\":\"dos\"},\"watchlist.orden.999999999\":{\"id\":\"borrada\"},\"watchlist.filtros.0\":{\"q\":\"cero\"}}");
        ok(a, post("/api/backup"), copy(a).toString());
        lists = read(a, "/api/lists");
        JsonNode prefs = read(a, "/api/prefs");
        assertThat(prefs.at("/watchlist.orden." + lists.get(0).get("id") + "/id").asString()).isEqualTo("uno");
        assertThat(prefs.at("/watchlist.filtros." + lists.get(1).get("id") + "/q").asString()).isEqualTo("dos");
        assertThat(prefs.at("/watchlist.filtros.0/q").asString()).isEqualTo("cero");
        assertThat(prefs.size()).as("las de listas que ya no existen, fuera").isEqualTo(3);
    }

    // --- Archivos que no valen: 400 y nada cambia -------------------------------------------------------------------

    @ParameterizedTest
    @ValueSource(strings = {
            "", " ", "null", "[]", "3", "\"x\"", "{}", "{\"version\":2", "{\"version\":2,\"lists\":[{\"name\":\"x\",\"items\":[{\"symbol\":\"A\"",
            "{\"lists\":[]}", "{\"version\":0,\"lists\":[]}", "{\"version\":-1,\"lists\":[]}", "{\"version\":3,\"lists\":[]}", "{\"version\":2}",
            "{\"version\":2,\"lists\":null}", "{\"version\":2,\"lists\":{}}", "{\"version\":2,\"lists\":[null]}", "{\"version\":2,\"lists\":[{\"items\":[]}]}",
            "{\"version\":2,\"lists\":[{\"name\":\"x\",\"items\":{}}]}", "{\"version\":2,\"lists\":[{\"name\":\"x\",\"items\":[{}]}]}",
            "{\"version\":2,\"lists\":[{\"name\":\"x\",\"items\":[{\"symbol\":\"A\",\"buyPrices\":[-1]}]}]}",
            "{\"version\":2,\"lists\":[{\"name\":\"x\",\"items\":[{\"symbol\":\"A\",\"buyPrices\":[1,2,3,4]}]}]}",
            "{\"version\":2,\"lists\":[{\"name\":\"x\",\"items\":[{\"symbol\":\"A\",\"orderUntil\":\"2026-02-30\"}]}]}",
            "{\"version\":2,\"lists\":[],\"portfolio\":\"x\"}", "{\"version\":2,\"lists\":[],\"portfolio\":[]}",
            "{\"version\":2,\"lists\":[],\"settings\":[]}", "{\"version\":2,\"lists\":[],\"prefs\":\"x\"}", "{\"version\":2,\"lists\":[],\"drawings\":[]}",
            "{\"version\":2,\"lists\":[],\"prefs\":{\"con espacio\":1}}", "{\"version\":2,\"lists\":[],\"settings\":{\"theme\":\"rosa\"}}",
            "{\"version\":2,\"lists\":[],\"portfolio\":{\"operations\":[{\"date\":\"2026-13-01\",\"ticker\":\"A\",\"type\":\"buy\",\"shares\":1,\"amountEur\":1}]}}",
            "{\"version\":2,\"lists\":[],\"portfolio\":{\"operations\":[{\"date\":\"2026-01-01\",\"ticker\":\"A\",\"type\":\"regalo\",\"amountEur\":1}]}}",
            "{\"version\":2,\"lists\":[],\"portfolio\":{\"operations\":[{\"date\":\"2026-01-01\",\"ticker\":\"A\",\"type\":\"sell\",\"shares\":1,\"amountEur\":1}]}}",
            "{\"version\":2,\"lists\":[],\"portfolio\":{\"operations\":[{\"date\":\"2026-01-01\",\"ticker\":\"A\",\"type\":\"transfer_in\",\"shares\":1,\"amountEur\":1,\"transferRef\":\"T\"}]}}",
            "{\"version\":2,\"lists\":[],\"portfolio\":{\"operations\":[{\"date\":\"2026-01-01\",\"ticker\":\"A\",\"type\":\"buy\",\"shares\":-1,\"amountEur\":1}]}}",
            "{\"version\":2,\"lists\":[],\"portfolio\":{\"instruments\":[{\"ticker\":\"A\",\"currency\":\"euros\"}]}}"})
    void unArchivoQueNoValeSeRechazaSinTocarNada(String body) throws Exception {
        Account a = full();
        JsonNode before = comparable(copy(a));
        int copies = read(a, "/api/snapshots").size();
        MockHttpServletResponse res = send(a, post("/api/backup"), body);
        assertThat(res.getStatus()).as(res.getContentAsString()).isEqualTo(400);
        JsonNode answer = json.readTree(res.getContentAsString(StandardCharsets.UTF_8));
        assertThat(answer.toString()).contains("\"error\"")
                .doesNotContainPattern("\\b(version|lists|items|portfolio|operations|instruments|prefs|settings|drawings|buyPrices|orderUntil|amountEur|theme)\\b");
        assertThat(comparable(copy(a))).isEqualTo(before);
        assertThat(read(a, "/api/snapshots").size()).as("ni una copia de más").isEqualTo(copies);
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', quoteCharacter = '`', value = {
            "{\"app\":\"Otra\"} | El fichero no es una copia de Portfolio Tracker.",
            "{\"version\":3,\"lists\":[]} | La copia es de una versión más nueva de Portfolio Tracker.",
            "{\"version\":2} | La copia está dañada: faltan las listas.",
            "{\"version\":2,\"lists\":[],\"portfolio\":[]} | La copia está dañada: hay un error en la cartera.",
            "{\"version\":2,\"lists\":[],\"settings\":{\"theme\":\"rosa\"}} | La copia no vale por los ajustes (tema): tiene un valor que no es válido",
            "{\"version\":2,\"lists\":[{\"name\":\"Mía\",\"items\":[{\"symbol\":\"SAN.MC\",\"buyPrices\":[4,-1]}]}]} | La copia no vale por SAN.MC de la lista «Mía» (precios de compra): debe ser mayor que 0",
            "{\"version\":2,\"lists\":[],\"portfolio\":{\"operations\":[{\"date\":\"2026-01-01\",\"ticker\":\"SAN\",\"type\":\"regalo\",\"amountEur\":1}]}} | La copia no vale por la operación 1 (SAN) (tipo): tipo de dato no válido"})
    void elMotivoSeDiceSinNombresTecnicos(String body, String message) throws Exception {
        MockHttpServletResponse res = send(account(), post("/api/backup"), body);
        assertThat(res.getStatus()).isEqualTo(400);
        assertThat(json.readTree(res.getContentAsString(StandardCharsets.UTF_8)).get("error").asString()).isEqualTo(message);
    }

    /** Cada campo de una copia llena con cada cosa que no puede llevar: o se restaura o el motivo se entiende. */
    @Test
    void cadaCampoConUnValorMaloSeDiceSinNombresTecnicos() throws Exception {
        String copy = copy(full()).toString();
        List<String> paths = new ArrayList<>();
        Set<String> names = new TreeSet<>();
        for (String block : List.of("/settings", "/lists/0/items/0", "/portfolio/instruments/2", "/portfolio/operations/0")) fields(json.readTree(copy).at(block), block, paths, names);
        assertThat(paths).hasSizeGreaterThan(80).contains("/settings/colors", "/settings/priceAlerts/1/line/t1", "/lists/0/items/0/mutedUntil", "/portfolio/operations/0/amountEur");
        // Los que se llaman igual en la app.
        names.removeAll(List.of("ticker", "base", "sector"));
        Pattern technical = Pattern.compile("\\b(" + String.join("|", names) + ")\\b|always|EQUITY|[|{\\[]|petición", Pattern.UNICODE_CHARACTER_CLASS);
        Account a = account();
        int refused = 0;
        Set<String> escaped = new TreeSet<>();
        for (String path : paths) {
            for (String bad : List.of("null", "{\"zz\":1}", "[\"zz\"]", "\"zz\"", "\"2026-02-31\"", "\"2026-02-31T10:00Z\"", "-1", "1.5", "true", "\"" + "z".repeat(3000) + "\"")) {
                ObjectNode broken = (ObjectNode) json.readTree(copy);
                int cut = path.lastIndexOf('/');
                ((ObjectNode) broken.at(path.substring(0, cut))).set(path.substring(cut + 1), json.readTree(bad));
                MockHttpServletResponse res = send(a, post("/api/backup"), broken.toString());
                String what = path + " = " + bad.substring(0, Math.min(20, bad.length()));
                if (res.getStatus() == 200) continue;
                assertThat(res.getStatus()).as(what).isEqualTo(400);
                refused++;
                JsonNode answer = json.readTree(res.getContentAsString(StandardCharsets.UTF_8));
                List<String> said = new ArrayList<>();
                if (answer.has("issues")) answer.get("issues").forEach(i -> said.add(i.asString()));
                else said.add(answer.get("error").asString());
                for (String s : said) if (!s.startsWith("La copia ") || technical.matcher(s).find()) escaped.add(what + " → " + s);
            }
        }
        assertThat(escaped).isEmpty();
        assertThat(refused).isGreaterThan(300);
    }

    /** Los campos de cada objeto, también los de dentro. */
    private static void fields(JsonNode node, String path, List<String> paths, Set<String> names) {
        if (node.isArray()) for (int i = 0; i < node.size(); i++) fields(node.get(i), path + "/" + i, paths, names);
        if (!node.isObject()) return;
        for (Map.Entry<String, JsonNode> e : node.properties()) {
            names.add(e.getKey());
            // De los colores y los nombres basta uno: todos se leen igual.
            if (path.matches(".*/(colors|statusNames|tagNames)") && paths.getLast().startsWith(path + "/")) continue;
            paths.add(path + "/" + e.getKey());
            fields(e.getValue(), path + "/" + e.getKey(), paths, names);
        }
    }

    @Test
    void unSimboloRepetidoEnUnaListaNoDejaNadaAMedias() throws Exception {
        Account a = full();
        JsonNode before = comparable(copy(a));
        assertThat(send(a, post("/api/backup"), "{\"version\":2,\"lists\":[{\"name\":\"x\",\"items\":[{\"symbol\":\"A\"},{\"symbol\":\"a\"}]}]}").getStatus())
                .isEqualTo(409);
        assertThat(comparable(copy(a))).isEqualTo(before);
    }

    @Test
    void otraCodificacionYDemasiadoGrande() throws Exception {
        Account a = account();
        byte[] latin = "{\"version\":2,\"lists\":[{\"name\":\"España\",\"items\":[]}]}".getBytes(StandardCharsets.ISO_8859_1);
        assertThat(mvc.perform(auth(a, post("/api/backup")).contentType(MediaType.APPLICATION_JSON).content(latin)).andReturn().getResponse().getStatus()).isEqualTo(400);
        assertThat(send(a, post("/api/backup"), " ".repeat(12 * 1024 * 1024 + 1)).getStatus()).isEqualTo(413);
        assertThat(read(a, "/api/lists").get(0).get("name").asString()).isEqualTo("Vigilar nuevas");
    }

    @Test
    void dosOperacionesIgualesSonDosYLosConteosSonLosRestaurados() throws Exception {
        Account a = account();
        String same = op("2026-01-05", "KO", "buy", 1, 10);
        JsonNode res = json.readTree(ok(a, post("/api/backup"), "{\"version\":2,\"lists\":[{\"name\":\"x\",\"items\":[{\"symbol\":\"A\"},{\"symbol\":\"B\"}]},"
                + "{\"name\":\"y\",\"items\":[{\"symbol\":\"A\"}]}],\"portfolio\":{\"instruments\":[],\"operations\":[" + same + "," + same + "]}}"));
        assertThat(res.get("lists").asInt()).isEqualTo(2);
        assertThat(res.get("items").asInt()).isEqualTo(3);
        assertThat(res.get("operations").asInt()).isEqualTo(2);
        assertThat(res.get("savedTo").isNull()).as("cuenta vacía: no hay nada que guardar antes").isTrue();
        backup.snapshot(a.id, "prueba", false);
        JsonNode info = read(a, "/api/snapshots").get(0);
        assertThat(info.get("items").asInt()).isEqualTo(3);
        assertThat(info.get("operations").asInt()).isEqualTo(2);
        assertThat(rows("operations", a)).hasSize(2);
        assertThat(rows("watch_items", a)).hasSize(3);
    }

    // --- Copia previa, a la vez, otra cuenta ------------------------------------------------------------------------

    @Test
    void restaurarSeDeshaceConLaCopiaPrevia() throws Exception {
        Account a = full();
        JsonNode before = comparable(copy(a));
        JsonNode res = json.readTree(ok(a, post("/api/backup"), "{\"version\":2,\"settings\":{\"theme\":\"light\"},\"lists\":[],\"portfolio\":{\"instruments\":[],\"operations\":[]},\"prefs\":{},\"drawings\":{}}"));
        assertThat(res.get("savedTo").asString()).startsWith("la copia del ");
        assertThat(copy(a).at("/portfolio/operations").size()).isZero();
        JsonNode previous = read(a, "/api/snapshots").get(0);
        assertThat(previous.get("reason").asString()).isEqualTo("antes de importar");
        ok(a, post("/api/snapshots/" + previous.get("id") + "/restore"), "");
        assertThat(comparable(copy(a))).isEqualTo(before);
    }

    /** Sin valores ni operaciones también hay algo que perder: los ajustes, los avisos de precio, los dibujos… */
    @Test
    void conSoloAjustesODibujosTambienSeGuardaLaCopiaPrevia() throws Exception {
        for (String[] own : new String[][]{{"/api/settings", "{\"theme\":\"dark\"}"}, {"/api/prefs", "{\"x\":1}"}}) {
            Account a = account();
            ok(a, patch(own[0]), own[1]);
            JsonNode before = comparable(copy(a));
            assertThat(json.readTree(ok(a, post("/api/backup"), only("UNO"))).get("savedTo").isNull()).as(own[0]).isFalse();
            ok(a, post("/api/snapshots/" + read(a, "/api/snapshots").get(0).get("id") + "/restore"), "");
            assertThat(copy(a).get("settings")).isEqualTo(before.get("settings"));
        }
        Account b = account();
        jdbc.update("INSERT INTO cartera.chart_drawings (user_id, symbol, drawings) VALUES (?, 'KO', ?::jsonb)", b.id, LINE);
        assertThat(json.readTree(ok(b, post("/api/backup"), only("UNO"))).get("savedTo").isNull()).isFalse();
    }

    @Test
    void dosRestauracionesALaVezDejanUnaEntera() throws Exception {
        Account a = full();
        List<Integer> status = together(() -> send(a, post("/api/backup"), only("UNO")).getStatus(), () -> send(a, post("/api/backup"), only("DOS")).getStatus());
        assertThat(status).containsExactly(200, 200);
        JsonNode copy = copy(a);
        String name = copy.at("/lists/0/name").asString();
        assertThat(copy.get("lists").size()).isEqualTo(1);
        assertThat(name).isIn("UNO", "DOS");
        assertThat(copy.at("/portfolio/operations").size()).isEqualTo(1);
        assertThat(copy.at("/portfolio/operations/0/ticker").asString()).isEqualTo(name);
        assertThat(copy.at("/portfolio/instruments").size()).isEqualTo(1);
        assertThat(copy.get("prefs").propertyNames()).containsExactly(name);
    }

    @Test
    void guardarMientrasSeRestauraNiSeMezclaNiSePierdeSinAviso() throws Exception {
        for (int i = 0; i < 5; i++) {
            Account a = full();
            List<Integer> status = together(() -> send(a, post("/api/backup"), only("UNO")).getStatus(),
                    () -> send(a, post("/api/operations"), "{\"operation\":" + op("2026-06-01", "NUEVA", "buy", 7, 70) + "}").getStatus());
            assertThat(status).containsExactly(200, 201);
            JsonNode copy = copy(a);
            // O entró después (sigue) o entró antes (está en la copia previa); nunca en ningún sitio.
            boolean now = copy.at("/portfolio/operations").toString().contains("NUEVA");
            JsonNode previous = read(a, "/api/snapshots/" + read(a, "/api/snapshots").get(0).get("id"));
            assertThat(now || previous.at("/portfolio/operations").toString().contains("NUEVA")).isTrue();
            assertThat(copy.at("/portfolio/operations").size()).isEqualTo(now ? 2 : 1);
        }
    }

    @Test
    void lasCopiasSonDeCadaCuentaYNoLlevanSecretos() throws Exception {
        Account a = full();
        Account b = full();
        JsonNode other = comparable(copy(b));
        Long id = backup.snapshot(a.id, "prueba", false);
        for (MockHttpServletRequestBuilder req : List.of(get("/api/snapshots/" + id), post("/api/snapshots/" + id + "/restore"))) {
            assertThat(send(b, req, "").getStatus()).isEqualTo(404);
        }
        assertThat(read(b, "/api/snapshots").toString()).doesNotContain("\"id\":" + id + ",");
        assertThat(mvc.perform(get("/api/snapshots/" + id)).andReturn().getResponse().getStatus()).isEqualTo(401);
        ok(a, post("/api/backup"), only("UNO"));
        assertThat(comparable(copy(b))).as("restaurar en una cuenta no toca otra").isEqualTo(other);

        JsonNode copy = copy(b);
        assertThat(copy.propertyNames()).containsExactlyInAnyOrder("version", "exportedAt", "settings", "lists", "portfolio", "prefs", "drawings");
        String hash = jdbc.queryForObject("SELECT password_hash FROM cartera.users WHERE id = ?", String.class, b.id);
        assertThat(copy.toString()).doesNotContain(b.email, b.id.toString(), a.id.toString(), hash, "userId", "token", "password", "clientId");
    }

    @Test
    void seGuardanCuarentaYLaMasAntiguaTodaviaSePuedeRestaurar() throws Exception {
        Account a = full();
        String first = copy(a).toString();
        snapshots.saveAndFlush(new Snapshot(a.id, "la primera", first));
        for (int i = 0; i < 39; i++) snapshots.saveAndFlush(new Snapshot(a.id, "n" + i, only("N" + i)));
        JsonNode list = read(a, "/api/snapshots");
        assertThat(list.size()).isEqualTo(40);
        assertThat(list.get(39).get("reason").asString()).isEqualTo("la primera");
        ok(a, delete("/api/items/" + jdbc.queryForObject("SELECT min(i.id) FROM cartera.watch_items i JOIN cartera.watch_lists l ON l.id = i.list_id WHERE l.user_id = ?", Long.class, a.id)), "");
        // La copia previa la expulsa en la misma transacción: aun así, lo restaurado es lo suyo.
        ok(a, post("/api/snapshots/" + list.get(39).get("id") + "/restore"), "");
        assertThat(comparable(copy(a))).isEqualTo(comparable((ObjectNode) json.readTree(first)));
        assertThat(read(a, "/api/snapshots").size()).isEqualTo(40);
        assertThat(read(a, "/api/snapshots").get(0).get("reason").asString()).isEqualTo("antes de importar");
    }

    // --- Ayudas -----------------------------------------------------------------------------------------------------

    /** Una cuenta con algo distinto de lo de serie en cada columna que va en la copia. */
    private Account full() throws Exception {
        Account a = account();
        jdbc.update("UPDATE cartera.watch_lists SET name = 'Bancos', position = 1 WHERE user_id = ?", a.id);
        Long list = jdbc.queryForObject("SELECT id FROM cartera.watch_lists WHERE user_id = ?", Long.class, a.id);
        jdbc.update("INSERT INTO cartera.watch_items (list_id, symbol, ticker, isin, name, buy_prices, broker_target, broker_name, invest_amount, shares_override, order_active, order_price, "
                + "order_until, sell_prices, sell_order_active, sell_order_price, sell_order_until, notes, muted_until, position) VALUES (?, 'SAN.MC', 'SAN', 'ES0113900J37', 'Santander', '{4.1,3.9}', 6.5, "
                + "'ING', 1500, 12, true, 4.05, '2027-01-15', '{7,8.25}', true, 7.5, '2027-02-20', 'nota', '2027-03-01', 1), "
                + "(?, 'KO', 'KO', 'US1912161007', 'Coca-Cola', '{60}', 70, 'IBKR', 2000, 5, true, 60, '2027-01-16', '{80}', true, 81, '2027-02-21', 'otra', null, 2)", list, list);
        jdbc.update("UPDATE cartera.watch_items SET muted_forever = true WHERE list_id = ? AND symbol = 'KO'", list);
        jdbc.update("INSERT INTO cartera.instruments (user_id, ticker, symbol, name, sector, currency, isin, notes, kind) VALUES "
                + "(?, 'KO', 'KO', 'Coca-Cola', 'Consumo', 'USD', 'US1912161007', 'nota', 'EQUITY'), (?, 'FA', null, 'Fondo A', null, 'EUR', null, null, 'FUND'), (?, 'FB', null, 'Fondo B', null, 'EUR', null, null, 'FUND')",
                a.id, a.id, a.id);
        String[] ops = {
                // Todo relleno; el scrip apunta a su compra por el número de fila del Excel.
                "('2025-01-02','KO','buy',10,60.5,1.25,1.0853,558.99,null,null,null,'IBKR','nota',true,'excel',12,null,2,null)",
                "('2025-01-02','KO','buy',1,61,0,1.0853,56.2,null,null,null,'IBKR',null,false,'manual',null,null,1,null)",
                "('2025-02-02','KO','scrip',2,null,0,1,0,null,null,null,'IBKR',null,false,'excel',13,12,null,null)",
                "('2025-03-02','KO','split',null,null,0,1,0,null,null,2,null,null,false,'manual',null,null,null,null)",
                "('2025-04-02','KO','dividend',null,null,0.5,1,10,1.61,1.5,null,'IBKR',null,false,'manual',null,null,null,null)",
                "('2025-01-03','FA','buy',10,10,0,1,100,null,null,null,'MyInvestor',null,false,'manual',null,null,null,null)",
                // Traspaso en camino: ha salido y aún no ha entrado.
                "('2025-05-02','FA','transfer_out',10,null,0,1,120,null,null,null,'MyInvestor',null,false,'manual',null,null,null,'T-1')"};
        for (String o : ops) jdbc.update("INSERT INTO cartera.operations (user_id, date, ticker, type, shares, price, fees, fx_rate, amount_eur, withholding_es, withholding_foreign, split_ratio, broker, notes, "
                + "needs_review, source, source_ref, lot_ref, day_order, transfer_ref) VALUES ('" + a.id + "'," + o.substring(1));
        ObjectNode s = json.valueToTree(Settings.DEFAULTS);
        s.put("baseCurrency", "USD").put("defaultInvest", 900.5).put("blinkReached", false).put("refreshSeconds", 45).put("theme", "dark")
                .put("density", "compact").put("fontSize", "large");
        ((ObjectNode) s.get("bands")).put("veryNear", 1.5).put("near", 2.5).put("far", 3.5);
        for (String names : List.of("statusNames", "tagNames")) for (String k : List.copyOf(s.get(names).propertyNames())) ((ObjectNode) s.get(names)).put(k, "n-" + k);
        for (String k : List.copyOf(s.get("colors").propertyNames())) ((ObjectNode) s.get("colors")).put(k, "#123456");
        s.putArray("hiddenColumns").add("notes");
        s.putArray("extraColumns").add("per");
        ObjectNode n = (ObjectNode) s.get("notifications");
        for (String k : List.of("enabled", "reached", "near", "orders", "skipWeekends", "quietHours", "dailySummary", "sellReached", "sellNear", "sellOrders")) n.put(k, false);
        n.put("quietFrom", "21:30").put("quietTo", "07:15").put("dailySummaryAt", "10:45");
        s.set("priceAlerts", json.readTree("[{\"id\":\"p\",\"symbol\":\"KO\",\"name\":\"Coca-Cola\",\"op\":\"above\",\"price\":70.25,\"createdAt\":\"2026-01-01T00:00:00Z\",\"note\":\"n\",\"kind\":\"price\"},"
                + "{\"id\":\"l\",\"symbol\":\"KO\",\"op\":\"below\",\"price\":0,\"kind\":\"line\",\"line\":{\"t1\":\"2026-01-02T10:00Z\",\"p1\":1.5,\"t2\":\"2026-02-02T10:00Z\",\"p2\":2.5,\"step\":60,\"ext\":3,\"log\":true}},"
                + "{\"id\":\"i\",\"symbol\":\"KO\",\"op\":\"above\",\"price\":0,\"kind\":\"indicator\",\"ind\":{\"kind\":\"sma\",\"params\":{\"n\":20},\"line\":\"v\",\"target\":\"line\",\"label\":\"SMA\","
                + "\"other\":{\"kind\":\"sma\",\"params\":{\"n\":200},\"line\":\"v\",\"label\":\"larga\"}}}]"));
        ok(a, patch("/api/settings"), s.toString());
        ok(a, patch("/api/prefs"), "{\"cartera.objetivos\":[{\"ticker\":\"KO\",\"name\":\"Coca-Cola\",\"weight\":0.1}],\"cartera.dividendos.ocultos\":[\"KO 2026-01-01\"],"
                + "\"cartera.splits.ocultos\":[\"KO:2:2026-01\"],\"watchlist.velas.indicadores\":[{\"kind\":\"rsi\"}]}");
        ok(a, put("/api/drawings/KO"), LINE);
        return a;
    }

    /** Sin lo que cambia en cada restauración: la hora, los números y lo que los nombra. */
    private static ObjectNode comparable(ObjectNode copy) {
        copy.remove("exportedAt");
        copy.get("lists").forEach(l -> ((ObjectNode) l).remove("id"));
        copy.at("/portfolio/operations").forEach(o -> ((ObjectNode) o).remove("id"));
        return copy;
    }

    private List<Map<String, Object>> rows(String table, Account a) {
        String order = switch (table) {
            case "watch_items" -> "position";
            case "operations" -> "date, day_order nulls last, id";
            case "instruments" -> "ticker";
            case "watch_lists" -> "position";
            default -> "user_id";
        };
        String where = table.equals("watch_items") ? "list_id IN (SELECT id FROM cartera.watch_lists WHERE user_id = ?)" : "user_id = ?";
        return jdbc.queryForList("SELECT * FROM cartera." + table + " WHERE " + where + " ORDER BY " + order, a.id);
    }

    /** Las acciones de las operaciones que el efectivo da por contadas, con la misma cuenta que hace la web. */
    private List<Double> countedShares(Account a) throws Exception {
        ObjectNode copy = copy(a);
        JsonNode balance = copy.at("/prefs/cartera.efectivo/ING");
        List<Long> included = new ArrayList<>();
        balance.path("included").forEach(i -> included.add(i.asLong()));
        List<Double> out = new ArrayList<>();
        for (JsonNode o : copy.at("/portfolio/operations")) {
            long id = o.get("id").asLong();
            if (id <= balance.get("lastOpId").asLong() || included.contains(id)) out.add(o.get("shares").asDouble());
        }
        return out;
    }

    private static String cash(long last, long... included) {
        return "{\"cartera.efectivo\":{\"ING\":{\"eur\":1000.5,\"date\":\"2026-05-10\",\"lastOpId\":" + last + ",\"included\":" + java.util.Arrays.toString(included) + "}}}";
    }

    private static String op(String date, String ticker, String type, double shares, double amount) {
        return "{\"date\":\"" + date + "\",\"ticker\":\"" + ticker + "\",\"type\":\"" + type + "\",\"shares\":" + shares + ",\"amountEur\":" + amount + ",\"broker\":\"ING\"}";
    }

    private static String only(String name) {
        return "{\"version\":2,\"lists\":[{\"name\":\"" + name + "\",\"items\":[{\"symbol\":\"" + name + "\"}]}],\"portfolio\":{\"instruments\":[],\"operations\":["
                + op("2026-01-05", name, "buy", 1, 10) + "]},\"prefs\":{\"" + name + "\":1},\"drawings\":{}}";
    }

    private interface Call {
        int run() throws Exception;
    }

    private static List<Integer> together(Call... calls) throws Exception {
        CountDownLatch go = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(calls.length)) {
            List<Future<Integer>> running = new ArrayList<>();
            for (Call c : calls) {
                running.add(pool.submit(() -> {
                    go.await();
                    return c.run();
                }));
            }
            go.countDown();
            List<Integer> out = new ArrayList<>();
            for (Future<Integer> f : running) out.add(f.get());
            return out;
        }
    }

    private long create(Account a, String operation) throws Exception {
        return json.readTree(ok(a, post("/api/operations"), "{\"operation\":" + operation + "}")).get("id").asLong();
    }

    private ObjectNode copy(Account a) throws Exception {
        return (ObjectNode) read(a, "/api/backup");
    }

    private JsonNode read(Account a, String path) throws Exception {
        return json.readTree(ok(a, get(path), ""));
    }

    private String ok(Account a, MockHttpServletRequestBuilder req, String body) throws Exception {
        MockHttpServletResponse res = send(a, req, body);
        String text = res.getContentAsString(StandardCharsets.UTF_8);
        assertThat(res.getStatus()).as(text).isBetween(200, 299);
        return text;
    }

    private MockHttpServletResponse send(Account a, MockHttpServletRequestBuilder req, String body) throws Exception {
        return mvc.perform(auth(a, req).contentType(MediaType.APPLICATION_JSON).content(body)).andReturn().getResponse();
    }

    private static MockHttpServletRequestBuilder auth(Account a, MockHttpServletRequestBuilder req) {
        return req.header(HttpHeaders.AUTHORIZATION, "Bearer " + a.token).header(HttpHeaders.ORIGIN, ORIGIN);
    }

    private Account account() throws Exception {
        String email = "copias-" + UUID.randomUUID() + "@test.invalid";
        JsonNode res = json.readTree(mvc.perform(post("/api/auth/password/register").header(HttpHeaders.ORIGIN, ORIGIN).contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"" + email + "\",\"password\":\"" + PASSWORD + "\"}")).andReturn().getResponse().getContentAsString());
        return new Account(res.get("accessToken").asString(), UUID.fromString(res.at("/user/id").asString()), email);
    }
}

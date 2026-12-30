package com.cartera;

import com.cartera.dto.ItemResponse;
import com.cartera.dto.Settings;
import com.cartera.dto.WatchlistView.LevelView;
import com.cartera.dto.WatchlistView.RowMetrics;
import com.cartera.dto.market.AnalystTargets;
import com.cartera.dto.market.Quote;
import com.cartera.model.Instrument;
import com.cartera.model.Operation;
import com.cartera.model.OperationType;
import com.cartera.service.portfolio.Ledger;
import com.cartera.service.watchlist.Metrics;
import com.cartera.util.Money;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.TestFactory;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

/**
 * Paridad con el navegador: los casos de {@code frontend/src/shared/cartera/paridad.json} los calcula también
 * {@code paridad.test.ts} con el motor de TypeScript. Si uno falla solo aquí, el servidor se ha separado del navegador
 * (rechazaría al guardar lo que el navegador acepta, o vigilaría otro nivel): arreglar el motor, no el caso.
 */
class ParityTest {

    private static final Path CASES = Path.of("..", "frontend", "src", "shared", "cartera", "paridad.json");
    private static final UUID USER = UUID.randomUUID();
    private static final JsonNode ROOT = load();

    private static JsonNode load() {
        try {
            return JsonMapper.builder().build().readTree(Files.readString(CASES));
        } catch (java.io.IOException e) {
            throw new IllegalStateException("No se encuentra " + CASES.toAbsolutePath()
                    + ": los tests se lanzan desde backend/ con el repositorio completo", e);
        }
    }

    private static Stream<JsonNode> cases(String key) {
        List<JsonNode> out = new ArrayList<>();
        ROOT.get(key).forEach(out::add);
        return out.stream();
    }

    private static Double num(JsonNode n) {
        return n == null || n.isNull() ? null : n.asDouble();
    }

    private static String str(JsonNode n) {
        return n == null || n.isNull() ? null : n.asString();
    }

    private static void close(Double got, JsonNode want, String field) {
        if (want == null || want.isNull()) assertThat(got).as(field).isNull();
        else assertThat(got).as(field).isNotNull().isCloseTo(want.asDouble(), within(1e-9));
    }

    @TestFactory
    Stream<DynamicTest> centimos() {
        return cases("cents").map(c -> DynamicTest.dynamicTest("cents(" + c.get(0) + ")",
                () -> assertThat(Money.cents(c.get(0).asDouble())).isEqualTo(c.get(1).asDouble())));
    }

    /** El tramo de un nivel es el del % que se ve; el cruce del precio, exacto. */
    @TestFactory
    Stream<DynamicTest> tramos() {
        return cases("tramos").map(c -> DynamicTest.dynamicTest(c.toString(), () -> {
            double level = c.get(1).asDouble();
            double price = c.get(2).asDouble();
            JsonNode b = c.get(3);
            Settings.Bands bands = new Settings.Bands(b.get(0).asDouble(), b.get(1).asDouble(), b.get(2).asDouble());
            assertThat(("sell".equals(c.get(0).asString()) ? Metrics.sellLevelStatus(level, price, bands)
                    : Metrics.levelStatus(level, price, bands)).name()).isEqualTo(c.get(5).asString());
            assertThat(Metrics.shownPct(Math.abs(level - price) / price))
                    .isEqualTo(Double.parseDouble(c.get(4).asString().replace(',', '.')));
        }));
    }

    @TestFactory
    Stream<DynamicTest> numerosEnEspanol() {
        return cases("format").map(c -> DynamicTest.dynamicTest("format(" + c.get(0) + ")",
                () -> assertThat(Money.format(c.get(0).asDouble())).isEqualTo(c.get(1).asString())));
    }

    @TestFactory
    Stream<DynamicTest> accionesAComprar() {
        return cases("roundUpShares").map(c -> DynamicTest.dynamicTest("roundUpShares(" + c.get(0) + ")",
                () -> assertThat(Metrics.roundUpShares(c.get(0).asDouble())).isEqualTo(c.get(1).asInt())));
    }

    @TestFactory
    Stream<DynamicTest> metricasDeUnaFila() {
        return cases("metrics").map(c -> DynamicTest.dynamicTest(c.get("name").asString(), () -> {
            JsonNode i = c.get("item");
            List<Double> buyPrices = new ArrayList<>();
            i.get("buyPrices").forEach(p -> buyPrices.add(p.asDouble()));
            // La venta es opcional en los casos: sin ella, sin niveles ni orden de venta.
            List<Double> sellPrices = new ArrayList<>();
            if (i.has("sellPrices")) i.get("sellPrices").forEach(p -> sellPrices.add(p.asDouble()));
            JsonNode sellUntil = i.get("sellOrderUntil");
            ItemResponse item = new ItemResponse(1L, 1L, "X", "X", null, null, buyPrices, num(i.get("brokerTarget")),
                    null, num(i.get("investAmount")),
                    i.get("sharesOverride").isNull() ? null : i.get("sharesOverride").asInt(),
                    i.get("orderActive").asBoolean(), num(i.get("orderPrice")),
                    i.get("orderUntil").isNull() ? null : LocalDate.parse(i.get("orderUntil").asString()),
                    sellPrices, i.has("sellOrderActive") && i.get("sellOrderActive").asBoolean(), num(i.get("sellOrderPrice")),
                    sellUntil == null || sellUntil.isNull() ? null : LocalDate.parse(sellUntil.asString()),
                    null, null, null, null);
            Double price = num(c.get("price"));
            Quote quote = price == null ? null : new Quote("X", "X", "EUR", price, null, null, null, null, null, null,
                    null, null, null, null, null, null, null, false, false);
            Double mean = num(c.get("targetMean"));
            AnalystTargets targets = mean == null ? null
                    : new AnalystTargets(mean, null, null, null, null, null, null, null, null, null, null, null, null);
            JsonNode b = c.get("bands");
            Settings d = Settings.DEFAULTS;
            Settings settings = new Settings(d.baseCurrency(), c.get("defaultInvest").asDouble(),
                    new Settings.Bands(b.get("veryNear").asDouble(), b.get("near").asDouble(), b.get("far").asDouble()),
                    d.statusNames(), d.tagNames(), d.blinkReached(), d.refreshSeconds(), d.colors(), d.theme(),
                    d.density(), d.fontSize(), d.hiddenColumns(), d.extraColumns(), d.notifications(),
                    d.priceAlerts());

            RowMetrics m = Metrics.compute(item, quote, targets, num(c.get("fxRate")), settings,
                    LocalDate.parse(c.get("today").asString()));

            JsonNode e = c.get("expect");
            List<String> levels = new ArrayList<>();
            e.get("levels").forEach(l -> levels.add(l.asString()));
            assertThat(m.levels().stream().map(LevelView::status).map(Enum::name).toList()).isEqualTo(levels);
            assertThat(m.status().name()).isEqualTo(e.get("status").asString());
            close(m.nearestDistancePct(), e.get("nearestDistancePct"), "nearestDistancePct");
            close(m.sharesCalc(), e.get("sharesCalc"), "sharesCalc");
            assertThat(m.shares()).isEqualTo(e.get("shares").isNull() ? null : e.get("shares").asDouble());
            close(m.entryPrice(), e.get("entryPrice"), "entryPrice");
            close(m.netNative(), e.get("netNative"), "netNative");
            close(m.netBase(), e.get("netBase"), "netBase");
            close(m.diffBase(), e.get("diffBase"), "diffBase");
            close(m.upsideBrokerPct(), e.get("upsideBrokerPct"), "upsideBrokerPct");
            close(m.upsideConsensusPct(), e.get("upsideConsensusPct"), "upsideConsensusPct");
            assertThat(m.orderDaysLeft()).isEqualTo(e.get("orderDaysLeft").isNull() ? null : e.get("orderDaysLeft").asLong());
            assertThat(m.orderExpired()).isEqualTo(e.get("orderExpired").asBoolean());
            if (e.has("sellLevels")) {
                List<String> sell = new ArrayList<>();
                e.get("sellLevels").forEach(l -> sell.add(l.asString()));
                assertThat(m.sellLevels().stream().map(LevelView::status).map(Enum::name).toList()).isEqualTo(sell);
                assertThat(m.sellStatus().name()).isEqualTo(e.get("sellStatus").asString());
                close(m.sellNearestDistancePct(), e.get("sellNearestDistancePct"), "sellNearestDistancePct");
                assertThat(m.sellOrderDaysLeft())
                        .isEqualTo(e.get("sellOrderDaysLeft").isNull() ? null : e.get("sellOrderDaysLeft").asLong());
                assertThat(m.sellOrderExpired()).isEqualTo(e.get("sellOrderExpired").asBoolean());
            }
        }));
    }

    /** Registros al azar con las acciones que da la cuenta de referencia del navegador ({@code renta.azar.test.ts}). */
    @TestFactory
    Stream<DynamicTest> registrosAlAzar() throws java.io.IOException {
        JsonNode all = JsonMapper.builder().build().readTree(Files.readString(CASES.resolveSibling("paridad-azar.json")));
        List<Instrument> instruments = Stream.of(new String[] {"E1", "E1.AS", "IE00B4L5Y983", "ETF"},
                new String[] {"E2", null, "IE00B4L5Y983", "ETF"}, new String[] {"X", null, null, "EQUITY"},
                new String[] {"F", null, null, "FUND"}, new String[] {"G", null, null, "FUND"}).map(v -> {
                    Instrument i = new Instrument(USER, v[0]);
                    i.setSymbol(v[1]);
                    i.setIsin(v[2]);
                    i.setKind(v[3]);
                    return i;
                }).toList();
        List<DynamicTest> out = new ArrayList<>();
        all.forEach(c -> out.add(DynamicTest.dynamicTest("semilla " + c.get("seed").asInt(), () -> {
            List<Operation> operations = new ArrayList<>();
            c.get("operations").forEach(n -> operations.add(operation(n)));
            Ledger ledger = Ledger.compute(operations, instruments);
            assertThat(ledger.issues()).isEmpty();
            assertThat(ledger.positions()).hasSize(c.get("shares").size());
            for (Ledger.Position p : ledger.positions())
                assertThat(p.shares()).as(p.ticker()).isCloseTo(c.get("shares").get(p.ticker()).asDouble(), within(1e-4));
        })));
        assertThat(out).isNotEmpty();
        return out.stream();
    }

    @TestFactory
    Stream<DynamicTest> registroDeOperaciones() {
        return cases("ledger").map(c -> DynamicTest.dynamicTest(c.get("name").asString(), () -> {
            List<Instrument> instruments = new ArrayList<>();
            c.get("instruments").forEach(n -> {
                Instrument i = new Instrument(USER, n.get("ticker").asString());
                i.setSymbol(str(n.get("symbol")));
                i.setIsin(str(n.get("isin")));
                i.setKind(str(n.get("kind")));
                instruments.add(i);
            });
            List<Operation> operations = new ArrayList<>();
            c.get("operations").forEach(n -> operations.add(operation(n)));

            Ledger ledger = Ledger.compute(operations, instruments);

            JsonNode e = c.get("expect");
            List<JsonNode> positions = new ArrayList<>();
            e.get("positions").forEach(positions::add);
            assertThat(ledger.positions()).hasSameSizeAs(positions);
            for (int k = 0; k < positions.size(); k++) {
                Ledger.Position got = ledger.positions().get(k);
                JsonNode want = positions.get(k);
                assertThat(got.ticker()).isEqualTo(want.get("ticker").asString());
                assertThat(got.isin()).isEqualTo(str(want.get("isin")));
                List<String> members = new ArrayList<>();
                want.get("members").forEach(m -> members.add(m.asString()));
                assertThat(got.members()).isEqualTo(members);
                assertThat(got.shares()).as(got.ticker()).isCloseTo(want.get("shares").asDouble(), within(1e-9));
            }
            List<String> issues = new ArrayList<>();
            e.get("issues").forEach(x -> issues.add(x.get("opId").asLong() + " " + x.get("ticker").asString() + ": "
                    + x.get("message").asString()));
            assertThat(ledger.issues().stream().map(x -> x.opId() + " " + x.ticker() + ": " + x.message()).toList())
                    .isEqualTo(issues);
            Map<Long, Double> income = new LinkedHashMap<>();
            e.get("income").properties().forEach(p -> income.put(Long.parseLong(p.getKey()), p.getValue().asDouble()));
            assertThat(ledger.income()).isEqualTo(income);
        }));
    }

    private static Operation operation(JsonNode n) {
        Operation o = new Operation();
        o.setId(n.get("id").asLong());
        o.setUserId(USER);
        o.setDate(LocalDate.parse(n.get("date").asString()));
        o.setTicker(n.get("ticker").asString());
        o.setType(OperationType.of(n.get("type").asString()));
        o.setShares(num(n.get("shares")));
        o.setAmountEur(n.get("amountEur").asDouble());
        if (n.has("fees")) o.setFees(n.get("fees").asDouble());
        if (n.has("fxRate")) o.setFxRate(n.get("fxRate").asDouble());
        o.setWithholdingForeign(num(n.get("withholdingForeign")));
        o.setSplitRatio(num(n.get("splitRatio")));
        o.setTransferRef(str(n.get("transferRef")));
        o.setDayOrder(n.has("dayOrder") ? n.get("dayOrder").asInt() : null);
        return o;
    }
}

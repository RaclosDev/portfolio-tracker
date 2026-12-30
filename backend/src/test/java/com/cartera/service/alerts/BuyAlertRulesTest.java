package com.cartera.service.alerts;

import com.cartera.dto.ItemRequest;
import com.cartera.dto.ItemResponse;
import com.cartera.dto.Settings;
import com.cartera.dto.WatchlistView.Row;
import com.cartera.dto.alerts.AlertDtos.Alert;
import com.cartera.dto.alerts.AlertDtos.AlertKind;
import com.cartera.dto.market.Quote;
import com.cartera.service.watchlist.Metrics;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** Reglas comunes a compra y venta: qué recuerda la memoria, la espera entre avisos, precios viejos y caducidades. */
class BuyAlertRulesTest {

    private static final Instant T0 = Instant.parse("2026-12-21T10:00:00Z");
    private static final LocalDate TODAY = LocalDate.parse("2026-12-21");
    private static final AlertRules.Prefs ALL = new AlertRules.Prefs(true, true, true, true, true, true);
    private static final AlertRules.Memory EMPTY = new AlertRules.Memory(null, null, null);

    private static ItemResponse item(List<Double> buy, List<Double> sell) {
        return new ItemResponse(1L, 1L, "SAN.MC", "SAN", null, "Santander", buy, null, null, null, null,
                false, null, null, sell, false, null, null, null, null, null, null);
    }

    private static ItemResponse orders(Double buyAt, LocalDate buyUntil, Double sellAt, LocalDate sellUntil) {
        return new ItemResponse(1L, 1L, "SAN.MC", "SAN", null, "Santander", List.of(), null, null, null, null,
                buyAt != null, buyAt, buyUntil, List.of(), sellAt != null, sellAt, sellUntil, null, null, null, null);
    }

    private static Row row(ItemResponse item, Double price, boolean stale) {
        Quote quote = price == null ? null : new Quote("SAN.MC", "Santander", "EUR", price, null, null, null, null, null,
                null, null, null, null, null, null, null, null, stale, false);
        return new Row(item, quote, null, Metrics.compute(item, quote, null, 1d, Settings.DEFAULTS, TODAY));
    }

    private static AlertRules.Evaluation run(Row row, AlertRules.Memory memory, Instant at) {
        return AlertRules.evaluate(List.of(row), memory, ALL, at);
    }

    // --- P2-15: la memoria va por precio, no por la posición del nivel

    @Test
    void quitarUnNivelNoRepiteElAvisoDeLosDemas() {
        var first = run(row(item(List.of(12d, 11d), List.of(8d, 9d)), 10d, false), EMPTY, T0);
        assertThat(first.alerts()).hasSize(4);
        // Se quita el primero de cada lado: los que quedan cambian de posición, no de precio.
        var second = run(row(item(List.of(11d), List.of(9d)), 10d, false), first.memory(), T0.plusSeconds(10));
        assertThat(second.alerts()).isEmpty();
        assertThat(second.memory().levels()).containsOnlyKeys("1:11", "s:1:9");
    }

    @Test
    void laMemoriaGuardadaConLasClavesAntiguasNoRepiteAvisosAlDesplegar() {
        String hace1h = AlertRules.iso(T0.minus(Duration.ofHours(1)));
        AlertRules.Memory old = new AlertRules.Memory(
                Map.of("1:0:12", "reached", "1:1:10.5", "reached", "s:1:0:9", "reached", "order:1:12", "reached", "p:a:below:8", "on"),
                Map.of("1:0:12:reached", hace1h, "1:1:10.5:reached", hace1h, "s:1:0:9:reached", hace1h), "3/5/10");
        var r = run(row(item(List.of(12d, 10.5), List.of(9d)), 10d, false), old, T0);
        assertThat(r.alerts()).isEmpty();
        assertThat(r.memory().levels()).containsEntry("1:12", "reached").containsEntry("1:10.5", "reached")
                .containsEntry("s:1:9", "reached").containsEntry("p:a:below:8", "on");
        assertThat(r.memory().notified()).containsOnlyKeys("1:12:reached", "1:10.5:reached", "s:1:9:reached");
        // También la espera de 12 h: si sale de la zona y vuelve a entrar enseguida, no avisa.
        var out = run(row(item(List.of(12d, 10.5), List.of(9d)), 20d, false), r.memory(), T0.plusSeconds(10));
        assertThat(run(row(item(List.of(12d, 10.5), List.of()), 10d, false), out.memory(), T0.plusSeconds(20)).alerts()).isEmpty();
    }

    // --- P2-24: la espera de 12 h

    @Test
    void unPrecioQueOscilaNoRepiteElAvisoHastaPasadasDoceHoras() {
        ItemResponse i = item(List.of(10d), List.of());
        var in = run(row(i, 9.9, false), EMPTY, T0);
        assertThat(in.alerts()).extracting(Alert::kind).containsExactly(AlertKind.reached);
        var out = run(row(i, 20d, false), in.memory(), T0.plus(Duration.ofHours(1)));
        var early = run(row(i, 9.9, false), out.memory(), T0.plus(Duration.ofHours(12)).minusSeconds(1));
        assertThat(early.alerts()).isEmpty();
        var late = run(row(i, 9.9, false), out.memory(), T0.plus(Duration.ofHours(12)));
        assertThat(late.alerts()).hasSize(1);
    }

    @Test
    void laEsperaDeDoceHorasValeTambienEnLaVentaYEnLasOrdenes() {
        ItemResponse level = item(List.of(), List.of(10d));
        ItemResponse order = orders(10d, null, 30d, null);
        for (ItemResponse i : List.of(level, order)) {
            double inside = i == level ? 11 : 9;
            var in = run(row(i, inside, false), EMPTY, T0);
            assertThat(in.alerts()).hasSize(1);
            var out = run(row(i, i == level ? 5d : 20d, false), in.memory(), T0.plusSeconds(60));
            assertThat(run(row(i, inside, false), out.memory(), T0.plus(Duration.ofHours(11))).alerts()).isEmpty();
            assertThat(run(row(i, inside, false), out.memory(), T0.plus(Duration.ofHours(12))).alerts()).hasSize(1);
        }
    }

    @Test
    void quitarUnValorYDeshacerNoRepiteSusAvisos() {
        ItemResponse before = item(List.of(12d), List.of(9d));
        ItemResponse order = orders(12d, TODAY, 9d, TODAY.plusDays(1));
        for (ItemResponse i : List.of(before, order)) {
            var first = run(row(i, 10d, false), EMPTY, T0);
            assertThat(first.alerts()).hasSize(i == before ? 2 : 4);
            var gone = AlertRules.evaluate(List.of(), first.memory(), ALL, T0.plusSeconds(10));
            ItemResponse back = withId(i, 2L);
            var again = run(row(back, 10d, false), gone.memory(), T0.plusSeconds(20));
            assertThat(again.alerts()).isEmpty();
            // Y tampoco cuando se olvida lo de la fila de antes.
            assertThat(run(row(back, 10d, false), again.memory(), T0.plus(Duration.ofHours(13))).alerts()).isEmpty();
            // Otro precio sí es nuevo.
            assertThat(run(row(withId(item(List.of(11d), List.of()), 3L), 10d, false), gone.memory(), T0.plusSeconds(20)).alerts()).hasSize(1);
        }
    }

    @Test
    void enDosListasSeAvisaDeCadaUnaComoSiempre() {
        ItemResponse i = item(List.of(12d), List.of());
        var r = AlertRules.evaluate(List.of(row(i, 10d, false), row(withId(i, 2L), 10d, false)), EMPTY, ALL, T0);
        assertThat(r.alerts()).hasSize(2);
    }

    private static ItemResponse withId(ItemResponse i, long id) {
        return new ItemResponse(id, 1L, i.symbol(), i.ticker(), i.isin(), i.name(), i.buyPrices(), null, null, null, null,
                i.orderActive(), i.orderPrice(), i.orderUntil(), i.sellPrices(), i.sellOrderActive(), i.sellOrderPrice(), i.sellOrderUntil(),
                null, null, null, null);
    }

    // --- P2-24: precio que no es reciente

    @Test
    void unPrecioCaducadoNoAvisaNiCuentaComoVisto() {
        ItemResponse i = item(List.of(10d), List.of(9d));
        var stale = run(row(i, 9.5, true), EMPTY, T0);
        assertThat(stale.alerts()).isEmpty();
        assertThat(stale.memory().levels()).isEmpty();
        // Con el precio ya al día, sí.
        assertThat(run(row(i, 9.5, false), stale.memory(), T0.plusSeconds(10)).alerts()).hasSize(2);
        assertThat(run(row(orders(10d, null, 9d, null), 9.5, true), EMPTY, T0).alerts()).isEmpty();
    }

    // --- P3-7 y P2-24: caducidad de las órdenes

    @Test
    void laCaducidadDeUnaOrdenSeAvisaAunqueNoHayaPrecioReciente() {
        ItemResponse i = orders(10d, TODAY, 20d, TODAY.plusDays(1));
        for (Row r : List.of(row(i, null, false), row(i, 9d, true))) {
            var first = run(r, EMPTY, T0);
            assertThat(first.alerts()).extracting(Alert::title).containsExactlyInAnyOrder(
                    "Santander: la orden de compra caduca hoy", "Santander: la orden de venta caduca mañana");
            assertThat(run(r, first.memory(), T0.plusSeconds(10)).alerts()).isEmpty();
        }
    }

    @Test
    void laOrdenDeVentaAvisaDesdeDosDiasAntesUnaVezPorDia() {
        assertThat(run(row(orders(null, null, 20d, TODAY.plusDays(3)), 12d, false), EMPTY, T0).alerts()).isEmpty();
        ItemResponse two = orders(null, null, 20d, TODAY.plusDays(2));
        var first = run(row(two, 12d, false), EMPTY, T0);
        assertThat(first.alerts()).singleElement().satisfies(a -> {
            assertThat(a.kind()).isEqualTo(AlertKind.sellOrderExpiring);
            assertThat(a.title()).endsWith("la orden de venta caduca en 2 días");
        });
        // No se repite ni pasadas las 12 h de espera: es uno por día restante.
        assertThat(run(row(two, 12d, false), first.memory(), T0.plus(Duration.ofHours(13))).alerts()).isEmpty();
        assertThat(run(row(orders(null, null, 20d, TODAY.minusDays(5)), 12d, false), EMPTY, T0).alerts())
                .singleElement().satisfies(a -> {
                    assertThat(a.title()).endsWith("la orden de venta ha caducado");
                    assertThat(a.body()).contains("quítala de la app");
                });
        // Renovada: la fecha antigua se olvida.
        assertThat(run(row(orders(null, null, 20d, TODAY.plusDays(30)), 12d, false), first.memory(), T0).memory().notified())
                .allSatisfy((key, at) -> assertThat(key).startsWith("v:"));
    }

    // --- P2-24: valores silenciados

    @Test
    void unaOrdenCaducadaNoAvisaDeQueElPrecioHaLlegado() {
        List<AlertKind> kinds = run(row(orders(10d, TODAY.minusDays(4), 20d, TODAY.minusDays(4)), 9d, false), EMPTY, T0).alerts()
                .stream().map(Alert::kind).toList();
        assertThat(kinds).doesNotContain(AlertKind.orderTouched, AlertKind.sellOrderTouched);
        assertThat(run(row(orders(10d, TODAY, null, null), 9d, false), EMPTY, T0).alerts())
                .extracting(Alert::kind).contains(AlertKind.orderTouched);
    }

    @Test
    void silenciadoHastaUnDiaIncluyeEseDia() {
        assertThat(AlertRules.isMuted(null, TODAY)).isFalse();
        assertThat(AlertRules.isMuted("2026-12-20", TODAY)).isFalse();
        assertThat(AlertRules.isMuted("2026-12-21", TODAY)).isTrue();
        assertThat(AlertRules.isMuted("2026-12-22", TODAY)).isTrue();
        assertThat(AlertRules.isMuted(ItemRequest.MUTED_FOREVER, TODAY)).isTrue();
    }
}

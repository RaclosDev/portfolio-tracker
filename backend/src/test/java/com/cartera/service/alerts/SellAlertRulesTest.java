package com.cartera.service.alerts;

import com.cartera.dto.ItemResponse;
import com.cartera.dto.Settings;
import com.cartera.dto.WatchlistView.LevelStatus;
import com.cartera.dto.WatchlistView.Row;
import com.cartera.dto.alerts.AlertDtos.Alert;
import com.cartera.dto.alerts.AlertDtos.AlertKind;
import com.cartera.dto.market.Quote;
import com.cartera.service.watchlist.Metrics;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** Venta, en espejo de la compra: zona de venta al subir, orden de venta tocada y orden de venta por caducar. */
class SellAlertRulesTest {

    private static final Instant T0 = Instant.parse("2026-12-21T10:00:00Z");
    private static final LocalDate TODAY = LocalDate.parse("2026-12-21");
    private static final AlertRules.Prefs ALL = new AlertRules.Prefs(true, true, true, true, true, true);

    private static ItemResponse item(List<Double> sellPrices, boolean sellOrder, Double sellOrderPrice, LocalDate until) {
        return new ItemResponse(1L, 1L, "SAN.MC", "SAN", null, "Santander", List.of(), null, null, null, null,
                false, null, null, sellPrices, sellOrder, sellOrderPrice, until, null, null, null, null);
    }

    private static Row row(ItemResponse item, double price) {
        Quote quote = new Quote("SAN.MC", "Santander", "EUR", price, null, null, null, null, null, null, null, null,
                null, null, null, null, null, false, false);
        return new Row(item, quote, null, Metrics.compute(item, quote, null, 1d, Settings.DEFAULTS, TODAY));
    }

    private static List<Alert> run(Row row, AlertRules.Memory memory) {
        return AlertRules.evaluate(List.of(row), memory, ALL, T0).alerts();
    }

    @Test
    void elNivelDeVentaSeAlcanzaAlSubir() {
        assertThat(Metrics.sellLevelStatus(10, 10.0, Settings.DEFAULTS.bands())).isEqualTo(LevelStatus.reached);
        assertThat(Metrics.sellLevelStatus(10, 11.0, Settings.DEFAULTS.bands())).isEqualTo(LevelStatus.reached);
        assertThat(Metrics.sellLevelStatus(10, 9.8, Settings.DEFAULTS.bands())).isEqualTo(LevelStatus.veryNear);
        assertThat(Metrics.sellLevelStatus(10, 5.0, Settings.DEFAULTS.bands())).isEqualTo(LevelStatus.veryFar);
        assertThat(Metrics.sellLevelStatus(10, null, Settings.DEFAULTS.bands())).isEqualTo(LevelStatus.unknown);
    }

    @Test
    void avisaUnaVezAlEntrarEnZonaDeVenta() {
        Row r = row(item(List.of(12d), false, null, null), 12.3);
        AlertRules.Evaluation first = AlertRules.evaluate(List.of(r), new AlertRules.Memory(null, null, null), ALL, T0);
        assertThat(first.alerts()).singleElement().satisfies(a -> {
            assertThat(a.kind()).isEqualTo(AlertKind.sellReached);
            assertThat(a.title()).contains("en zona de venta");
            assertThat(a.body()).contains("venta 1");
        });
        // La siguiente comprobación, igual: no repite.
        assertThat(run(r, first.memory())).isEmpty();
    }

    @Test
    void avisaMuyCercaDeLaVentaYNoConUnNivelLejano() {
        assertThat(run(row(item(List.of(12d), false, null, null), 11.8), new AlertRules.Memory(null, null, null)))
                .singleElement().extracting(Alert::kind).isEqualTo(AlertKind.sellNear);
        assertThat(run(row(item(List.of(20d), false, null, null), 11.8), new AlertRules.Memory(null, null, null))).isEmpty();
    }

    @Test
    void ordenDeVentaTocadaCuandoLaCotizacionSube() {
        assertThat(run(row(item(List.of(), true, 12d, null), 11.9), new AlertRules.Memory(null, null, null))).isEmpty();
        assertThat(run(row(item(List.of(), true, 12d, null), 12.1), new AlertRules.Memory(null, null, null)))
                .singleElement().satisfies(a -> {
                    assertThat(a.kind()).isEqualTo(AlertKind.sellOrderTouched);
                    assertThat(a.title()).contains("orden de venta");
                });
    }

    @Test
    void ordenDeVentaPorCaducar() {
        List<Alert> alerts = run(row(item(List.of(), true, 20d, TODAY.plusDays(1)), 12), new AlertRules.Memory(null, null, null));
        assertThat(alerts).singleElement().satisfies(a -> {
            assertThat(a.kind()).isEqualTo(AlertKind.sellOrderExpiring);
            assertThat(a.title()).contains("la orden de venta caduca mañana");
        });
    }

    @Test
    void laMemoriaOlvidaNivelesDeVentaQuitados() {
        AlertRules.Evaluation first = AlertRules.evaluate(List.of(row(item(List.of(12d), true, 13d, null), 11)),
                new AlertRules.Memory(null, null, null), ALL, T0);
        assertThat(first.memory().levels()).containsKeys("s:1:0:12", "sorder:1:13");
        AlertRules.Evaluation second = AlertRules.evaluate(List.of(row(item(List.of(), false, null, null), 11)),
                first.memory(), ALL, T0);
        assertThat(second.memory().levels()).doesNotContainKeys("s:1:0:12", "sorder:1:13");
    }

    @Test
    void elResumenDiarioCuentaLaZonaDeVentaYLaOrdenDeVenta() {
        Row r = row(item(List.of(12d), true, 20d, TODAY.plusDays(2)), 12.5);
        AlertRules.Summary s = AlertRules.dailySummary(List.of(r), TODAY, Map.of("reached", "En zona", "veryNear", "Muy cerca"));
        assertThat(s.body()).contains("En zona de venta: Santander").contains("(venta, 2 d)");
    }

    @Test
    void compraYVentaSeApaganPorSeparado() {
        Row r = row(item(List.of(12d), true, 12d, TODAY.plusDays(1)), 12.5);
        AlertRules.Memory empty = new AlertRules.Memory(null, null, null);
        assertThat(AlertRules.evaluate(List.of(r), empty, new AlertRules.Prefs(true, true, true, false, false, false), T0)
                .alerts()).isEmpty();
        assertThat(AlertRules.evaluate(List.of(r), empty, new AlertRules.Prefs(false, false, false, true, true, true), T0)
                .alerts()).extracting(Alert::kind)
                .containsExactly(AlertKind.sellReached, AlertKind.sellOrderTouched, AlertKind.sellOrderExpiring);
    }

    /** Ajustes guardados antes de separar los avisos: la venta hace lo que diga la compra. */
    @Test
    void sinElegirLaVentaSigueALaCompra() {
        Settings.Notifications n = new Settings.Notifications(true, true, false, true, true, true, "22:00", "08:00", true, "09:15");
        assertThat(List.of(n.sellReachedOn(), n.sellNearOn(), n.sellOrdersOn())).containsExactly(true, false, true);
    }

    @Test
    void elResumenDiarioCuentaLoCercanoALaVentaYLoMasProximoDeLosDosLados() {
        Map<String, String> names = Map.of("reached", "En zona", "veryNear", "Muy cerca");
        assertThat(AlertRules.dailySummary(List.of(row(item(List.of(12d), false, null, null), 11.8)), TODAY, names).body())
                .contains("Cerca de tu precio de venta: Santander");
        assertThat(AlertRules.dailySummary(List.of(row(item(List.of(15d), false, null, null), 12)), TODAY, names).body())
                .contains("Lo más próximo: Santander, a un 25");
    }
}

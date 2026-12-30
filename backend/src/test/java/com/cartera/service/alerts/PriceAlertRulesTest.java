package com.cartera.service.alerts;

import com.cartera.dto.Settings.PriceAlert;
import com.cartera.dto.alerts.AlertDtos.AlertKind;
import com.cartera.dto.market.Quote;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** Avisos de precio libres: avisan al cruzar el precio, una vez, y de nuevo tras volver atrás y la espera. */
class PriceAlertRulesTest {

    private static final Instant T0 = Instant.parse("2026-12-03T10:00:00Z");
    private final PriceAlert below = new PriceAlert("a1", "SAN.MC", "Banco Santander", "below", 8.0, null, null);
    private final PriceAlert above = new PriceAlert("a2", "IBE.MC", null, "above", 17.0, null, null);

    private static Map<String, Quote> quotes(double san, double ibe) {
        return Map.of("SAN.MC", q("SAN.MC", san), "IBE.MC", q("IBE.MC", ibe));
    }

    private static Quote q(String sym, double price) {
        return new Quote(sym, sym, "EUR", price, 0d, price, null, null, null, null, "REGULAR", null,
                null, null, null, null, null, false, false);
    }

    /** Los mismos casos que {@code format.test.ts}: un precio se escribe igual en el aviso y en la ficha. */
    @Test
    void unPrecioSeEscribeIgualQueEnLaFicha() throws Exception {
        JsonNode cases;
        try (var in = PriceAlertRulesTest.class.getResourceAsStream("/precios.json")) {
            cases = JsonMapper.builder().build().readTree(in);
        }
        assertThat(cases.get("precio").size()).isGreaterThan(20);
        for (JsonNode c : cases.get("precio")) {
            assertThat(AlertRules.money(c.get(0).asDouble(), currency(c)).replace('\u00a0', ' ')).isEqualTo(c.get(2).asString());
        }
        for (JsonNode c : cases.get("calculado")) {
            assertThat(AlertRules.average(c.get(0).asDouble(), currency(c)).replace('\u00a0', ' ')).isEqualTo(c.get(2).asString());
        }
    }

    private static String currency(JsonNode c) {
        return c.get(1).isNull() ? null : c.get(1).asString();
    }

    @Test
    void elAvisoNoRedondeaElPrecioPuesto() {
        PriceAlert a = new PriceAlert("a1", "IBE.MC", "Iberdrola", "below", 14.255, null, null);
        var r = AlertRules.evaluatePrice(List.of(a), Map.of("IBE.MC", q("IBE.MC", 14.245)), new AlertRules.Memory(null, null, null), T0);
        assertThat(r.alerts().getFirst().title()).isEqualTo("Iberdrola: ha bajado de 14,255\u00a0€");
        assertThat(r.alerts().getFirst().body()).startsWith("Cotiza a 14,245\u00a0€");
    }

    @Test
    void avisaAlCruzarUnaVezYOtraTrasVolverYLaEspera() {
        AlertRules.Memory m = new AlertRules.Memory(null, null, null);
        var r1 = AlertRules.evaluatePrice(List.of(below, above), quotes(8.3, 16.5), m, T0);
        assertThat(r1.alerts()).isEmpty();

        var r2 = AlertRules.evaluatePrice(List.of(below, above), quotes(7.95, 17.2), r1.memory(), T0.plusSeconds(60));
        assertThat(r2.alerts()).extracting(a -> a.title().replace(' ', ' '))
                .containsExactly("Banco Santander: ha bajado de 8,00 €", "IBE.MC: ha subido de 17,00 €");
        assertThat(r2.alerts()).allMatch(a -> a.kind() == AlertKind.price);

        // Sigue por debajo: no se repite
        var r3 = AlertRules.evaluatePrice(List.of(below, above), quotes(7.9, 17.3), r2.memory(), T0.plusSeconds(120));
        assertThat(r3.alerts()).isEmpty();

        // Vuelve arriba y cruza de nuevo dentro de la espera: no avisa; pasada la espera, sí
        var r4 = AlertRules.evaluatePrice(List.of(below), quotes(8.2, 16), r3.memory(), T0.plusSeconds(180));
        var r5 = AlertRules.evaluatePrice(List.of(below), quotes(7.9, 16), r4.memory(), T0.plusSeconds(240));
        assertThat(r5.alerts()).isEmpty();
        var r6 = AlertRules.evaluatePrice(List.of(below), quotes(8.2, 16), r5.memory(), T0.plus(Duration.ofHours(13)));
        var r7 = AlertRules.evaluatePrice(List.of(below), quotes(7.9, 16), r6.memory(), T0.plus(Duration.ofHours(13)).plusSeconds(60));
        assertThat(r7.alerts()).hasSize(1);
    }

    @Test
    void olvidaLosAvisosBorradosYNoAvisaSinPrecioFresco() {
        AlertRules.Memory m = new AlertRules.Memory(null, null, null);
        var r1 = AlertRules.evaluatePrice(List.of(below), Map.of("SAN.MC", q("SAN.MC", 7.5).withStale(true)), m, T0);
        assertThat(r1.alerts()).isEmpty();
        var r2 = AlertRules.evaluatePrice(List.of(below), quotes(8.5, 16), r1.memory(), T0);
        assertThat(r2.memory().levels()).containsKey("p:a1:below:8");
        var r3 = AlertRules.evaluatePrice(List.of(), Map.of(), r2.memory(), T0);
        assertThat(r3.memory().levels()).isEmpty();
    }
}

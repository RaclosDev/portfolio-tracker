package com.cartera.service.alerts;

import com.cartera.dto.Settings.Ind;
import com.cartera.dto.Settings.Line;
import com.cartera.dto.Settings.PriceAlert;
import com.cartera.dto.market.Quote;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

/** Avisos sobre una línea de tendencia y sobre un indicador. */
class LineIndicatorAlertTest {

    private static final Instant T0 = Instant.parse("2026-12-03T10:00:00Z");

    private static Quote q(double price) {
        return new Quote("SAN.MC", "SAN.MC", "EUR", price, 0d, price, null, null, null, null, "REGULAR", null,
                null, null, null, null, null, false, false);
    }

    @Test
    void laLineaSePrologaPorSesionesSinContarElFinDeSemana() {
        // Del lunes 30-11 al martes 1-12 sube 1: el jueves 3-12 está en 3 más; el lunes 7-12, en 5 más.
        Line l = new Line("2026-11-30", 10, "2026-12-01", 11);
        assertThat(AlertRules.lineAt("SAN.MC", l, Instant.parse("2026-12-03T12:00:00Z"))).isCloseTo(13, within(1e-9));
        assertThat(AlertRules.lineAt("SAN.MC", l, Instant.parse("2026-12-07T12:00:00Z"))).isCloseTo(15, within(1e-9));
    }

    @Test
    void avisaAlRomperLaLineaPeroNoDeLoQueYaPasabaAlCrearlo() {
        PriceAlert a = new PriceAlert("l1", "SAN.MC", "Banco Santander", "above", 0, null, null, "line",
                new Line("2026-11-30", 10, "2026-12-01", 11), null);
        AlertRules.Memory m = new AlertRules.Memory(null, null, null);
        // Ya por encima al crearlo: no avisa.
        var r1 = AlertRules.evaluatePrice(List.of(a), Map.of("SAN.MC", q(14)), Map.of("l1", new double[] {14, 13}), m, T0);
        assertThat(r1.alerts()).isEmpty();
        var r2 = AlertRules.evaluatePrice(List.of(a), Map.of("SAN.MC", q(12)), Map.of("l1", new double[] {12, 13}), r1.memory(), T0.plusSeconds(60));
        assertThat(r2.alerts()).isEmpty();
        var r3 = AlertRules.evaluatePrice(List.of(a), Map.of("SAN.MC", q(13.5)), Map.of("l1", new double[] {13.5, 13}), r2.memory(), T0.plusSeconds(120));
        assertThat(r3.alerts()).singleElement().satisfies(x -> assertThat(x.title()).isEqualTo("Banco Santander: ha roto al alza la línea de tendencia"));
    }

    @Test
    void avisaCuandoElIndicadorCruzaSuNivel() {
        PriceAlert a = new PriceAlert("i1", "SAN.MC", null, "above", 70, null, null, "indicator", null,
                new Ind("rsi", Map.of("n", 14d), "v", "level", "RSI 14"));
        AlertRules.Memory m = new AlertRules.Memory(null, null, null);
        var r1 = AlertRules.evaluatePrice(List.of(a), Map.of("SAN.MC", q(8)), Map.of("i1", new double[] {65, 70}), m, T0);
        var r2 = AlertRules.evaluatePrice(List.of(a), Map.of("SAN.MC", q(8)), Map.of("i1", new double[] {71.2, 70}), r1.memory(), T0.plusSeconds(60));
        assertThat(r2.alerts()).singleElement().satisfies(x -> assertThat(x.title()).isEqualTo("SAN.MC: RSI 14 ha subido de 70"));
    }

    @Test
    void avisaCuandoUnaMediaCruzaOtra() {
        // La media de 20 cruza al alza la de 200 (cruce dorado).
        PriceAlert a = new PriceAlert("x1", "SAN.MC", "Banco Santander", "above", 0, null, null, "indicator", null,
                new Ind("sma", Map.of("n", 20d), "v", "line", "SMA 20",
                        new com.cartera.dto.Settings.Other("sma", Map.of("n", 200d), "v", "SMA 200")));
        assertThat(a.isComplete()).isTrue();
        AlertRules.Memory m = new AlertRules.Memory(null, null, null);
        var r1 = AlertRules.evaluatePrice(List.of(a), Map.of("SAN.MC", q(8)), Map.of("x1", new double[] {7.9, 8}), m, T0);
        var r2 = AlertRules.evaluatePrice(List.of(a), Map.of("SAN.MC", q(8)), Map.of("x1", new double[] {8.1, 8}), r1.memory(), T0.plusSeconds(60));
        assertThat(r2.alerts()).singleElement().satisfies(x -> assertThat(x.title()).isEqualTo("Banco Santander: SMA 20 ha cruzado al alza SMA 200"));
        // Sin la otra línea, el aviso no está completo.
        PriceAlert bad = new PriceAlert("x2", "SAN.MC", null, "above", 0, null, null, "indicator", null,
                new Ind("macd", Map.of(), "macd", "line", "MACD"));
        assertThat(bad.isComplete()).isFalse();
    }

    @Test
    void indicadoresComoEnElGrafico() {
        double[] c = new double[40];
        for (int i = 0; i < c.length; i++) c[i] = 10 + i;
        // Todo subidas: RSI 100; la media simple de 5, la de los cinco últimos.
        assertThat(IndicatorMath.last("rsi", Map.of("n", 14d), "v", c)).isEqualTo(100);
        assertThat(IndicatorMath.last("sma", Map.of("n", 5d), "v", c)).isEqualTo(47);
        assertThat(IndicatorMath.last("bb", Map.of("n", 5d, "k", 2d), "mid", c)).isEqualTo(47);
        assertThat(IndicatorMath.last("macd", Map.of(), "macd", c)).isPositive();
        assertThat(IndicatorMath.last("sma", Map.of("n", 50d), "v", c)).isNull();
    }

    @Test
    void elDesplazamientoComoEnElGrafico() {
        // Los mismos números que en indicators.test.ts: a la derecha, la cifra de tantas velas atrás; a la izquierda, ninguna.
        double[] c = new double[40];
        for (int i = 0; i < c.length; i++) c[i] = 10 + i;
        assertThat(IndicatorMath.last("sma", Map.of("n", 5d, "off", 10d), "v", c)).isEqualTo(37);
        assertThat(IndicatorMath.last("wma", Map.of("n", 3d, "off", 1d), "v", c)).isCloseTo(47 + 1 / 3d, within(1e-9));
        assertThat(IndicatorMath.last("bb", Map.of("n", 5d, "k", 2d, "off", 3d), "mid", c)).isEqualTo(44);
        assertThat(IndicatorMath.last("sma", Map.of("n", 5d, "off", 36d), "v", c)).isNull();
        assertThat(IndicatorMath.last("sma", Map.of("n", 5d, "off", 200d), "v", c)).isNull();
        assertThat(IndicatorMath.last("sma", Map.of("n", 5d, "off", -1d), "v", c)).isNull();
    }

    @Test
    void lasVelasDeFueraDeLaSesionSeGuardanYFaltanEnLosAvisosDeAntes() {
        var json = tools.jackson.databind.json.JsonMapper.builder().build();
        Line old = json.readValue("{\"t1\":\"2026-12-21T15:00Z\",\"p1\":1,\"t2\":\"2026-12-21T16:00Z\",\"p2\":2,\"step\":60}", Line.class);
        assertThat(old.ext()).isNull();
        assertThat(old.log()).isNull();
        assertThat(json.writeValueAsString(old)).doesNotContain("ext", "log");
        Line line = new Line("2026-12-21T15:00Z", 1, "2026-12-21T16:00Z", 2, 60, 19, true);
        assertThat(json.readValue(json.writeValueAsString(line), Line.class)).isEqualTo(line);
    }
}

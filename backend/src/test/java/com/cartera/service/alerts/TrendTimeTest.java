package com.cartera.service.alerts;

import com.cartera.dto.Settings.Line;
import com.cartera.dto.market.Quote;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

/** Los mismos números que {@code trendLine.test.ts}: la web y el servidor tienen que dar lo mismo. */
class TrendTimeTest {

    static Stream<Arguments> lineas() {
        return Stream.of(
                Arguments.of("acción diaria", "SAN.MC", new Line("2026-11-30", 10, "2026-12-01", 11, null), "2026-12-07T12:00:00Z", 15d),
                Arguments.of("acción diaria en domingo", "SAN.MC", new Line("2026-11-30", 10, "2026-12-01", 11, null), "2026-12-06T12:00:00Z", 14d),
                Arguments.of("acción diaria, lunes antes de abrir: aún la del viernes", "SAN.MC", new Line("2026-11-30", 10, "2026-12-01", 11, null), "2026-12-07T07:30:00Z", 14d),
                Arguments.of("Nueva York diaria, de madrugada en Madrid: la sesión que acaba de cerrar", "NVDA", new Line("2026-11-30", 10, "2026-12-01", 11, null), "2026-12-08T01:00:00Z", 15d),
                Arguments.of("Sídney diaria, antes de medianoche UTC: ya la sesión nueva", "CBA.AX", new Line("2026-11-30", 10, "2026-12-01", 11, null), "2026-12-07T23:30:00Z", 16d),
                Arguments.of("cripto diaria", "BTC-EUR", new Line("2026-12-01", 60000, "2026-12-11", 61000, null), "2026-12-23T12:00:00Z", 62200d),
                Arguments.of("Madrid 1 h", "SAN.MC", new Line("2026-12-21T09:00Z", 10, "2026-12-21T15:00Z", 10.6, 60), "2026-12-23T10:00:00Z", 11.9d),
                Arguments.of("Madrid 1 h, sábado: la última vela del viernes", "SAN.MC", new Line("2026-12-17T08:00Z", 10, "2026-12-17T16:00Z", 10.8, 60), "2026-12-19T12:00:00Z", 11.7d),
                Arguments.of("Madrid 1 h, lunes antes de abrir: igual", "SAN.MC", new Line("2026-12-17T08:00Z", 10, "2026-12-17T16:00Z", 10.8, 60), "2026-12-21T07:00:00Z", 11.7d),
                Arguments.of("Nueva York 1 h, con el cambio de hora en medio", "NVDA", new Line("2026-10-30T13:30Z", 100, "2026-10-30T19:30Z", 106, 60), "2026-11-02T15:45:00Z", 108d),
                Arguments.of("cripto 1 h en fin de semana", "BTC-EUR", new Line("2026-12-18T00:00Z", 100, "2026-12-18T10:00Z", 110, 60), "2026-12-20T00:30:00Z", 148d),
                Arguments.of("Madrid sin el tamaño de la vela", "SAN.MC", new Line("2026-12-21T08:00Z", 10, "2026-12-21T16:30Z", 10.85, null), "2026-12-22T09:00:00Z", 10.95d),
                Arguments.of("una punta sin hora", "SAN.MC", new Line("2026-12-21", 10, "2026-12-22T08:00Z", 10.9, 60), "2026-12-22T09:10:00Z", 11d),
                Arguments.of("Fráncfort 1 h: de 8:00 a 22:00, catorce velas", "SAP.F", new Line("2026-12-21T07:00Z", 10, "2026-12-21T08:00Z", 11, 60), "2026-12-22T07:10:00Z", 24d),
                Arguments.of("Copenhague 1 h: ocho velas al día", "NOVO-B.CO", new Line("2026-12-21T08:00Z", 10, "2026-12-21T09:00Z", 11, 60), "2026-12-22T08:10:00Z", 18d),
                Arguments.of("Helsinki 1 h: abre a las 10:00 de allí y hace nueve", "NOKIA.HE", new Line("2026-12-21T08:00Z", 10, "2026-12-21T09:00Z", 11, 60), "2026-12-22T08:10:00Z", 19d),
                Arguments.of("Bombay 1 h: abre a las 9:15 y hace siete", "RELIANCE.NS", new Line("2026-12-21T03:45Z", 10, "2026-12-21T04:45Z", 11, 60), "2026-12-22T03:50:00Z", 17d),
                Arguments.of("Sídney 1 h, antes de medianoche UTC", "CBA.AX", new Line("2026-12-20T23:00Z", 10, "2026-12-21T00:00Z", 11, 60), "2026-12-21T23:10:00Z", 17d),
                Arguments.of("Nueva York 1 h con horario ampliado: 19 velas de fuera por sesión", "NVDA", new Line("2026-12-21T14:30Z", 100, "2026-12-21T15:30Z", 101, 60, 19, null), "2026-12-22T16:45:00Z", 128d),
                Arguments.of("la misma, con la bolsa cerrada: la última vela de la sesión", "NVDA", new Line("2026-12-21T14:30Z", 100, "2026-12-21T15:30Z", 101, 60, 19, null), "2026-12-22T21:00:00Z", 132d),
                Arguments.of("la misma, el lunes antes de abrir: la última del viernes", "NVDA", new Line("2026-12-17T14:30Z", 100, "2026-12-17T15:30Z", 101, 60, 19, null), "2026-12-21T10:00:00Z", 132d),
                Arguments.of("la misma, el lunes a las 9:30 de allí", "NVDA", new Line("2026-12-17T14:30Z", 100, "2026-12-17T15:30Z", 101, 60, 19, null), "2026-12-21T14:35:00Z", 152d),
                Arguments.of("horario ampliado sin velas de fuera: como la normal", "SAN.MC", new Line("2026-12-21T09:00Z", 10, "2026-12-21T15:00Z", 10.6, 60, 0, null), "2026-12-23T10:00:00Z", 11.9d),
                Arguments.of("Nueva Zelanda diaria, recién abierta: ya la sesión nueva", "AIR.NZ", new Line("2026-12-14", 100, "2026-12-15", 101, null, null, null), "2026-12-15T22:20:00Z", 102d),
                Arguments.of("Nueva Zelanda 1 h: abre a las 10:00 y hace siete", "AIR.NZ", new Line("2026-12-14T21:00Z", 10, "2026-12-14T22:00Z", 11, 60, null, null), "2026-12-15T21:10:00Z", 17d),
                Arguments.of("solo el día del precio, diaria: su sesión", "0P0001", new Line("2026-12-14", 100, "2026-12-15", 101, null, null, null), "2026-12-17", 103d),
                Arguments.of("solo el día del precio, 1 h: la primera vela", "SAN.MC", new Line("2026-12-21T08:00Z", 10, "2026-12-21T09:00Z", 11, 60, null, null), "2026-12-22", 19d),
                Arguments.of("escala logarítmica, diaria: se dobla cada sesión", "SAN.MC", new Line("2026-11-30", 100, "2026-12-01", 200, null, null, true), "2026-12-02T12:00:00Z", 400d),
                Arguments.of("escala logarítmica, 1 h, a la baja", "SAN.MC", new Line("2026-12-21T08:00Z", 80, "2026-12-21T09:00Z", 40, 60, null, true), "2026-12-21T11:10:00Z", 10d),
                Arguments.of("escala logarítmica con un precio que no es positivo: recta", "SAN.MC", new Line("2026-11-30", 0, "2026-12-01", 1, null, null, true), "2026-12-02T12:00:00Z", 2d));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("lineas")
    void valorDeLaLinea(String name, String symbol, Line line, String at, double value) {
        // Una fecha sin hora es la de una fuente que solo da el día del precio.
        Quote quote = new Quote(symbol, symbol, "EUR", 1d, 0d, 1d, null, null, null, null, null, null, null, null,
                at.length() == 10 ? at : null, at.length() == 10 ? null : at, null, false, false);
        assertThat(AlertRules.lineAt(symbol, line, quote, Instant.EPOCH)).isCloseTo(value, within(1e-6));
    }

    /** Con horario ampliado, cada vela de sesión cae donde en el gráfico: la misma prueba que en la web. */
    @ParameterizedTest
    @ValueSource(ints = {5, 15, 30, 60})
    void conHorarioAmpliadoCoincideConElGraficoVelaAVela(int step) {
        List<Instant> bars = new ArrayList<>();
        List<Integer> session = new ArrayList<>();
        for (String d : List.of("17", "18", "21", "22", "23")) {
            Instant day = Instant.parse("2026-12-" + d + "T00:00:00Z");
            for (int[] part : new int[][] {{60, 540}, {540, 870}, {870, 1260}, {1260, 1440}}) {
                for (int m = part[0]; m < part[1]; m += step) {
                    if (part[0] == 870) session.add(bars.size());
                    bars.add(day.plusSeconds(m * 60L));
                }
            }
        }
        int perDay = bars.size() / 5;
        int first = session.get(0);
        Line line = new Line(bars.get(first).toString().substring(0, 16) + "Z", 100, bars.get(first + 1).toString().substring(0, 16) + "Z",
                100.1, step, perDay - Math.ceilDiv(390, step), null);
        for (int i : session) {
            assertThat(AlertRules.lineAt("NVDA", line, bars.get(i))).as(bars.get(i).toString()).isCloseTo(100 + 0.1 * (i - first), within(1e-6));
        }
    }

    record Caso(String name, String symbol, Line line, List<List<Object>> values) {
    }

    /** Las velas de verdad de {@code trendLineReal.test.ts}: bolsas fuera de la tabla, pausa de mediodía, futuros y huecos. */
    static Stream<Arguments> velasReales() throws java.io.IOException {
        try (var in = TrendTimeTest.class.getResourceAsStream("/lineas-velas-reales.json")) {
            return Stream.of(JSON.readValue(in, Caso[].class)).map(c -> Arguments.of(c.name(), c));
        }
    }

    private static final tools.jackson.databind.json.JsonMapper JSON = tools.jackson.databind.json.JsonMapper.builder().build();

    @ParameterizedTest(name = "{0}")
    @MethodSource("velasReales")
    void conLasVelasDeVerdadValeLoMismoQueEnLaWeb(String name, Caso caso) throws Exception {
        // Guardado y vuelto a leer (ajustes, copia de seguridad), sigue siendo el mismo.
        Line line = JSON.readValue(JSON.writeValueAsString(caso.line()), Line.class);
        assertThat(line).isEqualTo(caso.line());
        for (List<Object> v : caso.values()) {
            double expected = ((Number) v.get(1)).doubleValue();
            assertThat(AlertRules.lineAt(caso.symbol(), line, Instant.parse((String) v.get(0)))).as((String) v.get(0)).isCloseTo(expected, within(1e-4));
        }
    }

    @org.junit.jupiter.api.Test
    void enSemanasAvanzaAlEmpezarLaSemana() {
        Line line = new Line("2026-12-07", 100, "2026-12-14", 101, null, null, null, null, 5);
        assertThat(AlertRules.lineAt("SAN.MC", line, Instant.parse("2026-12-18T12:00:00Z"))).isEqualTo(101);
        assertThat(AlertRules.lineAt("SAN.MC", line, Instant.parse("2026-12-20T12:00:00Z"))).isEqualTo(101);
        assertThat(AlertRules.lineAt("SAN.MC", line, Instant.parse("2026-12-21T12:00:00Z"))).isEqualTo(102);
        assertThat(AlertRules.lineAt("SAN.MC", line, Instant.parse("2026-12-24T12:00:00Z"))).isEqualTo(102);
    }

    @org.junit.jupiter.api.Test
    void unasVelasQueNoSeEntiendenNoValen() {
        assertThat(new com.cartera.dto.Settings.Grid("Asia/Seoul", List.of(540, 6)).isUsable()).isTrue();
        assertThat(new com.cartera.dto.Settings.Grid("Asia/Nada", List.of(540, 6)).isUsable()).isFalse();
        assertThat(new com.cartera.dto.Settings.Grid("Asia/Seoul", List.of(540, 6, 600)).isUsable()).isFalse();
        assertThat(new com.cartera.dto.Settings.Grid("Asia/Seoul", List.of(540, 0)).isUsable()).isFalse();
    }
}

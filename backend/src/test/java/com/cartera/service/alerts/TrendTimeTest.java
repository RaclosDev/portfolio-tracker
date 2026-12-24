package com.cartera.service.alerts;

import com.cartera.dto.Settings.Line;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

import java.time.Instant;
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
                Arguments.of("Sídney 1 h, antes de medianoche UTC", "CBA.AX", new Line("2026-12-20T23:00Z", 10, "2026-12-21T00:00Z", 11, 60), "2026-12-21T23:10:00Z", 17d));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("lineas")
    void valorDeLaLinea(String name, String symbol, Line line, String at, double value) {
        assertThat(AlertRules.lineAt(symbol, line, Instant.parse(at))).isCloseTo(value, within(1e-6));
    }
}

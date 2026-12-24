package com.cartera.service.market;

import com.cartera.dto.market.Candle;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** La última fila intradía de Yahoo es el último precio con su hora, no otra vela (respuestas reales del 23-12-2026). */
class YahooIntradayTest {

    private static final long M5 = 5 * 60_000L;

    private static List<Candle> candles(long stepMs, String ts, String o, String h, String l, String c, String v) {
        JsonNode chart = JsonMapper.builder().build().readTree("""
                {"meta": {"currency": "USD", "exchangeTimezoneName": "UTC"}, "timestamp": [%s],
                 "indicators": {"quote": [{"open": [%s], "high": [%s], "low": [%s], "close": [%s], "volume": [%s]}]}}"""
                .formatted(ts, o, h, l, c, v));
        return YahooProvider.intradayFromChart(chart, stepMs);
    }

    @Test
    void elUltimoPrecioSueltoEntraEnLaVelaEnCurso() {
        // BTC-USD en 5 minutos: 22:35, 22:40 y el precio de las 22:44:46.
        List<Candle> out = candles(M5, "1798065300,1798065600,1798065886", "47093.6,47087.4,47034.1", "47120.3,47087.4,47034.1",
                "47086.4,47050.5,47034.1", "47087.4,47060.2,47034.1", "185956352,3774464,0");

        assertThat(out).hasSize(2);
        assertThat(out.getLast()).isEqualTo(new Candle("2026-12-23T22:40Z", 47087.4, 47087.4, 47034.1, 47034.1, 3774464d));
    }

    @Test
    void elPrecioDelCierreEntraEnLaUltimaHoraYEnCincoMinutosSigueSiendoSuVela() {
        // SAN.MC: la subasta, a las 16:30 UTC.
        assertThat(candles(12 * M5, "1798041600,1798043400", "10.662,10.634", "10.664,10.634", "10.64,10.634", "10.656,10.634", "551050,0"))
                .containsExactly(new Candle("2026-12-23T16:00Z", 10.662, 10.664, 10.634, 10.634, 551050d));
        assertThat(candles(M5, "1798043100,1798043400", "10.648,10.634", "10.656,10.634", "10.646,10.634", "10.656,10.634", "114305,0"))
                .extracting(Candle::t).containsExactly("2026-12-23T16:25Z", "2026-12-23T16:30Z");
    }

    @Test
    void siLaVelaEnCursoAunNoEstaSeAbreASuHora() {
        assertThat(candles(M5, "1798065300,1798065886", "10,11", "10,11", "10,11", "10,11", "5,0"))
                .extracting(Candle::t).containsExactly("2026-12-23T22:35Z", "2026-12-23T22:40Z");
    }

    @Test
    void unaVelaDeVerdadADeshoraNoSeToca() {
        // Tras la pausa de mediodía de Hong Kong las velas de una hora empiezan a otra hora.
        assertThat(candles(12 * M5, "1798065000,1798070400", "10,11", "10,12", "10,11", "10,11.5", "5,7")).hasSize(2)
                .extracting(Candle::t).last().isEqualTo("2026-12-24T00:00Z");
    }
}

package com.cartera.service.market;

import com.cartera.dto.market.Candle;
import com.cartera.dto.market.CandlesResult;
import com.cartera.dto.market.Quote;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import java.io.ByteArrayInputStream;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPInputStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class DemoPayloadTest {

    @Test
    void encodesOncePerSnapshotWithAMatchingGzip() throws Exception {
        MarketService market = mock(MarketService.class);
        when(market.getQuotes(anyList())).thenReturn(Map.of("IBE.MC", new Quote("IBE.MC", "Iberdrola", "EUR", 17.1, 0.01,
                17.0, null, null, "EQUITY", "BME", "REGULAR", "2026-11-20T10:00:00Z", null, null, null, null, null, false, false)));
        when(market.getCandles(any(), any()))
                .thenReturn(new CandlesResult(List.of(new Candle("2026-11-20", 17, 17.2, 16.9, 17.1)), false));
        JsonMapper mapper = JsonMapper.builder().build();
        DemoPayload payload = new DemoPayload(new PublicMarketService(market), mapper);

        DemoPayload.Encoded full = payload.full();
        assertThat(payload.full()).isSameAs(full);
        try (GZIPInputStream in = new GZIPInputStream(new ByteArrayInputStream(full.gzip()))) {
            assertThat(in.readAllBytes()).isEqualTo(full.json());
        }
        assertThat(mapper.readTree(full.json()).get("candles").has("IBE.MC")).isTrue();

        DemoPayload.Encoded quotes = payload.quotes();
        assertThat(mapper.readTree(quotes.json()).get("quotes").has("IBE.MC")).isTrue();
        assertThat(mapper.readTree(quotes.json()).get("candles").isEmpty()).isTrue();
        verify(market, times(1)).getQuotes(PublicMarketService.DEMO_SNAPSHOT);
    }

    @Test
    void closesKeepOnlyDailyClosesWithDayGaps() {
        DemoPayload.Closes c = DemoPayload.compact(List.of(
                new Candle("2026-11-20", 17, 17.2, 16.9, 17.1),
                new Candle("2026-11-20T15:00Z", 17, 17.2, 16.9, 17.15),
                new Candle("2026-11-23", 17.1, 17.4, 17.0, 17.3),
                new Candle("2026-11-24", 17.3, 17.5, 17.2, 17.4)));
        assertThat(c.t0()).isEqualTo("2026-11-20");
        assertThat(c.d()).containsExactly(0, 3, 1);
        assertThat(c.c()).containsExactly(17.1, 17.3, 17.4);
        assertThat(DemoPayload.compact(List.of())).isNull();
    }

    /** Cinco años de velas de los 24 valores y el cambio: los cierres pesan una fracción de la respuesta completa. */
    @Test
    void closesWeighAFractionOfTheFullPayload() throws Exception {
        MarketService market = mock(MarketService.class);
        when(market.getQuotes(anyList())).thenReturn(Map.of());
        // Cada valor con su propio camino (si no, gzip comprime los 25 como si fueran uno).
        when(market.getCandles(any(), any())).thenAnswer(inv -> {
            java.util.Random random = new java.util.Random(inv.getArgument(0, String.class).hashCode());
            List<Candle> fiveYears = new java.util.ArrayList<>();
            double p = 10 + random.nextDouble() * 300;
            for (java.time.LocalDate d = java.time.LocalDate.of(2021, 12, 20); fiveYears.size() < 1260; d = d.plusDays(1)) {
                if (d.getDayOfWeek().getValue() >= 6) continue;
                p *= 1 + random.nextGaussian() / 100;
                double c = Math.round(p * 1000) / 1000.0, o = Math.round(p * (1 + random.nextGaussian() / 200) * 1000) / 1000.0;
                fiveYears.add(new Candle(d.toString(), o, Math.max(o, c) * 1.004, Math.min(o, c) * 0.996, c,
                        (double) (1_000_000 + random.nextInt(9_000_000))));
            }
            return new CandlesResult(fiveYears, false);
        });
        JsonMapper mapper = JsonMapper.builder().build();
        DemoPayload payload = new DemoPayload(new PublicMarketService(market), mapper);

        DemoPayload.Encoded full = payload.full();
        DemoPayload.Encoded closes = payload.closes();
        System.out.printf("Demo: completa %d KB (%d KB gzip); cierres %d KB (%d KB gzip)%n",
                full.json().length / 1024, full.gzip().length / 1024, closes.json().length / 1024, closes.gzip().length / 1024);
        assertThat(closes.json().length).isLessThan(full.json().length / 3);
        assertThat(closes.gzip().length).isLessThan(full.gzip().length / 2);
        assertThat(payload.closes()).isSameAs(closes);
        assertThat(mapper.readTree(closes.json()).get("closes").get("IBE.MC").get("c").size()).isEqualTo(1260);
    }
}

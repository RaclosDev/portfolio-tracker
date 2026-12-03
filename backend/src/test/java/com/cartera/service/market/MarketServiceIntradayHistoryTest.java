package com.cartera.service.market;

import com.cartera.dto.market.Candle;
import com.cartera.dto.market.CandlesResult;
import com.cartera.dto.market.IntradayInterval;
import com.cartera.repository.MarketCacheRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import tools.jackson.databind.json.JsonMapper;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** La historia intradía completa: la de la fuente, guardada un rato y, si la fuente falla, al menos las recientes. */
class MarketServiceIntradayHistoryTest {

    private final MarketDataProvider provider = mock(MarketDataProvider.class);

    @SuppressWarnings("unchecked")
    private final MarketService service = new MarketService(provider, mock(MarketCacheRepository.class),
            JsonMapper.builder().build(), mock(ObjectProvider.class), mock(OpenFigiClient.class), 60, 12);

    private static Candle bar(String t, double c) {
        return new Candle(t, c, c, c, c, null);
    }

    @Test
    void servesAllTheHistoryAndKeepsItCached() {
        List<Candle> all = List.of(bar("2023-01-03T14:30Z", 10), bar("2026-12-02T20:30Z", 20));
        when(provider.getAllIntradayCandles("AAPL", IntradayInterval.H1)).thenReturn(all);

        CandlesResult first = service.getAllIntradayCandles("AAPL", IntradayInterval.H1);
        CandlesResult again = service.getAllIntradayCandles("AAPL", IntradayInterval.H1);

        assertThat(first.candles()).isEqualTo(all);
        assertThat(first.stale()).isFalse();
        assertThat(again.candles()).isEqualTo(all);
        verify(provider, times(1)).getAllIntradayCandles("AAPL", IntradayInterval.H1);
    }

    @Test
    void eachIntervalHasItsOwnHistory() {
        when(provider.getAllIntradayCandles("AAPL", IntradayInterval.H1)).thenReturn(List.of(bar("2023-01-03T14:30Z", 1)));
        when(provider.getAllIntradayCandles("AAPL", IntradayInterval.H4)).thenReturn(List.of(bar("2016-01-04T14:30Z", 4)));

        assertThat(service.getAllIntradayCandles("AAPL", IntradayInterval.H1).candles().getFirst().t()).startsWith("2023");
        assertThat(service.getAllIntradayCandles("AAPL", IntradayInterval.H4).candles().getFirst().t()).startsWith("2016");
    }

    @Test
    void withoutTheSourceItFallsBackToTheRecentCandles() {
        List<Candle> recent = List.of(bar("2026-12-02T20:30Z", 20));
        when(provider.getAllIntradayCandles("AAPL", IntradayInterval.H1)).thenThrow(new MarketSourceException("caída"));
        when(provider.getIntradayCandles("AAPL", IntradayInterval.H1)).thenReturn(recent);

        CandlesResult out = service.getAllIntradayCandles("AAPL", IntradayInterval.H1);

        assertThat(out.candles()).isEqualTo(recent);
        assertThat(out.stale()).isTrue();
    }
}

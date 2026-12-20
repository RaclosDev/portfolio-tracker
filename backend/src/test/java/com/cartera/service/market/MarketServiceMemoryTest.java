package com.cartera.service.market;

import com.cartera.dto.market.Candle;
import com.cartera.dto.market.DailyHistory;
import com.cartera.dto.market.PricePoint;
import com.cartera.repository.MarketCacheRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import tools.jackson.databind.json.JsonMapper;

import java.time.LocalDate;
import java.util.Collections;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** La caché en memoria se mide en puntos guardados, no en entradas: muchas listas largas no llenan el heap. */
class MarketServiceMemoryTest {

    private final MarketDataProvider provider = mock(MarketDataProvider.class);

    @SuppressWarnings("unchecked")
    private final MarketService service = new MarketService(provider, mock(MarketCacheRepository.class),
            JsonMapper.builder().build(), mock(ObjectProvider.class), mock(OpenFigiClient.class), 60, 12);

    @Test
    void aListWeighsItsPoints() {
        assertThat(MarketService.weight(null)).isEqualTo(1);
        assertThat(MarketService.weight("una cotización")).isEqualTo(1);
        assertThat(MarketService.weight(List.of(1, 2, 3))).isEqualTo(4);
        assertThat(MarketService.weight(new DailyHistory("EUR", List.of(new PricePoint("2026-12-01", 1)))))
                .isEqualTo(2);
    }

    @Test
    void manyLongHistoriesStayUnderTheLimit() {
        List<Candle> long50Years = Collections.nCopies(12_000, new Candle("2026-12-01", 1, 1, 1, 1, null));
        when(provider.getCandles(anyString(), any(LocalDate.class))).thenReturn(long50Years);

        for (int i = 0; i < 100; i++) service.getAllCandles("SYM" + i);

        assertThat(service.memPoints()).isPositive().isLessThanOrEqualTo(MarketService.MEM_MAX_POINTS);
    }
}

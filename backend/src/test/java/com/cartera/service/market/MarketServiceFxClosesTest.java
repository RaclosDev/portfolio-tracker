package com.cartera.service.market;

import com.cartera.dto.market.DailyHistory;
import com.cartera.dto.market.PricePoint;
import com.cartera.repository.MarketCacheRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import tools.jackson.databind.json.JsonMapper;

import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** El cambio de muchos días con una sola consulta: festivos, el último cierre; sin cierre cercano, nada. */
class MarketServiceFxClosesTest {

    private final MarketDataProvider provider = mock(MarketDataProvider.class);

    @SuppressWarnings("unchecked")
    private final MarketService service = new MarketService(provider, mock(MarketCacheRepository.class),
            JsonMapper.builder().build(), mock(ObjectProvider.class), mock(OpenFigiClient.class), 60, 12);

    @Test
    void weekendsTakeTheLastCloseAndDaysWithoutDataAreMissing() {
        when(provider.getDailyHistory(eq("EURUSD=X"), any())).thenReturn(new DailyHistory("USD",
                List.of(new PricePoint("2025-03-13", 1.08), new PricePoint("2025-03-14", 1.0885), new PricePoint("2025-05-14", 1.12))));

        var closes = service.getFxCloses("EUR", "USD", List.of(LocalDate.of(2025, 3, 16), LocalDate.of(2025, 3, 13),
                LocalDate.of(2025, 4, 14), LocalDate.of(2025, 1, 2), LocalDate.of(2025, 5, 14)), LocalDate.of(2026, 1, 1));

        assertThat(closes).containsOnlyKeys("2025-03-16", "2025-03-13", "2025-05-14")
                .containsEntry("2025-03-16", 1.0885).containsEntry("2025-03-13", 1.08);
        verify(provider, times(1)).getDailyHistory(eq("EURUSD=X"), any());
    }
}

package com.cartera.controller;

import com.cartera.exception.ApiException;
import com.cartera.service.SettingsService;
import com.cartera.service.market.MarketService;
import com.cartera.service.market.composition.CompositionService;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** {@code GET /api/market/fx?date=…}: una fecha con buena forma pero imposible es un 400, no un 500. */
class MarketFxDateTest {

    private final MarketService market = mock(MarketService.class);
    private final MarketController controller = new MarketController(market, mock(SettingsService.class), mock(CompositionService.class));

    @Test
    void anImpossibleDayIsABadRequest() {
        ApiException error = catchThrowableOfType(ApiException.class, () -> controller.fx(null, "USD", "2026-02-31", "EUR"));

        assertThat(error.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(error).hasMessageContaining("date");
        verifyNoInteractions(market);
    }

    @Test
    void aRealPastDayAsksForThatClose() {
        when(market.getFxRates(eq("EUR"), eq(List.of("USD")), eq(LocalDate.of(2020, 2, 27)), any()))
                .thenReturn(Map.of("EUR", 1.0, "USD", 1.05));

        assertThat(controller.fx(null, "USD", "2020-02-27", "EUR")).containsEntry("USD", 1.05);
    }

    @Test
    void aFailingSourceIsAnErrorToRetryAndNotAMissingRate() {
        when(market.getFxRates(eq("EUR"), eq(List.of("USD")), eq(LocalDate.of(2020, 2, 27)), any())).thenAnswer(i -> {
            i.<java.util.Set<String>>getArgument(3).add("USD");
            return Map.of("EUR", 1.0);
        });

        assertThat(catchThrowableOfType(ApiException.class, () -> controller.fx(null, "USD", "2020-02-27", "EUR")).getStatus())
                .isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
    }

    @Test
    void manyDaysAreOneRequestAndFutureOnesAreLeftOut() {
        LocalDate day = LocalDate.of(2025, 3, 14);
        when(market.getFxCloses(eq("EUR"), eq("USD"), eq(List.of(day)), any())).thenReturn(Map.of("2025-03-14", 1.0885));

        assertThat(controller.fxDays("USD", "2025-03-14,2025-03-14,2999-01-01")).containsExactly(Map.entry("2025-03-14", 1.0885));
        assertThat(catchThrowableOfType(ApiException.class, () -> controller.fxDays("USD", "2025-02-31")).getStatus())
                .isEqualTo(HttpStatus.BAD_REQUEST);
    }
}

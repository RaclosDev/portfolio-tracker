package com.cartera.service.portfolio;

import com.cartera.dto.market.AnalystTargets;
import com.cartera.dto.market.Dividend;
import com.cartera.dto.market.DividendsResult;
import com.cartera.model.Instrument;
import com.cartera.model.Operation;
import com.cartera.model.OperationType;
import com.cartera.repository.InstrumentRepository;
import com.cartera.repository.OperationRepository;
import com.cartera.service.market.MarketService;
import com.cartera.service.market.composition.CompositionService;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Los dividendos que recibe la web para prever cobros: solo de lo que sigue en cartera y solo los recientes. */
class PortfolioDividendsTest {

    private final OperationRepository operations = mock(OperationRepository.class);
    private final InstrumentRepository instruments = mock(InstrumentRepository.class);
    private final MarketService market = mock(MarketService.class);
    private final PortfolioService service = new PortfolioService(operations, instruments, market, mock(CompositionService.class));
    private final UUID user = UUID.randomUUID();

    @Test
    void onlyOpenHoldingsAndRecentDividends() {
        LocalDate today = LocalDate.now();
        when(operations.findAllOrdered(user)).thenReturn(List.of(
                op(1, "SAN", OperationType.BUY), op(2, "OLD", OperationType.BUY), op(3, "OLD", OperationType.SELL)));
        when(instruments.findByUserIdOrderByTicker(user)).thenReturn(List.of(instrument("OLD"), instrument("SAN")));
        String recent = today.minusMonths(6).toString();
        when(market.getDividends("SAN.MC")).thenReturn(new DividendsResult(
                List.of(new Dividend(today.minusYears(5).toString(), 1), new Dividend(recent, 0.1)), false));
        String next = today.plusDays(20).toString();
        when(market.getTargets(anyList(), anyBoolean())).thenReturn(Map.of("SAN.MC",
                new AnalystTargets(null, null, null, null, null, null, null, null, next, null, null, null, null)));

        var out = service.dividends(user);

        assertThat(out).containsOnlyKeys("SAN");
        assertThat(out.get("SAN").dividends()).containsExactly(new Dividend(recent, 0.1));
        assertThat(out.get("SAN").exDividend()).isEqualTo(next);
        verify(market, never()).getDividends("OLD.MC");
    }

    private static Instrument instrument(String ticker) {
        Instrument i = new Instrument(UUID.randomUUID(), ticker);
        i.setSymbol(ticker + ".MC");
        i.setCurrency("EUR");
        return i;
    }

    private static Operation op(long id, String ticker, OperationType type) {
        Operation o = new Operation();
        o.setId(id);
        o.setDate(LocalDate.parse("2026-01-0" + id));
        o.setTicker(ticker);
        o.setType(type);
        o.setShares(10.0);
        o.setAmountEur(100.0);
        return o;
    }
}

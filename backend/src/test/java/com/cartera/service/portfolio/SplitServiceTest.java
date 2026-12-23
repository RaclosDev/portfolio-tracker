package com.cartera.service.portfolio;

import com.cartera.dto.market.DailyHistoryResult;
import com.cartera.dto.market.PriceJump;
import com.cartera.dto.market.PricePoint;
import com.cartera.dto.market.Split;
import com.cartera.dto.portfolio.PortfolioDtos.PendingSplit;
import com.cartera.model.Instrument;
import com.cartera.model.Operation;
import com.cartera.model.OperationType;
import com.cartera.repository.InstrumentRepository;
import com.cartera.repository.OperationRepository;
import com.cartera.repository.WatchItemRepository;
import com.cartera.service.market.FinancialHubProvider;
import com.cartera.service.market.MarketService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Splits que faltan en el registro: los que publica la fuente y los que solo se ven en el precio. */
class SplitServiceTest {

    private static final String OLD = "ES0142090317";
    private static final String NEW = "ES0142090077";

    private final OperationRepository operations = mock(OperationRepository.class);
    private final InstrumentRepository instruments = mock(InstrumentRepository.class);
    private final WatchItemRepository watchItems = mock(WatchItemRepository.class);
    private final MarketService market = mock(MarketService.class);
    private final FinancialHubProvider hub = mock(FinancialHubProvider.class);
    private final SplitService service = new SplitService(operations, instruments, watchItems, market, hub,
            new TransactionTemplate(mock(PlatformTransactionManager.class)));
    private final UUID user = UUID.randomUUID();
    private final LocalDate today = LocalDate.now(ZoneId.of("Europe/Madrid"));

    @BeforeEach
    void ohla() {
        Instrument i = new Instrument(user, "OHLA");
        i.setSymbol("OHLA.MC");
        i.setIsin(OLD);
        i.setCurrency("EUR");
        when(instruments.findByUserIdOrderByTicker(user)).thenReturn(List.of(i));
        when(market.getSplits(anyString(), any())).thenReturn(List.of());
        closes(0.4, 0.41, 0.412, 4.14, 4.05);
    }

    @Test
    void aReverseSplitNobodyPublishesIsSeenInTheCloses() {
        registry(buy(today.minusDays(60)));

        assertThat(service.pending(user)).containsExactly(new PendingSplit("OHLA", today.minusDays(1).toString(), 0.1));
    }

    /** Los cierres se guardan por año de inicio: pedirlos desde otra fecha que la gráfica los descargaba dos veces. */
    @Test
    void closesAreAskedFromTheSameDateAsTheChart() {
        registry(buy(today.minusDays(60)));
        assertThat(SplitService.historyStart(operations.findAllOrdered(user))).isEqualTo(today.minusDays(61));
        registry(buy(today.minusYears(3)), buy(today.minusDays(60)));
        assertThat(SplitService.historyStart(operations.findAllOrdered(user))).isEqualTo(today.minusYears(1).minusDays(1));
    }

    @Test
    void theDayThePriceJumpedLiveIsTheRealDate() {
        registry(buy(today.minusDays(60)));
        when(market.recentJump("OHLA.MC")).thenReturn(new PriceJump(0.396, 4.0, Instant.now(), null, Instant.now()));

        assertThat(service.pending(user)).containsExactly(new PendingSplit("OHLA", today.toString(), 0.1));
    }

    @Test
    void onceAppliedItIsNotProposedAgainAndTheNewIsinIsSaved() {
        Operation split = op(2, today, OperationType.SPLIT);
        split.setSplitRatio(0.1);
        registry(buy(today.minusDays(60)), split);
        when(hub.isinOf("OHLA.MC")).thenReturn(NEW);

        assertThat(service.pending(user)).isEmpty();
        verify(instruments).renewIsin(eq(user), eq(OLD), eq(NEW), any());
        verify(watchItems).renewIsin(user, "OHLA.MC", OLD, NEW);
    }

    @Test
    void withoutASplitTheIsinIsLeftAlone() {
        registry(buy(today.minusDays(60)));
        service.pending(user);
        verify(hub, never()).isinOf(anyString());
    }

    @Test
    void sharesBoughtAfterTheSplitAreAlreadyNew() {
        registry(buy(today));
        assertThat(service.pending(user)).isEmpty();
    }

    @Test
    void aPublishedSplitWinsAndScripDividendsAreIgnored() {
        registry(buy(today.minusDays(60)));
        closes(10, 10, 10, 10, 10);
        when(market.getSplits(eq("OHLA.MC"), any())).thenReturn(List.of(
                new Split(today.minusDays(5).toString(), 2), new Split(today.minusDays(3).toString(), 1.02)));

        assertThat(service.pending(user)).containsExactly(new PendingSplit("OHLA", today.minusDays(5).toString(), 2));
    }

    @Test
    void aCrashOrAWrongCloseIsNotASplit() {
        registry(buy(today.minusDays(60)));
        closes(10, 10, 10, 2, 2);
        assertThat(service.pending(user)).isEmpty();
        closes(1, 1, 10, 1, 1);
        assertThat(service.pending(user)).isEmpty();
    }

    /** Un cierre por día, el último hoy. */
    private void closes(double... values) {
        List<PricePoint> points = new ArrayList<>();
        for (int i = 0; i < values.length; i++) points.add(new PricePoint(today.minusDays(values.length - 1L - i).toString(), values[i]));
        when(market.getDailyHistorySaved(eq("OHLA.MC"), any())).thenReturn(new DailyHistoryResult("EUR", points, false));
    }

    private void registry(Operation... ops) {
        when(operations.findAllOrdered(user)).thenReturn(List.of(ops));
    }

    private Operation buy(LocalDate date) {
        Operation o = op(1, date, OperationType.BUY);
        o.setShares(1000.0);
        o.setAmountEur(400.0);
        return o;
    }

    private Operation op(long id, LocalDate date, OperationType type) {
        Operation o = new Operation();
        o.setId(id);
        o.setUserId(user);
        o.setDate(date);
        o.setTicker("OHLA");
        o.setType(type);
        return o;
    }
}

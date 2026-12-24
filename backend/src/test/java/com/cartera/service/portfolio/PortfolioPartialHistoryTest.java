package com.cartera.service.portfolio;

import com.cartera.dto.market.DailyHistoryResult;
import com.cartera.dto.market.PricePoint;
import com.cartera.model.Instrument;
import com.cartera.model.Operation;
import com.cartera.model.OperationType;
import com.cartera.repository.InstrumentRepository;
import com.cartera.repository.OperationRepository;
import com.cartera.service.market.MarketService;
import com.cartera.service.market.composition.CompositionService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** El histórico «parcial» de Evolución: solo cuando falta algo de verdad, y apartando la posición entera (por ISIN). */
class PortfolioPartialHistoryTest {

    private static final String SAN = "ES0113900J37";
    private static final LocalDate FROM = LocalDate.parse("2026-06-01");
    private static final LocalDate TO = LocalDate.parse("2026-06-30");

    private final OperationRepository operations = mock(OperationRepository.class);
    private final InstrumentRepository instruments = mock(InstrumentRepository.class);
    private final MarketService market = mock(MarketService.class);
    private final PortfolioService service = new PortfolioService(operations, instruments, market, mock(CompositionService.class));
    private final UUID user = UUID.randomUUID();

    @BeforeEach
    void ledger() {
        when(operations.findAllOrdered(user)).thenReturn(List.of(
                op(1, "2026-01-05", "SAN.XX", OperationType.BUY, 100, 900), op(2, "2026-01-05", "KO", OperationType.BUY, 10, 90),
                op(3, "2026-02-05", "SAN", OperationType.BUY, 50, 450), op(4, "2026-06-10", "SAN", OperationType.SELL, 120, 1200)));
    }

    @Test
    void anotherListingWithoutPricesIsNotPartial() {
        prices(Set.of("KO", "SAN.MC"));
        for (String symbol : new String[]{null, "SAN.XX"}) {
            when(instruments.findByUserIdOrderByTicker(user)).thenReturn(List.of(
                    instrument("KO", "KO", null), instrument("SAN", "SAN.MC", SAN), instrument("SAN.XX", symbol, SAN)));

            var h = service.history(user, FROM, TO, null);

            assertThat(h.missing()).isEmpty();
            assertThat(h.available()).isNull();
            assertThat(h.points().getFirst().valueEur()).isEqualTo(1600);
            assertThat(h.points().getLast().valueEur()).isEqualTo(400);
        }
    }

    @Test
    void aPositionWithoutPricesLeavesWithAllItsListings() {
        prices(Set.of("KO"));
        when(instruments.findByUserIdOrderByTicker(user)).thenReturn(List.of(
                instrument("KO", "KO", null), instrument("SAN", "SAN.MC", SAN), instrument("SAN.XX", null, SAN)));

        var h = service.history(user, FROM, TO, null);

        assertThat(h.missing()).contains("SAN");
        assertThat(h.available().included()).isEqualTo(1);
        assertThat(h.available().excluded()).extracting("ticker").containsExactly("SAN");
        assertThat(h.available().points()).allSatisfy(p -> {
            assertThat(p.missing()).isEmpty();
            assertThat(p.valueEur()).isEqualTo(100);
            assertThat(p.salesEur()).isZero();
        });
    }

    @Test
    void aSingleTickerWithoutPricesIsStillPartial() {
        prices(Set.of("SAN.MC"));
        when(instruments.findByUserIdOrderByTicker(user)).thenReturn(List.of(
                instrument("KO", "KO", null), instrument("SAN", "SAN.MC", SAN), instrument("SAN.XX", null, SAN)));

        var h = service.history(user, FROM, TO, null);

        assertThat(h.available().included()).isEqualTo(1);
        assertThat(h.available().excluded()).extracting("ticker").containsExactly("KO");
        assertThat(h.available().points().getLast().valueEur()).isEqualTo(300);
        assertThat(h.available().points().getLast().salesEur()).isEqualTo(1200);
    }

    /** Diez euros cada día para esos símbolos; de los demás no hay histórico. */
    private void prices(Set<String> known) {
        List<PricePoint> points = new ArrayList<>();
        for (LocalDate d = FROM.minusDays(10); !d.isAfter(TO); d = d.plusDays(1)) points.add(new PricePoint(d.toString(), 10));
        when(market.getDailyHistorySaved(anyString(), any())).thenAnswer(q -> known.contains(q.<String>getArgument(0))
                ? new DailyHistoryResult("EUR", points, false) : new DailyHistoryResult(null, List.of(), false));
    }

    private static Instrument instrument(String ticker, String symbol, String isin) {
        Instrument i = new Instrument(UUID.randomUUID(), ticker);
        i.setSymbol(symbol);
        i.setIsin(isin);
        i.setCurrency("EUR");
        return i;
    }

    private static Operation op(long id, String date, String ticker, OperationType type, double shares, double eur) {
        Operation o = new Operation();
        o.setId(id);
        o.setDate(LocalDate.parse(date));
        o.setTicker(ticker);
        o.setType(type);
        o.setShares(shares);
        o.setAmountEur(eur);
        return o;
    }
}

package com.cartera.service.portfolio;

import com.cartera.dto.market.Quote;
import com.cartera.dto.portfolio.PortfolioDtos.WidgetSummary;
import com.cartera.model.Instrument;
import com.cartera.model.Operation;
import com.cartera.model.OperationType;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

/** El widget enseña las mismas cifras que el Resumen de la web. */
class WidgetCalculatorTest {

    private static final LocalDate TODAY = LocalDate.parse("2026-12-22");
    private long nextId = 1;

    @Test
    void sumsTheValueInEurosAndTheChangeSinceThePreviousClose() {
        WidgetSummary s = compute(List.of(op("2025-01-10", "SAN", OperationType.BUY, 100, 500), op("2025-01-10", "KO", OperationType.BUY, 10, 400)),
                Map.of("SAN", quote("EUR", 10, 9.5, "2026-12-22T12:00:00Z"), "KO", quote("USD", 60, 62.5, "2026-12-22T12:00:00Z")));
        assertThat(s.valueEur()).isEqualTo(1480);
        assertThat(s.changeEur()).isEqualTo(30);
        assertThat(s.changePct()).isCloseTo(30.0 / 1450, within(1e-9));
        assertThat(s.today()).isTrue();
    }

    @Test
    void whatWasBoughtInTheSessionCountsFromItsCost() {
        WidgetSummary s = compute(List.of(op("2025-01-10", "SAN", OperationType.BUY, 100, 500), op("2026-12-22", "SAN", OperationType.BUY, 50, 490)),
                Map.of("SAN", quote("EUR", 10, 9.5, "2026-12-22T12:00:00Z")));
        assertThat(s.changeEur()).isEqualTo(60);
    }

    @Test
    void aFridayPriceIsNotTodays() {
        WidgetSummary s = compute(List.of(op("2025-01-10", "SAN", OperationType.BUY, 100, 500), op("2026-12-21", "SAN", OperationType.BUY, 50, 490)),
                Map.of("SAN", quote("EUR", 10, 9.5, "2026-12-18T16:35:00Z")));
        assertThat(s.today()).isFalse();
        assertThat(s.changeEur()).isEqualTo(50);
        assertThat(s.valueEur()).isEqualTo(1500);
    }

    @Test
    void itIsOnlyTodaysWhenEverythingThatMovesIs() {
        List<Operation> ops = List.of(op("2025-01-10", "SAN", OperationType.BUY, 100, 500), op("2025-01-10", "KO", OperationType.BUY, 10, 400));
        Quote san = quote("EUR", 10, 9.5, "2026-12-22T09:00:00Z");
        // A las diez de la mañana, lo de EE. UU. es de la sesión de ayer: las cifras no cambian, la palabra sí.
        WidgetSummary s = compute(ops, Map.of("SAN", san, "KO", quote("USD", 60, 62.5, "2026-12-21T21:00:00Z")));
        assertThat(s.changeEur()).isEqualTo(30);
        assertThat(s.today()).isFalse();
        assertThat(compute(ops, Map.of("SAN", san, "KO", quote("USD", 60, 62.5, "2026-12-22T15:00:00Z"))).today()).isTrue();
    }

    @Test
    void whatIsLeftIsTheLastThingBought() {
        // Dos compras de hoy, a 10 y a 12, y una venta de diez: quedan las de 12 (FIFO), que valen 13. Antes salía +30.
        WidgetSummary s = compute(List.of(op("2026-12-22", "SAN", OperationType.BUY, 10, 100), op("2026-12-22", "SAN", OperationType.BUY, 10, 120),
                op("2026-12-22", "SAN", OperationType.SELL, 10, 125)), Map.of("SAN", quote("EUR", 13, 9.5, "2026-12-22T12:00:00Z")));
        assertThat(s.changeEur()).isEqualTo(10);
    }

    @Test
    void aSplitAfterThePurchaseScalesItsShares() {
        // Con «orden del día» la compra va antes que el split: diez a 20 € son veinte a 10 €. A 11 € son +20 €.
        Operation buy = op("2026-12-22", "SAN", OperationType.BUY, 10, 200);
        buy.setDayOrder(1);
        Operation split = op("2026-12-22", "SAN", OperationType.SPLIT, 0, 0);
        split.setDayOrder(2);
        split.setSplitRatio(2.0);
        WidgetSummary s = compute(List.of(buy, split), Map.of("SAN", quote("EUR", 11, 9.5, "2026-12-22T12:00:00Z")));
        assertThat(s.changeEur()).isEqualTo(20);
    }

    @Test
    void withoutAPriceThereIsNoPartialTotal() {
        WidgetSummary s = compute(List.of(op("2025-01-10", "SAN", OperationType.BUY, 100, 500), op("2025-01-10", "KO", OperationType.BUY, 10, 400)),
                Map.of("SAN", quote("EUR", 10, 9.5, null)));
        assertThat(s.valueEur()).isNull();
        assertThat(s.changeEur()).isNull();
    }

    private WidgetSummary compute(List<Operation> ops, Map<String, Quote> quotes) {
        List<Instrument> held = ops.stream().map(Operation::getTicker).distinct().map(t -> {
            Instrument i = new Instrument(UUID.randomUUID(), t);
            i.setSymbol(t);
            return i;
        }).toList();
        List<Ledger.Position> open = Ledger.compute(ops, held).positions();
        return WidgetCalculator.compute(open, ops, held, quotes, Map.of("USD", 1.25), TODAY, "ahora");
    }

    private static Quote quote(String currency, double price, double previous, String time) {
        return new Quote("X", "X", currency, price, null, previous, null, null, "EQUITY", null, null, "2026-12-22T12:00:00Z",
                null, null, null, time, null, false, false);
    }

    private Operation op(String date, String ticker, OperationType type, double shares, double amount) {
        Operation o = new Operation();
        o.setId(nextId++);
        o.setDate(LocalDate.parse(date));
        o.setTicker(ticker);
        o.setType(type);
        o.setShares(shares);
        o.setAmountEur(amount);
        return o;
    }
}

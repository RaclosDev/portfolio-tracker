package com.cartera.service.portfolio;

import com.cartera.dto.market.DailyHistoryResult;
import com.cartera.dto.market.PricePoint;
import com.cartera.dto.portfolio.PortfolioDtos.HistoryPoint;
import com.cartera.model.Instrument;
import com.cartera.model.Operation;
import com.cartera.model.OperationType;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class PortfolioHistoryCalculatorTest {

    private static final UUID USER = UUID.randomUUID();
    private static long nextId = 1;

    private static Instrument instrument(String ticker, String symbol, String isin) {
        Instrument i = new Instrument(USER, ticker);
        i.setSymbol(symbol);
        i.setIsin(isin);
        i.setCurrency("EUR");
        return i;
    }

    private static Operation op(String date, String ticker, OperationType type, Double shares, Double splitRatio) {
        Operation o = new Operation();
        o.setId(nextId++);
        o.setUserId(USER);
        o.setDate(LocalDate.parse(date));
        o.setTicker(ticker);
        o.setType(type);
        o.setShares(shares);
        o.setSplitRatio(splitRatio);
        return o;
    }

    /** Un cierre por día entre las dos fechas, todos al mismo precio. */
    private static List<PricePoint> flat(String from, String to, double close) {
        List<PricePoint> out = new ArrayList<>();
        for (LocalDate d = LocalDate.parse(from); !d.isAfter(LocalDate.parse(to)); d = d.plusDays(1)) {
            out.add(new PricePoint(d.toString(), close));
        }
        return out;
    }

    private static HistoryPoint at(List<HistoryPoint> points, String date) {
        return points.stream().filter(p -> p.date().equals(date)).findFirst().orElseThrow();
    }

    @Test
    void aSplitDoesNotMakeTheCurveJumpBecauseClosesAreAlreadyAdjusted() {
        Instrument nvda = instrument("NVDA", "NVDA", null);
        // 10 acciones antes del split 10:1; los cierres ya vienen en la escala de hoy (110 antes, 110 después).
        List<Operation> ops = List.of(
                op("2024-06-01", "NVDA", OperationType.BUY, 10d, null),
                op("2024-06-10", "NVDA", OperationType.SPLIT, null, 10d));
        Map<String, DailyHistoryResult> prices = Map.of("NVDA",
                new DailyHistoryResult("EUR", flat("2024-05-30", "2024-06-14", 110), false));

        List<HistoryPoint> points = PortfolioHistoryCalculator.compute(ops, List.of(nvda), prices, Map.of(),
                LocalDate.parse("2024-06-03"), LocalDate.parse("2024-06-14"));

        // Antes y después del split el valor es el mismo: 10 acciones de entonces = 100 de hoy, a 110 € cada una.
        assertThat(at(points, "2024-06-05").valueEur()).isEqualTo(11_000d);
        assertThat(at(points, "2024-06-09").valueEur()).isEqualTo(11_000d);
        assertThat(at(points, "2024-06-10").valueEur()).isEqualTo(11_000d);
        assertThat(at(points, "2024-06-14").valueEur()).isEqualTo(11_000d);
        assertThat(points).allSatisfy(p -> assertThat(p.missing()).isEmpty());
    }

    @Test
    void sellingAfterASplitUsesTodaysScaleOnBothSides() {
        Instrument x = instrument("X", "X", null);
        List<Operation> ops = List.of(
                op("2024-06-01", "X", OperationType.BUY, 10d, null),
                op("2024-06-10", "X", OperationType.SPLIT, null, 2d),
                op("2024-06-12", "X", OperationType.SELL, 5d, null));
        Map<String, DailyHistoryResult> prices = Map.of("X",
                new DailyHistoryResult("EUR", flat("2024-05-30", "2024-06-14", 50), false));

        List<HistoryPoint> points = PortfolioHistoryCalculator.compute(ops, List.of(x), prices, Map.of(),
                LocalDate.parse("2024-06-03"), LocalDate.parse("2024-06-14"));

        assertThat(at(points, "2024-06-05").valueEur()).isEqualTo(1_000d); // 10 × 2 × 50
        assertThat(at(points, "2024-06-11").valueEur()).isEqualTo(1_000d); // 20 × 50
        assertThat(at(points, "2024-06-13").valueEur()).isEqualTo(750d);   // 15 × 50
    }

    @Test
    void sharesBoughtWithOneTickerAndSoldWithAnotherOfTheSameIsinAreOnePosition() {
        String isin = "IE00B4L5Y983";
        // Mismo ETF en dos bolsas: el que tiene símbolo de cotización es el canónico.
        Instrument a = instrument("IWDA", "IWDA.AS", isin);
        Instrument b = instrument("EUNL", null, isin);
        List<Operation> ops = List.of(
                op("2024-06-01", "EUNL", OperationType.BUY, 10d, null),
                op("2024-06-12", "IWDA", OperationType.SELL, 4d, null));
        Map<String, DailyHistoryResult> prices = Map.of("IWDA.AS",
                new DailyHistoryResult("EUR", flat("2024-05-30", "2024-06-14", 100), false));

        List<HistoryPoint> points = PortfolioHistoryCalculator.compute(ops, List.of(a, b), prices, Map.of(),
                LocalDate.parse("2024-06-03"), LocalDate.parse("2024-06-14"));

        assertThat(at(points, "2024-06-05").valueEur()).isEqualTo(1_000d);
        assertThat(at(points, "2024-06-13").valueEur()).isEqualTo(600d);
        assertThat(points).allSatisfy(p -> assertThat(p.missing()).isEmpty());
    }

    @Test
    void aSplitTheSourceOnlyAdjustedForTheLastDaysDoesNotSinkThePast() {
        // OHLA, 10 por 1 el 22 de diciembre: la fuente solo corrigió los cierres desde el 14.
        Instrument ohla = instrument("OHLA", "OHLA.MC", null);
        List<Operation> ops = List.of(
                op("2026-11-01", "OHLA", OperationType.BUY, 1000d, null),
                op("2026-12-22", "OHLA", OperationType.SPLIT, null, 0.1));
        List<PricePoint> closes = new ArrayList<>(flat("2026-11-20", "2026-12-13", 0.4));
        closes.addAll(flat("2026-12-14", "2026-12-22", 4));

        List<HistoryPoint> points = PortfolioHistoryCalculator.compute(ops, List.of(ohla),
                Map.of("OHLA.MC", new DailyHistoryResult("EUR", closes, false)), Map.of(),
                LocalDate.parse("2026-12-01"), LocalDate.parse("2026-12-22"));

        assertThat(points).allSatisfy(p -> assertThat(p.valueEur()).isEqualTo(400d));
    }

    @Test
    void aTransferOnItsWayKeepsItsValueAndIsNotAResult() {
        // Sale el 30 de diciembre y entra el 2 de enero: ni caída, ni venta, ni compra a caballo del año.
        Operation buy = op("2025-12-01", "A", OperationType.BUY, 10d, null);
        Operation out = op("2025-12-30", "A", OperationType.TRANSFER_OUT, 10d, null);
        Operation in = op("2026-01-02", "B", OperationType.TRANSFER_IN, 20d, null);
        out.setTransferRef("t1");
        in.setTransferRef("t1");
        out.setAmountEur(1_000d);
        in.setAmountEur(1_000d);

        List<HistoryPoint> points = PortfolioHistoryCalculator.compute(List.of(buy, out, in), List.of(instrument("A", "A", null), instrument("B", "B", null)),
                Map.of("A", new DailyHistoryResult("EUR", flat("2025-12-01", "2026-01-05", 100), false),
                        "B", new DailyHistoryResult("EUR", flat("2025-12-01", "2026-01-05", 50), false)), Map.of(),
                LocalDate.parse("2025-12-20"), LocalDate.parse("2026-01-05"));

        assertThat(points).allSatisfy(p -> {
            assertThat(p.valueEur()).isEqualTo(1_000d);
            assertThat(p.resultEur()).isZero();
            assertThat(p.purchasesEur() + p.salesEur()).isZero();
        });
    }

    @Test
    void whatIsSoldOnTheLastDayOfTheYearCountsInThatYear() {
        Operation buy = op("2025-12-01", "A", OperationType.BUY, 10d, null);
        Operation last = op("2025-12-31", "A", OperationType.SELL, 4d, null);
        last.setAmountEur(400d);
        Operation first = op("2026-01-01", "A", OperationType.SELL, 2d, null);
        first.setAmountEur(200d);
        Map<String, DailyHistoryResult> prices = Map.of("A", new DailyHistoryResult("EUR", flat("2025-12-01", "2026-01-05", 100), false));

        for (String[] year : new String[][] {{"2025-12-10", "2025-12-31", "400"}, {"2026-01-01", "2026-01-05", "200"}}) {
            HistoryPoint end = PortfolioHistoryCalculator.compute(List.of(buy, last, first), List.of(instrument("A", "A", null)), prices, Map.of(),
                    LocalDate.parse(year[0]), LocalDate.parse(year[1])).getLast();
            assertThat(end.salesEur()).isEqualTo(Double.parseDouble(year[2]));
            assertThat(end.resultEur()).isZero();
        }
    }

    @Test
    void aTransferWhoseOtherHalfIsLeftOutCountsAsMoneyInOrOut() {
        Instrument a = instrument("A", "A", null);
        Operation buy = op("2026-01-05", "A", OperationType.BUY, 10d, null);
        Operation out = op("2026-02-05", "A", OperationType.TRANSFER_OUT, 4d, null);
        out.setTransferRef("t1");
        out.setAmountEur(400d);

        HistoryPoint end = PortfolioHistoryCalculator.compute(List.of(buy, out), List.of(a),
                Map.of("A", new DailyHistoryResult("EUR", flat("2026-01-25", "2026-02-10", 100), false)), Map.of(),
                LocalDate.parse("2026-02-01"), LocalDate.parse("2026-02-10"), Set.of("t1")).getLast();

        assertThat(end.valueEur()).isEqualTo(600d);
        assertThat(end.salesEur()).isEqualTo(400d);
        assertThat(end.resultEur()).isZero();
    }
}

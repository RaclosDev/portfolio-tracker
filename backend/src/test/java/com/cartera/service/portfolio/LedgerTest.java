package com.cartera.service.portfolio;

import com.cartera.dto.market.Quote;
import com.cartera.model.Instrument;
import com.cartera.model.Operation;
import com.cartera.model.OperationType;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** Auditoría del 20-dic, segunda tanda: el tipo guardado en el servidor (C3), el ticker canónico (C20) y el histórico (C10). */
class LedgerTest {

    private static final UUID USER = UUID.randomUUID();
    private static long nextId = 1;

    private static Instrument instrument(String ticker, String symbol, String isin, String kind) {
        Instrument i = new Instrument(USER, ticker);
        i.setSymbol(symbol);
        i.setIsin(isin);
        i.setKind(kind);
        return i;
    }

    private static Operation op(String date, String ticker, OperationType type, double shares, double amount, String ref) {
        Operation o = new Operation();
        o.setId(nextId++);
        o.setUserId(USER);
        o.setDate(LocalDate.parse(date));
        o.setTicker(ticker);
        o.setType(type);
        o.setShares(shares);
        o.setAmountEur(amount);
        o.setTransferRef(ref);
        return o;
    }

    /** Un ETF comprado por 10.000 € que se «traspasa» a un fondo por 12.000 €. */
    private static List<Operation> transferFromEtf() {
        return List.of(
                op("2025-01-10", "IWDA", OperationType.BUY, 100, 10_000, null),
                op("2026-01-10", "IWDA", OperationType.TRANSFER_OUT, 100, 12_000, "T1"),
                op("2026-01-12", "FONDO", OperationType.TRANSFER_IN, 50, 12_000, "T1"));
    }

    @Test
    void c3RechazaElTraspasoDesdeUnValorGuardadoComoEtf() {
        // Antes el servidor lo guardaba y el navegador dejaba el ETF abierto, el fondo con 0 participaciones y
        // +12.000 € de ganancia a coste cero en la Renta.
        Ledger ledger = Ledger.compute(transferFromEtf(), List.of(
                instrument("IWDA", "IWDA.AS", "IE00B4L5Y983", "ETF"), instrument("FONDO", null, null, "FUND")));
        assertThat(ledger.issues()).extracting(Ledger.Issue::message).containsExactly(
                "Solo los fondos de inversión pueden traspasarse con diferimiento; un ETF o una acción se vende y se compra.",
                "Falta una salida anterior disponible con la misma referencia de traspaso.");
    }

    @Test
    void c3RechazaElTraspasoHaciaUnaAccion() {
        Ledger ledger = Ledger.compute(transferFromEtf(), List.of(
                instrument("IWDA", null, null, "FUND"), instrument("FONDO", null, null, "EQUITY")));
        assertThat(ledger.issues()).extracting(Ledger.Issue::message)
                .containsExactly("El traspaso con diferimiento solo existe entre fondos de inversión.");
    }

    @Test
    void c3SinTipoGuardadoNoRechazaNada() {
        // Registros de antes de guardar el tipo: el navegador lo deduce; el servidor no puede y no bloquea.
        assertThat(Ledger.compute(transferFromEtf(), List.of(
                instrument("IWDA", null, null, null), instrument("FONDO", null, null, null))).issues()).isEmpty();
        assertThat(Ledger.compute(transferFromEtf(), List.of(
                instrument("IWDA", null, null, "FUND"), instrument("FONDO", null, null, "FUND"))).issues()).isEmpty();
    }

    @Test
    void c3ElTipoDeLaPosicionEsElDeSuTickerCanonico() {
        // Dos tickers del mismo ISIN: manda el canónico (el que tiene cotización), como en el navegador.
        String isin = "ES0000000001";
        List<Operation> ops = List.of(
                op("2025-01-10", "F2", OperationType.BUY, 10, 1000, null),
                op("2026-01-10", "F2", OperationType.TRANSFER_OUT, 10, 1200, "T"),
                op("2026-01-12", "OTRO", OperationType.TRANSFER_IN, 5, 1200, "T"));
        Ledger ledger = Ledger.compute(ops, List.of(instrument("F1", "F1.MC", isin, "EQUITY"),
                instrument("F2", null, isin, "FUND"), instrument("OTRO", null, null, "FUND")));
        assertThat(ledger.issues()).extracting(Ledger.Issue::message).first().asString()
                .startsWith("Solo los fondos de inversión");
    }

    @Test
    void c20ElTickerCanonicoSeEligePorCodigoDeCaracter() {
        // localeCompare (el navegador de antes) ponía «A_B» antes que «AA»; compareTo, «AA» antes («A» < «_»).
        String isin = "IE00B4L5Y983";
        Ledger ledger = Ledger.compute(List.of(op("2026-01-02", "A_B", OperationType.BUY, 1, 10, null)),
                List.of(instrument("A_B", "X1", isin, null), instrument("AA", "X2", isin, null)));
        assertThat(ledger.positions()).extracting(Ledger.Position::ticker).containsExactly("AA");
        assertThat(Ledger.canonicalTickers(List.of(instrument("A_B", "X1", isin, null), instrument("AA", "X2", isin, null))))
                .containsEntry("A_B", "AA");
    }

    @Test
    void c10ElHistoricoPideElPrecioDelTickerCanonico() {
        // CHIP y SEMI son el mismo ISIN; el canónico es CHIP. Solo se compra SEMI en el periodo: antes se pedía solo
        // el precio de SEMI y el histórico valoraba con el de CHIP, que no había llegado: todo en blanco.
        String isin = "LU1900066033";
        List<Instrument> all = List.of(instrument("CHIP", "CHIP.PA", isin, "ETF"), instrument("SEMI", "SEMI.AS", isin, "ETF"));
        List<Operation> ops = List.of(op("2026-03-02", "SEMI", OperationType.BUY, 10, 1000, null));
        assertThat(PortfolioService.historyTickers(ops, all, LocalDate.parse("2026-03-01"), LocalDate.parse("2026-03-31")))
                .containsExactlyInAnyOrder("SEMI", "CHIP");
    }

    @Test
    void elTipoSeRellenaConLaCotizacionSoloSiNoDejaDudas() {
        Map<String, Quote> quotes = Map.of(
                "SAN.MC", quote("SAN.MC", "EQUITY"), "IWDA.AS", quote("IWDA.AS", "ETF"),
                "0P0000YXJO.F", quote("0P0000YXJO.F", "MUTUALFUND"), "BTC-USD", quote("BTC-USD", "CRYPTOCURRENCY"),
                "IE00B4L5Y983.SG", quote("IE00B4L5Y983.SG", "MUTUALFUND"));
        assertThat(PortfolioService.kindFromQuote(instrument("SAN", "SAN.MC", null, null), quotes, Set.of())).isEqualTo("EQUITY");
        assertThat(PortfolioService.kindFromQuote(instrument("IWDA", "IWDA.AS", null, null), quotes, Set.of())).isEqualTo("ETF");
        assertThat(PortfolioService.kindFromQuote(instrument("AZV", "0P0000YXJO.F", null, null), quotes, Set.of())).isEqualTo("FUND");
        // Ni cripto, ni Stuttgart (Yahoo marca allí como fondo casi todo), ni pisar lo guardado, ni sin cotización.
        assertThat(PortfolioService.kindFromQuote(instrument("BTC", "BTC-USD", null, null), quotes, Set.of())).isNull();
        assertThat(PortfolioService.kindFromQuote(instrument("SG", "IE00B4L5Y983.SG", null, null), quotes, Set.of())).isNull();
        assertThat(PortfolioService.kindFromQuote(instrument("SAN", "SAN.MC", null, "FUND"), quotes, Set.of())).isNull();
        assertThat(PortfolioService.kindFromQuote(instrument("TEF", "TEF.MC", null, null), quotes, Set.of())).isNull();
        // Un valor con traspasos solo se marca como fondo: otro tipo bloquearía su registro en el servidor.
        assertThat(PortfolioService.kindFromQuote(instrument("IWDA", "IWDA.AS", null, null), quotes, Set.of("IWDA"))).isNull();
        assertThat(PortfolioService.kindFromQuote(instrument("AZV", "0P0000YXJO.F", null, null), quotes, Set.of("AZV"))).isEqualTo("FUND");
    }

    @Test
    void elMismoDiaElSplitVaPrimeroYLuegoCompras() {
        // Sin «orden del día»: split, después compras y scrip, cobros, ventas y traspasos; a igualdad, por alta.
        Operation sell = op("2026-03-02", "ITX", OperationType.SELL, 20, 600, null);
        Operation buy = op("2026-03-02", "ITX", OperationType.BUY, 10, 300, null);
        Operation split = op("2026-03-02", "ITX", OperationType.SPLIT, 0, 0, null);
        split.setSplitRatio(2.0);
        Operation dividend = op("2026-03-02", "ITX", OperationType.DIVIDEND, 0, 5, null);
        assertThat(Ledger.sorted(List.of(sell, buy, split, dividend))).containsExactly(split, buy, dividend, sell);
        // El split del mismo día no dobla la compra de ese día: se venden 20 de 10 y se avisa.
        Ledger ledger = Ledger.compute(List.of(sell, buy, split), List.of());
        assertThat(ledger.issues()).extracting(Ledger.Issue::message).containsExactly("Se venden 20 acciones pero solo hay 10.");
        assertThat(ledger.position("ITX").open()).isFalse();
    }

    @Test
    void unCobroSinCambioGuardadoUsaUnoAUno() {
        Operation d = op("2026-05-04", "BMW", OperationType.DIVIDEND, 0, 100, null);
        d.setFees(1.5);
        d.setFxRate(0);
        assertThat(Ledger.incomeEur(d)).isEqualTo(98.5);
        d.setWithholdingForeign(null);
        assertThat(Ledger.compute(List.of(d), List.of()).income()).containsEntry(d.getId(), 98.5);
    }

    private static Quote quote(String symbol, String quoteType) {
        return new Quote(symbol, symbol, "EUR", 10.0, 0.0, 10.0, null, null, quoteType, null, null, null, null, null, null,
                null, null, false, false);
    }
}

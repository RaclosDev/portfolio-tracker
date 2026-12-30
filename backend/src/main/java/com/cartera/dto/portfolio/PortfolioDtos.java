package com.cartera.dto.portfolio;

import com.cartera.dto.market.Dividend;
import com.cartera.dto.market.Quote;
import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

import java.util.List;
import java.util.Map;

/** Peticiones y respuestas pequeñas de la cartera. */
public final class PortfolioDtos {

    private PortfolioDtos() {
    }

    /** La cartera en pantalla: el registro completo y los precios de lo que sigue abierto. */
    public record CarteraView(List<InstrumentResponse> instruments, List<OperationResponse> operations,
                              Map<String, Quote> quotes, Map<String, Double> fx, List<String> fxStale,
                              String generatedAt, String throttledUntil,
                              /* true: algún precio es el último conocido y se está renovando. */
                              @JsonInclude(JsonInclude.Include.NON_NULL) Boolean renew) {

        public CarteraView(List<InstrumentResponse> instruments, List<OperationResponse> operations, Map<String, Quote> quotes,
                           Map<String, Double> fx, List<String> fxStale, String generatedAt, String throttledUntil) {
            this(instruments, operations, quotes, fx, fxStale, generatedAt, throttledUntil, null);
        }
    }

    /** Lo que cambia de {@link CarteraView} entre dos refrescos en directo: sin operaciones ni instrumentos. */
    public record PortfolioQuotes(Map<String, Quote> quotes, Map<String, Double> fx, List<String> fxStale,
                                  String generatedAt, String throttledUntil) {
    }

    /** Dividendos por acción de un valor en su divisa, por fecha ex; {@code exDividend}: la próxima (o la última) conocida. */
    public record HoldingDividends(List<Dividend> dividends, String exDividend, boolean stale) {
    }

    /**
     * Lo que enseña el widget de Android. {@code valueEur} es null si falta el precio o el cambio de algún valor;
     * {@code today}: la variación es de la sesión de hoy y no de un cierre anterior.
     */
    public record WidgetSummary(Double valueEur, Double changeEur, Double changePct, boolean today, String generatedAt) {
    }

    /** Cambia el bróker de varias operaciones a la vez. */
    public record BulkBrokerRequest(@NotEmpty @Size(max = 5000) List<@NotNull @Positive Long> ids,
                                    @Size(max = 40) String broker, Boolean needsReview) {
        public BulkBrokerRequest {
            broker = broker == null ? null : broker.trim();
            needsReview = needsReview != null && needsReview;
        }
    }

    public record BulkBrokerResponse(int updated) {
    }

    /**
     * Añade movimientos de un Excel; los duplicados solo entran si se confirma expresamente. En {@code renewed}, los
     * tickers ya guardados que estrenan el ISIN que traen en {@code instruments}.
     */
    public record ImportRequest(@NotNull @Size(max = 500) List<@Valid @NotNull InstrumentRequest> instruments,
                                @NotNull @Size(min = 1, max = 20_000) List<@Valid @NotNull OperationRequest> operations,
                                Boolean allowDuplicates, @Size(max = 500) List<@NotNull String> renewed) {
    }

    public record ImportResponse(int imported, int skipped, Long savedTo) {
    }

    public record HistoryPoint(String date, Double valueEur, Double constantFxEur, Double fxEffectEur,
                               Double startingValueEur, Double resultEur, double purchasesEur, double salesEur,
                               double incomeEur, List<String> missing) {
    }

    /** Split sin apuntar de un valor en cartera; {@code ratio}: acciones nuevas por cada antigua (0,1 en un 10 por 1). */
    public record PendingSplit(String ticker, String date, double ratio) {
    }

    public record ExcludedInstrument(String ticker, String name) {
    }

    public record AvailableHistory(List<HistoryPoint> points, int included, List<ExcludedInstrument> excluded) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record PortfolioHistory(String from, String to, List<HistoryPoint> points, boolean stale,
                                   List<String> missing, AvailableHistory available) {
    }
}

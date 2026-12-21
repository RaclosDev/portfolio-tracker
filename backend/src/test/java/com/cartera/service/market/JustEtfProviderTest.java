package com.cartera.service.market;

import com.cartera.dto.market.DailyHistory;
import com.cartera.dto.market.HistoryRange;
import com.cartera.dto.market.PricePoint;
import com.cartera.dto.market.Quote;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;

/** justETF con respuestas grabadas (auditoría del 20-dic, T4): cotización e histórico por ISIN, sin red. */
class JustEtfProviderTest {

    private static final String ISIN = "IE00B4L5Y983";
    private final FakeMarketHttp http = new FakeMarketHttp();
    private final JustEtfProvider provider = new JustEtfProvider(http);

    @Test
    void cotizacionConPrecioDeXetraVariacionRangoYFecha() {
        http.onFixture("/api/etfs/" + ISIN + "/quote", "justetf-quote.json");

        List<Quote> quotes = provider.getQuotes(List.of("xetra:" + ISIN.toLowerCase()));

        assertThat(quotes).hasSize(1);
        Quote q = quotes.getFirst();
        assertThat(q.symbol()).isEqualTo("XETRA:" + ISIN);
        assertThat(q.price()).isEqualTo(105.42);
        assertThat(q.previousClose()).isEqualTo(104.9);
        assertThat(q.changePct()).isCloseTo(105.42 / 104.9 - 1, within(1e-12));
        assertThat(q.currency()).isEqualTo("EUR");
        assertThat(q.low52()).isEqualTo(88.1);
        assertThat(q.high52()).isEqualTo(107.3);
        assertThat(q.asOf()).isEqualTo("2026-12-18");
        assertThat(q.exchange()).isEqualTo("Xetra (justETF)");
        assertThat(q.source()).isEqualTo(JustEtfProvider.SOURCE);
        assertThat(q.isin()).isEqualTo(ISIN);
        assertThat(q.sourceUrl()).endsWith("isin=" + ISIN);
        assertThat(http.requested()).singleElement().asString().contains("currency=EUR");
    }

    @Test
    void laCotizacionSeGuardaUnMinuto() {
        http.onFixture("/quote", "justetf-quote.json");
        provider.getQuotes(List.of(ISIN));
        provider.getQuotes(List.of(ISIN));
        assertThat(http.count("/quote")).isEqualTo(1);
    }

    @Test
    void noPideLoQueNoEsSuyo() {
        // Otra bolsa alemana tiene otro precio; un ticker de Yahoo no es un ISIN.
        assertThat(provider.getQuotes(List.of("TRADEGATE:" + ISIN, "AAPL", "SAN.MC"))).isEmpty();
        assertThat(http.requested()).isEmpty();
    }

    @Test
    void unRangoAnualQueNoContieneElPrecioSeDescarta() {
        http.on("/quote", """
                {"latestQuote":{"raw":105.42},"previousQuote":{"raw":0},
                 "quoteLowHigh":{"low":{"raw":110.0},"high":{"raw":120.0}},"latestQuoteDate":"2026"}""");
        Quote q = provider.getQuotes(List.of(ISIN)).getFirst();
        assertThat(q.low52()).isNull();
        assertThat(q.high52()).isNull();
        // Cierre anterior 0: sin variación. Fecha corta: sin fecha. Sin bolsa: el nombre de la fuente.
        assertThat(q.previousClose()).isNull();
        assertThat(q.changePct()).isNull();
        assertThat(q.asOf()).isNull();
        assertThat(q.exchange()).isEqualTo(JustEtfProvider.SOURCE);
    }

    @Test
    void sinPrecioNoHayCotizacion() {
        http.on("/quote", """
                {"latestQuote":{"raw":"105,42"},"previousQuote":{"raw":104.9}}""");
        assertThat(provider.getQuotes(List.of(ISIN))).isEmpty();
    }

    @Test
    void unIsinQueJustEtfNoConoceNoEsUnFallo() {
        http.on("/quote", 404, "Not Found");
        assertThat(provider.getQuotes(List.of(ISIN))).isEmpty();
        // También se recuerda: no se vuelve a preguntar en cada refresco.
        assertThat(provider.getQuotes(List.of(ISIN))).isEmpty();
        assertThat(http.count("/quote")).isEqualTo(1);
    }

    @Test
    void unErrorDeLaFuenteLlegaConSuCodigo() {
        http.on("/quote", 429, "Too Many Requests");
        assertThatThrownBy(() -> provider.getQuotes(List.of(ISIN)))
                .isInstanceOfSatisfying(MarketSourceException.class, e -> assertThat(e.status()).isEqualTo(429));
    }

    @Test
    void siUnaFallaYOtraNoSeDevuelveLaQueHay() {
        http.onFixture(ISIN + "/quote", "justetf-quote.json").on("IE00B5BMR087/quote", 500, "boom");
        assertThat(provider.getQuotes(List.of(ISIN, "IE00B5BMR087"))).extracting(Quote::symbol).containsExactly(ISIN);
    }

    @Test
    void historicoDiarioSinFinesDeSemanaNiPuntosMalos() {
        http.onFixture("/performance-chart", "justetf-chart.json");

        DailyHistory h = provider.getDailyHistory("XETRA:" + ISIN, LocalDate.parse("2026-12-14"));

        // Sábado y domingo (relleno con el cierre del viernes), fecha imposible, 0 y null fuera; y desde el día pedido.
        assertThat(h.currency()).isEqualTo("EUR");
        assertThat(h.points()).containsExactly(new PricePoint("2026-12-14", 102.25),
                new PricePoint("2026-12-17", 104.9), new PricePoint("2026-12-18", 105.42));
        assertThat(http.requested()).singleElement().asString()
                .contains("/api/etfs/" + ISIN + "/performance-chart").contains("dateFrom=2026-12-14");
    }

    @Test
    void historicoParaElGraficoConHora() {
        http.onFixture("/performance-chart", "justetf-chart.json");
        assertThat(provider.getHistory(ISIN, HistoryRange.M1)).first()
                .isEqualTo(new PricePoint("2026-12-11T00:00:00.000Z", 101.5));
    }

    @Test
    void historicoDeUnIsinDesconocidoVacioYSinDivisa() {
        http.on("/performance-chart", 404, "");
        DailyHistory h = provider.getDailyHistory(ISIN, LocalDate.parse("2026-01-01"));
        assertThat(h.currency()).isNull();
        assertThat(h.points()).isEmpty();
        assertThat(provider.getHistory("AAPL", HistoryRange.Y1)).isEmpty();
    }

    @Test
    void historicoConErrorDeLaFuenteLanza() {
        http.on("/performance-chart", 503, "");
        assertThatThrownBy(() -> provider.getDailyHistory(ISIN, LocalDate.parse("2026-01-01")))
                .isInstanceOfSatisfying(MarketSourceException.class, e -> assertThat(e.status()).isEqualTo(503));
    }
}

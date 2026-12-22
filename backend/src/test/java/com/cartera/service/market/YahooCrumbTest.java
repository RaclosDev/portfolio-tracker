package com.cartera.service.market;

import com.cartera.dto.market.Split;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Yahoo niega la credencial (crumb) con un 429 desde el servidor: no se insiste y el gráfico sigue funcionando. */
class YahooCrumbTest {

    private static final String CHART = """
            {"chart":{"result":[{"meta":{"currency":"USD","regularMarketPrice":100,"exchangeTimezoneName":"America/New_York"},
             "timestamp":[],"indicators":{"quote":[{}]}}]}}""";
    private final FakeMarketHttp http = new FakeMarketHttp().on("fc.yahoo.com", 404, "").on("/v8/finance/chart/", CHART);
    private final YahooProvider yahoo = new YahooProvider(http);

    private Duration blocked() {
        return Duration.between(Instant.now(), Instant.parse((String) yahoo.diagnostics().get("quotesByChartUntil")));
    }

    @Test
    void conUn429SePideUnaVezSeEsperaMediaHoraYNoSePausaElGrafico() {
        http.on("/v1/test/getcrumb", 429, "Too Many Requests");
        FallbackProvider sources = new FallbackProvider(List.of(yahoo));
        for (String s : List.of("AAPL", "MSFT", "KO")) {
            assertThatThrownBy(() -> sources.getTargets(s)).isInstanceOf(MarketSourceException.class);
        }
        assertThat(http.count("getcrumb")).isEqualTo(1);
        assertThat(blocked()).isBetween(Duration.ofMinutes(29), Duration.ofMinutes(30));
        // Yahoo no queda en pausa: las cotizaciones salen del gráfico.
        assertThat(sources.pausedUntil()).isNull();
        assertThat(sources.getQuotes(List.of("AAPL"))).hasSize(1);
        assertThat(http.count("getcrumb")).isEqualTo(1);
    }

    @Test
    void unFalloQueNoEsUnLimiteEsperaDiezMinutos() {
        http.on("/v1/test/getcrumb", 500, "");
        assertThat(yahoo.getQuotes(List.of("AAPL"))).hasSize(1);
        assertThat(http.count("getcrumb")).isEqualTo(1);
        assertThat(blocked()).isBetween(Duration.ofMinutes(9), Duration.ofMinutes(10));
    }

    @Test
    void unSimboloQueElGraficoNoConoceNoSePideEnCadaRefresco() {
        http.on("/v1/test/getcrumb", 429, "").on("/chart/NOPE", 404, "{}").on("/chart/FALLA", 503, "");
        for (int i = 0; i < 3; i++) yahoo.getQuotes(List.of("AAPL", "NOPE", "FALLA"));
        assertThat(http.count("/chart/NOPE")).isEqualTo(1);
        assertThat(http.count("/chart/FALLA")).isEqualTo(3);
    }

    @Test
    void splitsConSuFechaYProporcion() {
        String body = """
                {"meta":{"exchangeTimezoneName":"America/New_York"},"events":{"splits":{
                  "1":{"date":1598880600,"numerator":4,"denominator":1,"splitRatio":"4:1"},
                  "2":{"date":1598880600,"numerator":1,"denominator":0}}}}""";
        assertThat(YahooProvider.splitsFromChart(JsonMapper.builder().build().readTree(body)))
                .containsExactly(new Split("2020-08-31", 4));
        assertThat(yahoo.getSplits("AAPL", LocalDate.parse("2026-12-14"))).isEmpty();
        assertThat(http.requested()).last().asString().contains("events=split");
    }
}

package com.cartera.service.market.composition;

import com.cartera.dto.market.FundHolding;
import com.cartera.service.market.FakeMarketHttp;
import com.cartera.service.market.MarketSourceException;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Composición de Financial Hub con respuestas grabadas (auditoría del 20-dic, T4): ISIN → fondo → cartera por páginas. */
class FinancialHubCompositionTest {

    private static final String ISIN = "IE00B4L5Y983";
    private static final String HOLDINGS = "/funds/4321/portfolio/holdings?pageSize=500";
    private final FakeMarketHttp http = new FakeMarketHttp();
    private final FinancialHubComposition source = new FinancialHubComposition(http);

    private void recorded() {
        http.onFixture("/search?q=" + ISIN + "&identifierLookup=true&types=fund,etf", "fhub-busqueda.json")
                .onFixture(HOLDINGS, "fhub-cartera-1.json")
                .onFixture(HOLDINGS + "&cursor=c2", "fhub-cartera-2.json");
    }

    @Test
    void carteraCompletaSiguiendoElCursorYSoloEmpresasYBonos() {
        recorded();
        CompositionSource.Result r = source.getComposition(new CompositionSource.Ref(ISIN, "IWDA.AS"));
        // Apple viene en dos líneas (4,5 % y 0,5 %): se suman. Fuera la liquidez, el futuro y el peso 0.
        assertThat(r.holdings()).containsExactly(
                new FundHolding("NVIDIA Corp", "US67066G1040", null, 0.051),
                new FundHolding("Apple Inc", "US0378331005", null, 0.05),
                new FundHolding("US Treasury 4.25% 2031", "US91282CJL54", null, 0.002),
                new FundHolding("Pershing Square Holdings", null, null, 0.001));
        assertThat(r.asOf()).isEqualTo("2026-11-30");
        assertThat(http.count("/portfolio/holdings")).isEqualTo(2);
    }

    @Test
    void elIsinEscritoEnElSimboloTambienVale() {
        recorded();
        assertThat(source.getComposition(new CompositionSource.Ref(null, "XETRA:" + ISIN))).isNotNull();
    }

    @Test
    void unResultadoSinIdNumericoNoTapaAlSiguienteDelMismoIsin() {
        http.on("/search?q=" + ISIN, "{\"data\":[{\"type\":\"etf\",\"id\":\"x-1\",\"primary\":{\"isin\":\"" + ISIN + "\"}},"
                        + "{\"type\":\"etf\",\"id\":4321,\"primary\":{\"isin\":\"" + ISIN + "\"}}]}")
                .onFixture(HOLDINGS, "fhub-cartera-1.json")
                .onFixture(HOLDINGS + "&cursor=c2", "fhub-cartera-2.json");
        assertThat(source.getComposition(new CompositionSource.Ref(ISIN, null))).isNotNull();
    }

    @Test
    void unIsinQueNoEsDeNingunFondoNoPideCartera() {
        http.on("/search?q=IE00B5BMR087", "{\"data\":[{\"type\":\"stock\",\"id\":1,\"primary\":{\"isin\":\"IE00B5BMR087\"}}]}");
        assertThat(source.getComposition(new CompositionSource.Ref("IE00B5BMR087", null))).isNull();
        assertThat(http.count("/portfolio/")).isZero();
    }

    @Test
    void sinIsinElTickerSoloValeSiDaUnFondoSinDudas() {
        // SEC0 en Xetra y SEC0 en Ámsterdam son fondos distintos: con la bolsa del símbolo queda uno.
        http.on("/search?q=SEC0&", """
                {"data":[
                  {"type":"etf","id":10,"matchedChild":{"symbol":"SEC0","exchange":"XETR","isin":"IE000I8KRLL9"},
                   "primary":{"isin":"IE000I8KRLL9"}},
                  {"type":"etf","id":20,"matchedChild":{"symbol":"SEC0","exchange":"XAMS","isin":"IE00BMDX0K95"}},
                  {"type":"etf","id":30,"matchedChild":{"symbol":"SEC00","exchange":"XETR"}}]}""")
                .on("/funds/10/portfolio/holdings", FakeMarketHttp.fixture("fhub-cartera-2.json"));
        assertThat(source.isinOf("SEC0.DE")).isEqualTo("IE000I8KRLL9");
        assertThat(source.getComposition(new CompositionSource.Ref(null, "SEC0.DE")).holdings()).hasSize(2);
        // Sin bolsa en el símbolo hay dos fondos posibles: ninguno.
        assertThat(source.isinOf("SEC0")).isNull();
        assertThat(source.getComposition(new CompositionSource.Ref(null, "SEC0"))).isNull();
    }

    @Test
    void unaCarteraSinDatosOVaciaNoEsComposicion() {
        http.onFixture("/search?q=" + ISIN, "fhub-busqueda.json").on(HOLDINGS, "{\"data\":[]}");
        assertThat(source.getComposition(new CompositionSource.Ref(ISIN, null))).isNull();
        FakeMarketHttp other = new FakeMarketHttp().onFixture("/search?q=", "fhub-busqueda.json").on(HOLDINGS, 404, "");
        assertThat(new FinancialHubComposition(other).getComposition(new CompositionSource.Ref(ISIN, null))).isNull();
    }

    @Test
    void elLimiteDeLaApiLlegaComoErrorConSuCodigo() {
        http.on("/search?q=", 429, "{\"error\":\"rate limited\"}");
        assertThatThrownBy(() -> source.getComposition(new CompositionSource.Ref(ISIN, null)))
                .isInstanceOfSatisfying(MarketSourceException.class, e -> assertThat(e.status()).isEqualTo(429));
    }
}

package com.cartera.service.market.composition;

import com.cartera.dto.market.FundHolding;
import com.cartera.service.market.FakeMarketHttp;
import com.cartera.service.market.MarketSourceException;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Composición de FT con la ficha grabada (auditoría del 20-dic, T4): tabla «Top 10 holdings» y rutas de búsqueda. */
class FtCompositionTest {

    private static final String ISIN = "IE00B4L5Y983";
    private final FakeMarketHttp http = new FakeMarketHttp();
    private final FtComposition source = new FtComposition(http);

    private static String page() {
        return FakeMarketHttp.fixture("ft-composicion.html");
    }

    @Test
    void leeLaTablaConNombresTickersPesosYFecha() {
        CompositionSource.Result r = FtComposition.parse(page());
        // Sin el que no tiene peso ni el repetido; de mayor a menor peso; entidades HTML resueltas.
        assertThat(r.holdings()).containsExactly(
                new FundHolding("NVIDIA Corp", null, "NVDA:NSQ", 0.0512),
                new FundHolding("Apple Inc", null, "AAPL:NSQ", 0.048),
                new FundHolding("L'Oréal SA", null, "OR:PAR", 0.011),
                new FundHolding("Procter & Gamble Co", null, "PG:NYQ", 0.009));
        assertThat(r.asOf()).isEqualTo("2026-11-30");
    }

    @Test
    void sinTablaOConPesosQueSumanMasDelCienNoHayComposicion() {
        assertThat(FtComposition.parse("<html><h2>Top 10 holdings</h2><p>No data</p></html>")).isNull();
        assertThat(FtComposition.parse("<html><body>Otra página</body></html>")).isNull();
        assertThat(FtComposition.parse(page().replace("5.12%", "99.12%"))).isNull();
    }

    @Test
    void lasEtiquetasAnidadasNoSobrevivenAlLimpiarElNombre() {
        assertThat(FtComposition.decode("<scr<b>ipt>alert(1)</scr</b>ipt>Apple")).doesNotContain("<").doesNotContain(">");
        assertThat(FtComposition.decode("A &amp; B &#233; &#xE9; &unknown;")).isEqualTo("A & B é é &unknown;");
    }

    @Test
    void conIsinPrimeroLaFichaDeFondoEnEuros() {
        http.on("/funds/tearsheet/holdings?s=" + ISIN + "%3AEUR", page());
        assertThat(source.getComposition(new CompositionSource.Ref(ISIN, "IWDA.AS")).holdings()).hasSize(4);
        assertThat(http.requested()).hasSize(1);
    }

    @Test
    void conIsinYSinFichaDeFondoBuscaElEtfPorSuSimboloDeBolsa() {
        http.on("/funds/tearsheet/holdings", 404, "")
                .onFixture("/searchapi/searchsecurities?query=" + ISIN, "ft-composicion-busqueda.json")
                .on("/etfs/tearsheet/holdings?s=SWDA%3ALSE%3AGBX", page());
        assertThat(source.getComposition(new CompositionSource.Ref(ISIN, null)).asOf()).isEqualTo("2026-11-30");
    }

    @Test
    void unSimboloFtConIsinUsaSuDivisa() {
        http.on("/funds/tearsheet/holdings?s=" + ISIN + "%3AUSD", page());
        assertThat(source.getComposition(new CompositionSource.Ref(ISIN, "FT:" + ISIN + ":USD"))).isNotNull();
    }

    @Test
    void unSimboloFtDeBolsaVaDirectoALaFichaDelEtf() {
        http.on("/etfs/tearsheet/holdings?s=SWDA%3ALSE%3AGBX", page());
        assertThat(source.getComposition(new CompositionSource.Ref(null, "FT:SWDA:LSE:GBX"))).isNotNull();
        assertThat(http.requested()).hasSize(1);
    }

    @Test
    void sinIsinElTickerDeYahooEligeElEtfDeSuBolsa() {
        http.on("/searchapi/searchsecurities?query=VUSA", """
                {"data":{"security":[
                  {"symbol":"VUSA:LSE:GBP","assetClass":"ETFs"},
                  {"symbol":"VUSA:AEX:EUR","assetClass":"ETFs"},
                  {"symbol":"VUSAX","assetClass":"Funds"}]}}""")
                .on("/etfs/tearsheet/holdings?s=VUSA%3AAEX%3AEUR", page());
        assertThat(source.getComposition(new CompositionSource.Ref(null, "VUSA.AS"))).isNotNull();
    }

    @Test
    void sinIsinUnCodigoDeMorningstarSoloValeSiElPrimerResultadoEsUnFondo() {
        http.on("/searchapi/searchsecurities?query=0P00016YQ5", """
                {"data":{"security":[{"symbol":"ES0112611001:EUR","assetClass":"Funds"}]}}""")
                .on("/funds/tearsheet/holdings?s=ES0112611001%3AEUR", page());
        assertThat(source.getComposition(new CompositionSource.Ref(null, "0P00016YQ5.F"))).isNotNull();

        FakeMarketHttp other = new FakeMarketHttp().on("/searchapi/", """
                {"data":{"security":[{"symbol":"0P00016YQ5:GER","assetClass":"Equities"},
                                     {"symbol":"ES0112611001:EUR","assetClass":"Funds"}]}}""");
        assertThat(new FtComposition(other).getComposition(new CompositionSource.Ref(null, "0P00016YQ5.F"))).isNull();
    }

    @Test
    void unaFichaQueFallaLanzaConSuCodigoYUnSimboloDeOtraFuenteNoSeBusca() {
        http.on("/funds/tearsheet/holdings", 503, "");
        assertThatThrownBy(() -> source.getComposition(new CompositionSource.Ref(ISIN, null)))
                .isInstanceOfSatisfying(MarketSourceException.class, e -> assertThat(e.status()).isEqualTo(503));
        assertThat(new FtComposition(new FakeMarketHttp()).getComposition(new CompositionSource.Ref(null, "XETRA:" + ISIN))).isNull();
    }
}

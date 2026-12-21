package com.cartera.service.market;

import com.cartera.dto.market.HistoryRange;
import com.cartera.dto.market.Quote;
import com.cartera.dto.market.SymbolSearchResult;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;

/** Borsa Italiana con la ficha grabada (auditoría del 20-dic, T4): último valor liquidativo y buscador, sin red. */
class BorsaProviderTest {

    private static final String ISIN = "IE00B3VXGD32";
    private static final String FICHA = "/borsa/fondi/dettaglio/2FADB302467.html?lang=it";
    private final FakeMarketHttp http = new FakeMarketHttp();
    private final BorsaProvider provider = new BorsaProvider(http);

    private static String ficha() {
        return FakeMarketHttp.fixture("borsa-ficha.html");
    }

    @Test
    void ultimoValorLiquidativoConFormatoItaliano() {
        http.on(FICHA, ficha());
        Quote q = provider.getQuotes(List.of(ISIN)).getFirst();
        assertThat(q.symbol()).isEqualTo(ISIN);
        assertThat(q.price()).isEqualTo(1234.567);
        assertThat(q.previousClose()).isEqualTo(1228.4);
        assertThat(q.changePct()).isCloseTo(1234.567 / 1228.4 - 1, within(1e-12));
        assertThat(q.currency()).isEqualTo("EUR");
        // Año con dos cifras: 17/12/26 es 2026.
        assertThat(q.asOf()).isEqualTo("2026-12-17");
        assertThat(q.name()).isEqualTo("Ishares Msci Japan Esg Screened Ucits Etf Usd Acc");
        assertThat(q.isin()).isEqualTo(ISIN);
        assertThat(q.quoteType()).isEqualTo("MUTUALFUND");
        assertThat(q.sourceUrl()).endsWith(FICHA);
    }

    @Test
    void elSimboloBorsaDaLaMismaFichaYSeGuardaUnaHora() {
        http.on(FICHA, ficha());
        assertThat(provider.getQuotes(List.of("borsa:2fadb302467"))).singleElement()
                .satisfies(q -> assertThat(q.isin()).isEqualTo(ISIN));
        assertThat(provider.search("BORSA:2FADB302467")).containsExactly(new SymbolSearchResult("BORSA:2FADB302467",
                "Ishares Msci Japan Esg Screened Ucits Etf Usd Acc · " + ISIN, BorsaProvider.SOURCE, "MUTUALFUND", null));
        assertThat(http.count(FICHA)).isEqualTo(1);
    }

    @Test
    void unIsinSinFichaConocidaNoPideNada() {
        assertThat(provider.getQuotes(List.of("IE00B4L5Y983", "SAN.MC"))).isEmpty();
        assertThat(provider.search("IE00B4L5Y983")).isEmpty();
        assertThat(http.requested()).isEmpty();
    }

    @Test
    void unaFichaQueNoEsDelIsinPedidoEsInvalida() {
        http.on(FICHA, ficha().replace("<td>IE00B3VXGD32</td>", "<td>IE00B4L5Y983</td>"));
        assertThatThrownBy(() -> provider.getQuotes(List.of(ISIN)))
                .isInstanceOf(MarketSourceException.class).hasMessageContaining("Ficha de fondo inválida");
    }

    @Test
    void unaTablaDePreciosCambiadaEsUnaFichaInvalida() {
        // Si Borsa añade o renombra columnas no se lee un número equivocado: se rechaza.
        http.on(FICHA, ficha().replace("<th>Variazione</th>", "<th>Var %</th>"));
        assertThatThrownBy(() -> provider.getQuotes(List.of(ISIN))).isInstanceOf(MarketSourceException.class);
    }

    @Test
    void unaFechaFuturaOImposibleEsUnaFichaInvalida() {
        http.on(FICHA, ficha().replace("17/12/26", "31/02/26"));
        assertThatThrownBy(() -> provider.getQuotes(List.of(ISIN))).isInstanceOf(MarketSourceException.class);
        BorsaProvider other = new BorsaProvider(http);
        http.on(FICHA, ficha().replace("17/12/26", "17/12/2099"));
        assertThatThrownBy(() -> other.getQuotes(List.of(ISIN))).isInstanceOf(MarketSourceException.class);
    }

    @Test
    void sinCierreAnteriorNoHayVariacion() {
        http.on(FICHA, ficha().replace("<td>1.228,4</td>", "<td>-</td>"));
        Quote q = provider.getQuotes(List.of(ISIN)).getFirst();
        assertThat(q.previousClose()).isNull();
        assertThat(q.changePct()).isNull();
    }

    @Test
    void unFondoQueBorsaNoTieneNoEsUnFallo() {
        http.on(FICHA, 404, "");
        assertThat(provider.getQuotes(List.of(ISIN))).isEmpty();
        // Y no se vuelve a preguntar por él en cada vuelta (P2-14).
        int asked = http.requested().size();
        assertThat(provider.getQuotes(List.of(ISIN))).isEmpty();
        assertThat(http.requested()).hasSize(asked);
    }

    @Test
    void unErrorDeBorsaLlegaConSuCodigo() {
        http.on(FICHA, 503, "");
        assertThatThrownBy(() -> provider.getQuotes(List.of(ISIN)))
                .isInstanceOfSatisfying(MarketSourceException.class, e -> assertThat(e.status()).isEqualTo(503));
    }

    @Test
    void elBuscadorSoloDevuelveFondos() {
        http.onFixture("/borsa/searchengine/all/json/search.html?lang=it&q=japan%20esg", "borsa-busqueda.json");
        assertThat(provider.search("japan esg")).containsExactly(new SymbolSearchResult("BORSA:2FADB302467",
                "Ishares Msci Japan & Esg", BorsaProvider.SOURCE, "MUTUALFUND", null));
        assertThat(provider.search("ab")).isEmpty();
    }

    @Test
    void noTieneHistorico() {
        assertThat(provider.getHistory(ISIN, HistoryRange.Y1)).isEmpty();
    }
}

package com.cartera.service.market;

import com.cartera.dto.market.InstrumentHit;
import com.cartera.dto.market.Quote;
import com.cartera.dto.market.SymbolSearchResult;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;

/** onvista con respuestas grabadas (auditoría del 20-dic, T4): bolsa elegida, catálogo y errores, sin red. */
class OnvistaProviderTest {

    private static final String ISIN = "IE00B4L5Y983";
    private final FakeMarketHttp http = new FakeMarketHttp();
    private final OnvistaProvider provider = new OnvistaProvider(http);

    private void recorded() {
        http.onFixture("searchValue=" + ISIN, "onvista-query.json")
                .onFixture("/instruments/FUND/47245427/snapshot", "onvista-snapshot.json");
    }

    @Test
    void elIsinSoloDaLaCotizacionPrincipal() {
        recorded();
        Quote q = provider.getQuotes(List.of(ISIN)).getFirst();
        assertThat(q.price()).isEqualTo(105.38);
        assertThat(q.previousClose()).isEqualTo(104.86);
        assertThat(q.changePct()).isCloseTo(105.38 / 104.86 - 1, within(1e-12));
        assertThat(q.currency()).isEqualTo("EUR");
        assertThat(q.exchange()).isEqualTo("Tradegate");
        assertThat(q.asOf()).isEqualTo("2026-12-18");
        assertThat(q.low52()).isEqualTo(88.05);
        assertThat(q.high52()).isEqualTo(107.31);
        assertThat(q.quoteType()).isEqualTo("ETF");
        assertThat(q.name()).isEqualTo("iShares Core MSCI World UCITS ETF USD (Acc)");
        assertThat(q.sourceUrl()).startsWith("https://www.onvista.de/etf/");
        assertThat(q.isin()).isEqualTo(ISIN);
    }

    @Test
    void conBolsaTomaSuCotizacionMasReciente() {
        recorded();
        Quote q = provider.getQuotes(List.of("xetra:" + ISIN)).getFirst();
        // Hay dos de Xetra: vale la del 18, no la del 17.
        assertThat(q.symbol()).isEqualTo("XETRA:" + ISIN);
        assertThat(q.price()).isEqualTo(105.42);
        assertThat(q.previousClose()).isEqualTo(104.9);
        assertThat(q.exchange()).isEqualTo("Xetra");
        assertThat(q.low52()).isEqualTo(88.1);
    }

    @Test
    void sinRangoAnualEnLaBolsaNoSeInventa() {
        recorded();
        Quote q = provider.getQuotes(List.of("TRADEGATE:" + ISIN)).getFirst();
        assertThat(q.price()).isEqualTo(105.38);
        assertThat(q.low52()).isNull();
        assertThat(q.high52()).isNull();
    }

    @Test
    void unaBolsaConPrecioCeroNoCotiza() {
        recorded();
        assertThat(provider.getQuotes(List.of("FRANKFURT:" + ISIN))).isEmpty();
        assertThat(provider.getQuotes(List.of("GETTEX:" + ISIN))).isEmpty();
    }

    @Test
    void laFichaYElInstrumentoSeReaprovechan() {
        recorded();
        provider.getQuotes(List.of(ISIN, "XETRA:" + ISIN, "TRADEGATE:" + ISIN));
        assertThat(http.count("searchValue=")).isEqualTo(1);
        assertThat(http.count("/snapshot")).isEqualTo(1);
    }

    @Test
    void siLaBusquedaNoTraeEseIsinNoPideLaFicha() {
        http.onFixture("searchValue=IE00B5BMR087", "onvista-query.json");
        assertThat(provider.getQuotes(List.of("IE00B5BMR087"))).isEmpty();
        assertThat(http.count("/snapshot")).isZero();
        // Y no se vuelve a preguntar por él en cada vuelta (P2-14).
        int asked = http.requested().size();
        assertThat(provider.getQuotes(List.of("IE00B5BMR087"))).isEmpty();
        assertThat(http.requested()).hasSize(asked);
    }

    @Test
    void unaFichaDeOtroIsinSeDescarta() {
        http.onFixture("searchValue=" + ISIN, "onvista-query.json")
                .on("/snapshot", FakeMarketHttp.fixture("onvista-snapshot.json").replace("\"isin\": \"" + ISIN, "\"isin\": \"IE00B5BMR087"));
        assertThat(provider.getQuotes(List.of(ISIN))).isEmpty();
    }

    @Test
    void unaDivisaQueNoEsUnCodigoSeDescarta() {
        http.onFixture("searchValue=" + ISIN, "onvista-query.json")
                .on("/snapshot", FakeMarketHttp.fixture("onvista-snapshot.json").replace("\"EUR\"", "\"Euro\""));
        assertThat(provider.getQuotes(List.of(ISIN))).isEmpty();
    }

    @Test
    void siOnvistaBloqueaDejaDePreguntarYLanzaConElCodigo() {
        http.on("/instruments/query", 403, "Forbidden");
        assertThatThrownBy(() -> provider.getQuotes(List.of(ISIN, "IE00B5BMR087", "JE00B588CD74")))
                .isInstanceOfSatisfying(MarketSourceException.class, e -> assertThat(e.status()).isEqualTo(403));
        // Con un 403 o un 429 no sigue con los demás símbolos: solo empeoraría el bloqueo.
        assertThat(http.count("/instruments/query")).isEqualTo(1);
    }

    @Test
    void conUnErrorDeOtroTipoSigueConLosDemas() {
        recorded();
        http.on("searchValue=IE00B5BMR087", 500, "");
        assertThat(provider.getQuotes(List.of("IE00B5BMR087", ISIN))).extracting(Quote::symbol).containsExactly(ISIN);
    }

    @Test
    void buscarPorIsinDaLasBolsasConPrecio() {
        recorded();
        List<SymbolSearchResult> found = provider.search(ISIN);
        assertThat(found).extracting(SymbolSearchResult::symbol)
                .containsExactly("XETRA:" + ISIN, "TRADEGATE:" + ISIN);
        assertThat(found.getFirst().exchange()).isEqualTo("Xetra (onvista)");
        assertThat(found.getFirst().type()).isEqualTo("ETF");
        assertThat(provider.search("XETRA:" + ISIN)).hasSize(1);
        assertThat(provider.search("iShares")).isEmpty();
    }

    @Test
    void catalogoPorNombreSinDerivados() {
        http.onFixture("searchValue=iShares%20World", "onvista-query.json");
        List<InstrumentHit> hits = provider.findInstruments("iShares World");
        assertThat(hits).containsExactly(new InstrumentHit(ISIN, "iShares Core MSCI World UCITS ETF USD (Acc)", "ETF"));
        assertThat(provider.findInstruments("ab")).isEmpty();
        assertThat(http.requested()).hasSize(1);
    }

    @Test
    void unNombreLargoSinResultadosSeReintentaPorParejas() {
        http.on("limit=30&searchValue=Core%20MSCI%20World", "{\"list\":[]}")
                .onFixture("limit=10&searchValue=core%20msci", "onvista-query.json")
                .on("limit=10&searchValue=msci%20world", "{\"list\":[]}");
        assertThat(provider.findInstruments("Core MSCI World")).extracting(InstrumentHit::isin).containsExactly(ISIN);
    }

    @Test
    void tipoDeValorSegunOnvista() {
        FakeMarketHttp json = new FakeMarketHttp();
        assertThat(OnvistaProvider.quoteType(json.readTree("{\"entityType\":\"STOCK\"}"))).isEqualTo("EQUITY");
        assertThat(OnvistaProvider.quoteType(json.readTree("{\"entityType\":\"FUND\",\"displayType\":\"Fonds\"}")))
                .isEqualTo("MUTUALFUND");
        assertThat(OnvistaProvider.quoteType(json.readTree("{\"entityType\":\"DERIVATIVE\",\"entitySubType\":\"ETC_ETN_CERTIFICATE\"}")))
                .isEqualTo("ETF");
        assertThat(OnvistaProvider.quoteType(json.readTree("{\"entityType\":\"DERIVATIVE\"}"))).isNull();
    }
}

package com.cartera.service.market;

import com.cartera.dto.market.DailyHistory;
import com.cartera.dto.market.HistoryRange;
import com.cartera.dto.market.PricePoint;
import com.cartera.dto.market.Quote;
import com.cartera.dto.market.SymbolSearchResult;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** FT Markets con respuestas grabadas (auditoría del 20-dic, T4): buscador, serie de cierres y subasta, sin red. */
class FtProviderTest {

    private final FakeMarketHttp http = new FakeMarketHttp();
    private final YahooProvider yahoo = mock(YahooProvider.class);
    private final FtProvider provider = new FtProvider(http, yahoo);

    private void recorded() {
        http.onFixture("/searchapi/searchsecurities", "ft-busqueda.json").onFixture("/chartapi/series", "ft-serie.json");
    }

    @Test
    void cotizacionDesdeLaSerieDeCierres() {
        recorded();
        Quote q = provider.getQuotes(List.of("ft:gzur:ger:eur")).getFirst();
        // Cierres válidos: 10 (11-dic), 10,5 (14), 11 (17) y 11,4 (18); fuera el negativo, el nulo y la fecha mala.
        assertThat(q.symbol()).isEqualTo("FT:GZUR:GER:EUR");
        assertThat(q.price()).isEqualTo(11.4);
        assertThat(q.previousClose()).isEqualTo(11.0);
        assertThat(q.changePct()).isCloseTo(11.4 / 11.0 - 1, within(1e-12));
        assertThat(q.low52()).isEqualTo(10.0);
        assertThat(q.high52()).isEqualTo(11.4);
        assertThat(q.currency()).isEqualTo("EUR");
        assertThat(q.asOf()).isEqualTo("2026-12-18");
        assertThat(q.quoteType()).isEqualTo("EQUITY");
        assertThat(q.exchange()).isEqualTo("Xetra (FT)");
        assertThat(q.name()).isEqualTo("Grupo Zurich AG");
        // El gráfico se pide con el identificador interno (xid) que da el buscador, un año de cierres diarios.
        assertThat(http.posted()).singleElement().asString().contains("Symbol=123456").contains("days=366");
        // Xetra no tiene subasta corregida: no se pregunta a Yahoo.
        verifyNoInteractions(yahoo);
    }

    @Test
    void unFondoNoCotizaEnBolsa() {
        recorded();
        Quote q = provider.getQuotes(List.of("FT:IE00B03HCZ61:EUR")).getFirst();
        assertThat(q.quoteType()).isEqualTo("MUTUALFUND");
        assertThat(q.exchange()).isEqualTo(FtProvider.SOURCE);
    }

    @Test
    void unSimboloQueElBuscadorNoConoceNoPideGrafico() {
        recorded();
        assertThat(provider.getQuotes(List.of("FT:NADA:GER:EUR", "SAN.MC", "XETRA:IE00B4L5Y983"))).isEmpty();
        assertThat(http.count("/chartapi/series")).isZero();
        assertThat(http.count("/searchapi/")).isEqualTo(1);
    }

    @Test
    void elCierreDeMilanSeCorrigeConLaSubastaDeYahoo() {
        recorded();
        when(yahoo.getDailyHistory(eq("RARE.MI"), any())).thenReturn(new DailyHistory("EUR",
                List.of(new PricePoint("2026-12-17", 12.0), new PricePoint("2026-12-18", 11.3))));
        Quote q = provider.getQuotes(List.of("FT:RARE:MIL:EUR")).getFirst();
        // El 18 la subasta (11,3) está a menos del 3 %: se toma. El 17 (12 frente a 11) no: se queda el de FT.
        assertThat(q.price()).isEqualTo(11.3);
        assertThat(q.previousClose()).isEqualTo(11.0);
    }

    @Test
    void sinSubastaFiableSeQuedaElCierreDeFt() {
        recorded();
        when(yahoo.getDailyHistory(eq("RARE.MI"), any())).thenReturn(new DailyHistory("USD",
                List.of(new PricePoint("2026-12-18", 11.3))));
        assertThat(provider.getQuotes(List.of("FT:RARE:MIL:EUR")).getFirst().price()).isEqualTo(11.4);

        FtProvider other = new FtProvider(http, yahoo);
        when(yahoo.getDailyHistory(eq("RARE.MI"), any())).thenThrow(new MarketSourceException("Yahoo caído"));
        assertThat(other.getQuotes(List.of("FT:RARE:MIL:EUR")).getFirst().price()).isEqualTo(11.4);
    }

    @Test
    void unaDivisaQueNoEsUnCodigoNoDaCotizacion() {
        http.onFixture("/searchapi/searchsecurities", "ft-busqueda.json")
                .on("/chartapi/series", FakeMarketHttp.fixture("ft-serie.json").replace("\"EUR\"", "\"Euro\""));
        assertThat(provider.getQuotes(List.of("FT:GZUR:GER:EUR"))).isEmpty();
    }

    @Test
    void unErrorDelGraficoLlegaConSuCodigo() {
        http.onFixture("/searchapi/searchsecurities", "ft-busqueda.json").on("/chartapi/series", 500, "{}");
        assertThatThrownBy(() -> provider.getQuotes(List.of("FT:GZUR:GER:EUR")))
                .isInstanceOfSatisfying(MarketSourceException.class, e -> assertThat(e.status()).isEqualTo(500));
    }

    @Test
    void historicoDiarioDesdeElDiaPedido() {
        recorded();
        DailyHistory h = provider.getDailyHistory("FT:GZUR:GER:EUR", LocalDate.parse("2026-12-14"));
        assertThat(h.currency()).isEqualTo("EUR");
        assertThat(h.points()).containsExactly(new PricePoint("2026-12-14", 10.5), new PricePoint("2026-12-17", 11.0),
                new PricePoint("2026-12-18", 11.4));
        assertThat(provider.getDailyHistory("SAN.MC", LocalDate.parse("2026-12-14"))).isEqualTo(DailyHistory.EMPTY);
    }

    @Test
    void historicoParaElGraficoConHora() {
        recorded();
        assertThat(provider.getHistory("FT:GZUR:GER:EUR", HistoryRange.M1)).first()
                .isEqualTo(new PricePoint("2026-12-11T00:00:00.000Z", 10.0));
        assertThat(http.posted()).singleElement().asString().contains("days=31");
    }

    @Test
    void buscadorSoloAccionesEtfYFondosConIdentificador() {
        recorded();
        List<SymbolSearchResult> found = provider.search("zurich");
        // Fuera el certificado (tipo que no se sigue) y el resultado sin xid numérico.
        assertThat(found).extracting(SymbolSearchResult::symbol)
                .containsExactly("FT:GZUR:GER:EUR", "FT:RARE:MIL:EUR", "FT:IE00B03HCZ61:EUR");
        assertThat(found).extracting(SymbolSearchResult::exchange).containsExactly("Xetra (FT)", "Milán (FT)", FtProvider.SOURCE);
        assertThat(found).extracting(SymbolSearchResult::type).containsExactly("EQUITY", "EQUITY", "MUTUALFUND");
    }

    @Test
    void buscarUnSimboloDeFtDaSoloEseYLosDeOtrasFuentesNada() {
        recorded();
        assertThat(provider.search("FT:RARE:MIL:EUR")).extracting(SymbolSearchResult::symbol).containsExactly("FT:RARE:MIL:EUR");
        assertThat(provider.search("XETRA:IE00B4L5Y983")).isEmpty();
        assertThat(provider.search("ab")).isEmpty();
        assertThat(http.count("/searchapi/")).isEqualTo(1);
    }

    @Test
    void elBuscadorRecuerdaElXidParaNoRepetirLaBusqueda() {
        recorded();
        provider.search("zurich");
        provider.getQuotes(List.of("FT:GZUR:GER:EUR"));
        assertThat(http.count("/searchapi/")).isEqualTo(1);
        assertThat(FtProvider.parseFtSymbol(" ft:gzur:ger:eur ")).isEqualTo("GZUR:GER:EUR");
        assertThat(FtProvider.parseFtSymbol("GZUR:GER:EUR")).isNull();
    }
}

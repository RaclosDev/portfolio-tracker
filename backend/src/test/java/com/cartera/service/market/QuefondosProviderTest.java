package com.cartera.service.market;

import com.cartera.dto.market.HistoryRange;
import com.cartera.dto.market.PricePoint;
import com.cartera.dto.market.Quote;
import com.cartera.dto.market.SymbolSearchResult;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;

/** Quefondos con la ficha grabada (auditoría del 20-dic, T4): valor liquidativo, serie mensual y errores, sin red. */
class QuefondosProviderTest {

    private static final String ISIN = "ES0112611001";
    private static final String FICHA = "/es/fondos/ficha/index.html?isin=" + ISIN;
    private final FakeMarketHttp http = new FakeMarketHttp();
    private final QuefondosProvider provider = new QuefondosProvider(http);

    private static String ficha() {
        return FakeMarketHttp.fixture("quefondos-ficha.html");
    }

    @Test
    void valorLiquidativoFechaYVariacionDeLaFicha() {
        http.on(FICHA, ficha());
        Quote q = provider.getQuotes(List.of(ISIN.toLowerCase())).getFirst();
        assertThat(q.symbol()).isEqualTo(ISIN);
        assertThat(q.price()).isEqualTo(307.1234);
        assertThat(q.currency()).isEqualTo("EUR");
        assertThat(q.asOf()).isEqualTo("2026-12-17");
        assertThat(q.changePct()).isCloseTo(-0.0045, within(1e-12));
        assertThat(q.name()).isEqualTo("Azvalor Internacional FI · clase A");
        assertThat(q.quoteType()).isEqualTo("MUTUALFUND");
        assertThat(q.isin()).isEqualTo(ISIN);
        assertThat(q.sourceUrl()).endsWith(FICHA);
    }

    @Test
    void elSimboloDeYahooConocidoVaPorSuIsinYConservaElSimbolo() {
        http.on(FICHA, ficha());
        assertThat(provider.getQuotes(List.of("0P00016YQ5.F"))).singleElement()
                .satisfies(q -> {
                    assertThat(q.symbol()).isEqualTo("0P00016YQ5.F");
                    assertThat(q.isin()).isEqualTo(ISIN);
                });
        assertThat(provider.search("0P00016YQ5.F")).containsExactly(new SymbolSearchResult("0P00016YQ5.F",
                "Azvalor Internacional FI · clase A · " + ISIN, QuefondosProvider.SOURCE, "MUTUALFUND", null));
        // La ficha se pide una vez: la segunda consulta sale de la caché de una hora.
        assertThat(http.count(FICHA)).isEqualTo(1);
    }

    @Test
    void noPideNadaParaLoQueNoEsUnIsin() {
        assertThat(provider.getQuotes(List.of("SAN.MC", "XETRA:IE00B4L5Y983"))).isEmpty();
        assertThat(provider.search("azvalor")).isEmpty();
        assertThat(http.requested()).isEmpty();
    }

    @Test
    void laSerieMensualAcabaEnElValorLiquidativo() {
        http.on(FICHA, ficha());
        List<PricePoint> points = provider.getHistory(ISIN, HistoryRange.Y5);
        // El punto del 18 es posterior a la valoración (17): manda el valor liquidativo de la ficha.
        String cutoff = LocalDate.now(ZoneOffset.UTC).minusMonths(60).toString();
        assertThat(points).isEqualTo(List.of(new PricePoint("2026-10-31", 301.12), new PricePoint("2026-11-30", 305.4),
                new PricePoint("2026-12-17", 307.1234)).stream().filter(p -> p.t().compareTo(cutoff) >= 0).toList());
    }

    @Test
    void unUltimoPuntoConFechaFuturaSeSaltaSinPerderLaSerie() {
        // Algunas fichas ponen al último punto el fin del mes en curso, que aún no ha llegado.
        http.on(FICHA, ficha().replace("[\"12/18/2026\", 309.9]", "[\"12/31/2099\", 309.9]"));
        List<PricePoint> points = provider.getHistory(ISIN, HistoryRange.Y1);
        assertThat(points).isNotEmpty();
        assertThat(points.getLast()).isEqualTo(new PricePoint("2026-12-17", 307.1234));
    }

    @Test
    void unaSerieMalformadaNoInvalidaElPrecioPeroSiElHistorico() {
        http.on(FICHA, ficha().replace("[\"11/30/2026\", 305.4]", "[\"11/30/2026\", \"305,4\"]"));
        assertThat(provider.getQuotes(List.of(ISIN))).hasSize(1);
        assertThatThrownBy(() -> provider.getHistory(ISIN, HistoryRange.Y1))
                .isInstanceOf(MarketSourceException.class).hasMessageContaining("Histórico mensual");
    }

    @Test
    void unaFichaDeOtroIsinEsUnaFichaInvalida() {
        http.on(FICHA, ficha().replace(">ES0112611001<", ">ES0000000001<"));
        assertThatThrownBy(() -> provider.getQuotes(List.of(ISIN)))
                .isInstanceOf(MarketSourceException.class).hasMessageContaining("Ficha de Quefondos inválida");
    }

    @Test
    void unValorLiquidativoConFechaFuturaODivisaDistintaSeRechaza() {
        http.on(FICHA, ficha().replace(">17/12/2026<", ">17/12/2099<"));
        assertThatThrownBy(() -> provider.getQuotes(List.of(ISIN))).isInstanceOf(MarketSourceException.class);

        QuefondosProvider other = new QuefondosProvider(http);
        http.on(FICHA, ficha().replace("<span class=\"floatright\">EUR</span>", "<span class=\"floatright\">USD</span>"));
        assertThatThrownBy(() -> other.getQuotes(List.of(ISIN))).isInstanceOf(MarketSourceException.class);
    }

    @Test
    void sinNombreDelFondoNoSeDaPorBuena() {
        http.on(FICHA, ficha().replaceFirst("var label_fondo = \"[^\"]*\";", ""));
        assertThatThrownBy(() -> provider.getQuotes(List.of(ISIN))).isInstanceOf(MarketSourceException.class);
    }

    @Test
    void unFondoQueNoExisteNoEsUnFallo() {
        http.on(FICHA, 404, "");
        assertThat(provider.getQuotes(List.of(ISIN))).isEmpty();
        assertThat(provider.getHistory(ISIN, HistoryRange.Y1)).isEmpty();
        assertThat(http.count(FICHA)).isEqualTo(1);
    }

    @Test
    void conLimiteDeLaFuenteDejaDePreguntar() {
        http.on("/es/fondos/ficha/", 429, "Too Many Requests");
        assertThatThrownBy(() -> provider.getQuotes(List.of(ISIN, "LU2441282899")))
                .isInstanceOfSatisfying(MarketSourceException.class, e -> assertThat(e.status()).isEqualTo(429));
        assertThat(http.count("/es/fondos/ficha/")).isEqualTo(1);
    }

    // --- P2-14: lo que no existe no se vuelve a pedir en cada vuelta

    @Test
    void unIsinSinFichaValidaNoSePideEnCadaVuelta() {
        http.on("/es/fondos/ficha/", "<html>Fondo no encontrado</html>").on(FICHA, ficha());
        List<String> symbols = List.of("LU2441282899", ISIN);
        assertThat(provider.getQuotes(symbols)).hasSize(1);
        assertThat(provider.getQuotes(symbols)).hasSize(1);
        assertThat(provider.getHistory("LU2441282899", HistoryRange.Y1)).isEmpty();
        assertThat(http.count("isin=LU2441282899")).isEqualTo(1);
    }

    @Test
    void unaCaidaOUnLimiteDeLaFuenteNoCuentaComoQueElFondoNoExiste() {
        for (int status : new int[] {503, 429, 403}) {
            http.on(FICHA, status, "");
            assertThatThrownBy(() -> provider.getQuotes(List.of(ISIN))).isInstanceOf(MarketSourceException.class);
        }
        http.on(FICHA, ficha());
        assertThat(provider.getQuotes(List.of(ISIN))).hasSize(1);
    }

    @Test
    void conMuchosIsinNuevosSeVaPorPartesYSeLlegaATodos() {
        http.on("/es/fondos/ficha/", 404, "").on(FICHA, ficha());
        provider.batchMs = 0; // una ficha por consulta
        List<String> symbols = List.of("LU2441282899", "IE00BDGV0290", ISIN);
        assertThat(provider.getQuotes(symbols)).isEmpty();
        assertThat(http.requested()).hasSize(1);
        provider.getQuotes(symbols);
        assertThat(provider.getQuotes(symbols)).hasSize(1);
        // Ya está todo contestado: sale de memoria, también el que va al final.
        assertThat(provider.getQuotes(symbols)).hasSize(1);
        assertThat(http.requested()).hasSize(3);
    }
}

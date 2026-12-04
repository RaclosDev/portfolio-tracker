package com.cartera.controller;

import com.cartera.dto.market.FundComposition;
import com.cartera.dto.market.FundHolding;
import com.cartera.dto.market.Quote;
import com.cartera.service.SettingsService;
import com.cartera.service.market.MarketService;
import com.cartera.service.market.composition.CompositionService;
import com.cartera.service.market.composition.CompositionSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Qué lleva dentro un fondo cualquiera, desde la ficha del buscador. */
class MarketCompositionTest {

    private MarketService market;
    private CompositionService compositions;
    private MarketController controller;

    @BeforeEach
    void setUp() {
        market = mock(MarketService.class);
        compositions = mock(CompositionService.class);
        controller = new MarketController(market, mock(SettingsService.class), compositions);
    }

    private void quote(String symbol, String type, String isin) {
        Quote q = mock(Quote.class);
        when(q.quoteType()).thenReturn(type);
        when(q.isin()).thenReturn(isin);
        when(market.getQuotes(any(), anyBoolean(), anyLong())).thenReturn(Map.of(symbol, q));
    }

    @Test
    void unaAccionNoTieneComposicion() {
        quote("SAN.MC", "EQUITY", "ES0113900J37");

        assertThat(controller.composition("san.mc").getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        verify(compositions, never()).getComposition(any());
    }

    @Test
    void unEtfDevuelveLoQueLlevaDentro() {
        quote("VWCE.DE", "ETF", "IE00BK5BQT80");
        FundComposition c = new FundComposition(List.of(new FundHolding("Apple Inc.", "US0378331005", "AAPL", 0.04)),
                "2026-11-30", "Financial Hub", "2026-12-04T00:00:00Z");
        when(compositions.getComposition(new CompositionSource.Ref("IE00BK5BQT80", "VWCE.DE"))).thenReturn(c);

        var res = controller.composition("vwce.de");
        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(res.getBody()).isEqualTo(c);
    }

    @Test
    void unFondoSinComposicionPublicadaEsSinContenido() {
        quote("0P0000XXXX.F", "MUTUALFUND", null);
        when(compositions.getComposition(any())).thenReturn(null);

        assertThat(controller.composition("0P0000XXXX.F").getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
    }
}

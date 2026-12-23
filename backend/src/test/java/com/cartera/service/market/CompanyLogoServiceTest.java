package com.cartera.service.market;

import com.cartera.repository.CompanyLogoRepository;
import com.cartera.repository.CompanyLogoRepository.Row;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class CompanyLogoServiceTest {

    private static final String ISIN = "ES0113900J37";
    private static final String URL = "https://api.financial-hub.es/market/logos/1?v=a";
    private static final String SVG = "<svg xmlns=\"http://www.w3.org/2000/svg\"><circle r=\"4\"/></svg>";

    private FinancialHubProvider hub;
    private MarketHttp http;
    private CompanyLogoRepository store;
    /** Tareas de segundo plano pendientes: se ejecutan a mano para ver qué hacen. */
    private final List<Runnable> later = new ArrayList<>();
    private CompanyLogoService service;

    @BeforeEach
    void setUp() {
        hub = mock(FinancialHubProvider.class);
        http = mock(MarketHttp.class);
        store = mock(CompanyLogoRepository.class);
        service = new CompanyLogoService(hub, http, store, later::add);
    }

    private static long daysAgo(double days) {
        return System.currentTimeMillis() - (long) (days * CompanyLogoService.DAY_MS);
    }

    @Test
    void laPrimeraVezLoDescargaYLoGuarda() {
        when(hub.logoUrl(ISIN)).thenReturn(URL);
        when(http.getText(eq(URL), anyMap())).thenReturn(SVG);

        assertThat(service.svg(ISIN)).isEqualTo(SVG);
        verify(store).save(eq(ISIN), any(Row.class));
        // La segunda sale de memoria: ni base de datos ni fuente.
        assertThat(service.svg(ISIN)).isEqualTo(SVG);
        verify(hub, times(1)).logoUrl(ISIN);
        verify(store, times(1)).find(ISIN);
    }

    @Test
    void variosALaVezSalenDeLoGuardadoSinBuscarLosNuevos() {
        String none = "US0378331005";
        String unknown = "US5949181045";
        String stale = "ES0144580Y14";
        when(store.findRecent(any(Integer.class), any(Integer.class))).thenReturn(Map.of(ISIN, new Row(SVG, URL, daysAgo(1))));
        when(store.findAll(any(), any(Integer.class))).thenReturn(Map.of(none, new Row(null, null, daysAgo(0.1)), stale, new Row(SVG, URL, daysAgo(8))));

        Map<String, String> out = service.saved(List.of(ISIN.toLowerCase(), none, unknown, stale));

        assertThat(out).containsOnlyKeys(ISIN, none, stale).containsEntry(ISIN, SVG).containsEntry(none, null);
        verify(store, times(1)).findAll(any(), any(Integer.class));
        verify(store, never()).find(anyString());
        verify(hub, never()).logoUrl(anyString());
        assertThat(later).hasSize(1); // el caducado, por detrás
    }

    @Test
    void loGuardadoSeSirveSinIrALaFuente() {
        when(store.find(ISIN)).thenReturn(new Row(SVG, URL, daysAgo(1)));

        assertThat(service.svg(ISIN)).isEqualTo(SVG);
        assertThat(later).isEmpty();
        verify(hub, never()).logoUrl(anyString());
    }

    @Test
    void caducadoSeSirveYSeCompruebaEnSegundoPlanoSinDescargarSiNoCambia() {
        when(store.find(ISIN)).thenReturn(new Row(SVG, URL, daysAgo(8)));
        when(hub.logoUrl(ISIN)).thenReturn(URL);

        assertThat(service.svg(ISIN)).isEqualTo(SVG);
        verify(hub, never()).logoUrl(anyString());
        // Una sola comprobación aunque lo pidan varias filas a la vez.
        service.svg(ISIN);
        assertThat(later).hasSize(1);

        later.getFirst().run();
        verify(http, never()).getText(anyString(), anyMap());
        verify(store).save(eq(ISIN), any(Row.class));
    }

    @Test
    void siCambiaElLogoSeDescargaElNuevo() {
        String nuevo = "<svg><rect/></svg>";
        when(store.find(ISIN)).thenReturn(new Row(SVG, URL, daysAgo(8)));
        when(hub.logoUrl(ISIN)).thenReturn(URL + "b");
        when(http.getText(eq(URL + "b"), anyMap())).thenReturn(nuevo);

        service.svg(ISIN);
        later.getFirst().run();
        assertThat(service.svg(ISIN)).isEqualTo(nuevo);
    }

    @Test
    void unaBusquedaVaciaNoBorraElLogoQueTeniamos() {
        when(store.find(ISIN)).thenReturn(new Row(SVG, URL, daysAgo(8)));
        when(hub.logoUrl(ISIN)).thenReturn(null);

        service.svg(ISIN);
        later.getFirst().run();
        assertThat(service.svg(ISIN)).isEqualTo(SVG);
    }

    @Test
    void unoDescartadoSeVuelveADescargarAunqueSuUrlNoCambie() {
        when(store.find(ISIN)).thenReturn(new Row(null, URL, daysAgo(2)));
        when(hub.logoUrl(ISIN)).thenReturn(URL);
        when(http.getText(eq(URL), anyMap())).thenReturn(SVG);

        service.svg(ISIN);
        later.getFirst().run();
        assertThat(service.svg(ISIN)).isEqualTo(SVG);
    }

    @Test
    void sinLogoSeRecuerdaYNoSeVuelveABuscar() {
        when(hub.logoUrl(ISIN)).thenReturn(null);

        assertThat(service.svg(ISIN)).isNull();
        assertThat(service.svg(ISIN)).isNull();
        verify(hub, times(1)).logoUrl(ISIN);
    }

    @Test
    void siLaFuenteFallaLaPrimeraVezSeAvisaYNoSeGuarda() {
        when(hub.logoUrl(ISIN)).thenThrow(new MarketSourceException("HTTP 429"));

        assertThatThrownBy(() -> service.svg(ISIN)).isInstanceOf(MarketSourceException.class);
        verify(store, never()).save(anyString(), any());
    }

    @Test
    void soloAceptaSvgSinNadaEjecutable() {
        assertThat(CompanyLogoService.safeSvg(SVG)).isEqualTo(SVG);
        assertThat(CompanyLogoService.safeSvg("<?xml version=\"1.0\"?>\n" + SVG)).isNotNull();
        String tradingView = "<!-- by TradingView --><svg width=\"18\" height=\"18\"><path d=\"M0 0h18v18H0z\"/></svg>";
        assertThat(CompanyLogoService.safeSvg(tradingView)).isEqualTo(tradingView);
        assertThat(CompanyLogoService.safeSvg("<?xml version=\"1.0\"?>\n<!-- a -->\n<!-- b -->" + SVG)).isNotNull();
        assertThat(CompanyLogoService.safeSvg("<!-- a --><html><svg/></html>")).isNull();
        assertThat(CompanyLogoService.safeSvg("<svg><script>alert(1)</script></svg>")).isNull();
        assertThat(CompanyLogoService.safeSvg("<svg onload=\"alert(1)\"></svg>")).isNull();
        assertThat(CompanyLogoService.safeSvg("<svg><a href=\"javascript:x\"/></svg>")).isNull();
        assertThat(CompanyLogoService.safeSvg("<svg><foreignObject/></svg>")).isNull();
        assertThat(CompanyLogoService.safeSvg("<html><body/></html>")).isNull();
        assertThat(CompanyLogoService.safeSvg("")).isNull();
        assertThat(CompanyLogoService.safeSvg(null)).isNull();
    }

    /** P3-21: tras un arranque, los logos de toda la lista salen de una consulta, no de una por logo. */
    @Test
    void laPrimeraPeticionTraeLosGuardadosEnUnaConsulta() {
        String otro = "ES0144580Y14";
        when(store.findRecent(CompanyLogoService.WARM_ROWS, CompanyLogoService.WARM_MAX_CHARS)).thenReturn(Map.of(
                ISIN, new Row(SVG, URL, daysAgo(1)), otro, new Row(SVG, URL, daysAgo(1))));
        assertThat(service.svg(ISIN)).isEqualTo(SVG);
        assertThat(service.svg(otro)).isEqualTo(SVG);
        verify(store, times(1)).findRecent(CompanyLogoService.WARM_ROWS, CompanyLogoService.WARM_MAX_CHARS);
        verify(store, never()).find(anyString());
    }

    /** Lo que se trae de golpe cabe de sobra en la memoria que se les da. */
    @Test
    void loQueSeTraeAlArrancarTieneTope() {
        assertThat((long) CompanyLogoService.WARM_ROWS * CompanyLogoService.WARM_MAX_CHARS).isLessThan(CompanyLogoService.MEMORY_CHARS);
        assertThat(CompanyLogoService.MEMORY_CHARS).isLessThanOrEqualTo(16_000_000);
    }
}

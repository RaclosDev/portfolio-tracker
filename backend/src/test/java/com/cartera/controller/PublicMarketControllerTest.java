package com.cartera.controller;

import com.cartera.dto.market.Candle;
import com.cartera.dto.market.IntradayInterval;
import com.cartera.service.market.DemoPayload;
import com.cartera.service.market.PublicMarketService;
import com.cartera.service.market.PublicMarketService.Snapshot;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Precios sin sesión para la portada y la demo, con las fuentes falsas: qué se sirve, con qué caché y en qué formato. */
class PublicMarketControllerTest {

    private static final Snapshot SNAPSHOT = new Snapshot(Map.of(),
            Map.of("SAN.MC", List.of(new Candle("2026-12-18", 4, 4.2, 3.9, 4.1, 1000.0))), 1L);
    private static final DemoPayload.Encoded ENCODED = new DemoPayload.Encoded(
            "{\"json\":true}".getBytes(StandardCharsets.UTF_8), new byte[]{31, -117, 8}, SNAPSHOT);

    private final PublicMarketService market = mock(PublicMarketService.class);
    private final DemoPayload payload = mock(DemoPayload.class);
    private final PublicMarketController controller = new PublicMarketController(market, payload);

    @Test
    void portadaConCachePublicaDeCincoMinutos() {
        when(market.landing()).thenReturn(SNAPSHOT);
        ResponseEntity<Snapshot> res = controller.landing();
        assertThat(res.getBody()).isSameAs(SNAPSHOT);
        assertThat(res.getHeaders().getCacheControl()).isEqualTo("max-age=300, public");
    }

    @Test
    void laDemoVaEnGzipSoloSiElNavegadorLoAcepta() {
        when(payload.full()).thenReturn(ENCODED);
        when(payload.quotes()).thenReturn(ENCODED);
        when(payload.closes()).thenReturn(ENCODED);

        ResponseEntity<byte[]> gz = controller.demo("br, GZIP, deflate");
        assertThat(gz.getBody()).isEqualTo(ENCODED.gzip());
        assertThat(gz.getHeaders().getFirst(HttpHeaders.CONTENT_ENCODING)).isEqualTo("gzip");
        assertThat(gz.getHeaders().getFirst(HttpHeaders.VARY)).isEqualTo(HttpHeaders.ACCEPT_ENCODING);

        for (ResponseEntity<byte[]> plain : List.of(controller.demoQuotes(null), controller.demoCloses("br"))) {
            assertThat(plain.getBody()).isEqualTo(ENCODED.json());
            assertThat(plain.getHeaders().getFirst(HttpHeaders.CONTENT_ENCODING)).isNull();
            assertThat(plain.getHeaders().getContentType()).hasToString("application/json");
            assertThat(plain.getHeaders().getFirst(HttpHeaders.VARY)).isEqualTo(HttpHeaders.ACCEPT_ENCODING);
        }
    }

    @Test
    void velasSoloDelCatalogoDeLaDemo() {
        ResponseEntity<List<Candle>> fuera = controller.demoCandles("TSLA", "1d");
        assertThat(fuera.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        verify(market, never()).demo();
        verify(market, never()).demoIntraday(any(), any());
    }

    @Test
    void velasDiariasDeLaCopiaDeLaDemo() {
        when(market.demo()).thenReturn(SNAPSHOT);
        // En minúsculas también: el símbolo se normaliza.
        ResponseEntity<List<Candle>> ok = controller.demoCandles("san.mc", "1d");
        assertThat(ok.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(ok.getBody()).hasSize(1);
        assertThat(ok.getHeaders().getCacheControl()).isEqualTo("max-age=300, public");
        // Un valor del catálogo que aún no está en la copia: sin contenido.
        assertThat(controller.demoCandles("IBE.MC", "1d").getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
    }

    @Test
    void velasIntradiaConCacheDeUnMinuto() {
        when(market.demoIntraday("MSFT", IntradayInterval.M5))
                .thenReturn(List.of(new Candle("2026-12-18T15:30:00Z", 480, 481, 479, 480.5, null)));
        ResponseEntity<List<Candle>> ok = controller.demoCandles("msft", "5m");
        assertThat(ok.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(ok.getHeaders().getCacheControl()).isEqualTo("max-age=60, public");

        when(market.demoIntraday("MSFT", IntradayInterval.H1)).thenReturn(List.of());
        assertThat(controller.demoCandles("MSFT", "1h").getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
    }
}

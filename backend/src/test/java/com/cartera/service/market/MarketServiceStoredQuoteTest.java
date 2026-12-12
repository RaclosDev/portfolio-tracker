package com.cartera.service.market;

import com.cartera.dto.market.Quote;
import com.cartera.repository.MarketCacheRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * La cotización guardada es la reserva para cuando la fuente falla tras un reinicio. {@code Quote.fallback} no se
 * escribe cuando vale false, y al leer se rechazaba por faltar: en producción 620 de 654 cotizaciones guardadas
 * daban «Dato guardado ilegible» y la reserva no servía.
 */
class MarketServiceStoredQuoteTest {

    private final JsonMapper json = JsonMapper.builder().build();
    private final MarketDataProvider provider = mock(MarketDataProvider.class);
    private final MarketCacheRepository cache = mock(MarketCacheRepository.class);

    @SuppressWarnings("unchecked")
    private final MarketService service = new MarketService(provider, cache, json, mock(ObjectProvider.class),
            mock(OpenFigiClient.class), 60, 12);

    @Test
    void laCotizacionGuardadaSinFallbackSeLee() {
        Quote saved = new Quote("AAPL", "Apple", "USD", 200.0, 1.0, 198.0, 150.0, 250.0, "EQUITY", "NMS", "CLOSED",
                "2026-12-11T21:00:00.000Z", "yahoo", null, null, null, "US0378331005", false, false);
        JsonNode asStored = json.readTree(json.writeValueAsString(saved));
        assertThat(asStored.has("fallback")).as("un false no se escribe: así está en la base de datos").isFalse();
        when(cache.find("quote", "AAPL")).thenReturn(new MarketCacheRepository.Row(asStored, 1_700_000_000_000L));
        when(provider.getQuotes(anyList())).thenThrow(new MarketSourceException("la fuente no contesta"));

        Map<String, Quote> quotes = service.getQuotes(List.of("AAPL"));

        assertThat(quotes).containsKey("AAPL");
        assertThat(quotes.get("AAPL").price()).isEqualTo(200.0);
        assertThat(quotes.get("AAPL").stale()).isTrue();
        assertThat(quotes.get("AAPL").fallback()).isFalse();
    }
}

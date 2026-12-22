package com.cartera.service.market;

import com.cartera.dto.market.CompanyProfile;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Qué fallos pausan una fuente para todos: los de la fuente (5xx, 429, sin respuesta), no los de un símbolo. */
class FallbackProviderTest {

    private final MarketDataProvider yahoo = mock(MarketDataProvider.class);
    private final MarketDataProvider other = mock(MarketDataProvider.class);

    private FallbackProvider fallback() {
        when(yahoo.id()).thenReturn("yahoo");
        when(other.id()).thenReturn("otra");
        when(yahoo.diagnostics()).thenReturn(Map.of());
        when(other.diagnostics()).thenReturn(Map.of());
        return new FallbackProvider(List.of(yahoo, other));
    }

    @SuppressWarnings("unchecked")
    private static Object pausedUntil(FallbackProvider provider, String id) {
        return ((Map<String, Object>) provider.diagnostics().get(id)).get("pausedUntil");
    }

    @Test
    void aNotFoundOfASymbolThatLooksLikeA500DoesNotPauseTheSource() {
        FallbackProvider provider = fallback();
        // El mensaje de siempre: la ruta lleva el símbolo 500.PA y el cuerpo lo repite.
        when(yahoo.getProfile("500.PA")).thenThrow(MarketSourceException.http(404,
                "HTTP 404 en query2.finance.yahoo.com/v10/finance/quoteSummary/500.PA: No fundamentals data found for symbol: 500.PA"));
        when(other.getProfile("500.PA")).thenReturn(new CompanyProfile("Exemple SA", "Industria"));
        when(yahoo.getProfile("AAPL")).thenReturn(new CompanyProfile("Apple", "Tecnología"));

        // Ese valor sale de la fuente siguiente.
        assertThat(provider.getProfile("500.PA").name()).isEqualTo("Exemple SA");

        assertThat(pausedUntil(provider, "yahoo")).isNull();
        // La siguiente consulta sigue llegando a Yahoo.
        assertThat(provider.getProfile("AAPL").name()).isEqualTo("Apple");
        // El error sigue viéndose en el diagnóstico, con el mismo texto.
        assertThat(String.valueOf(((Map<?, ?>) provider.diagnostics().get("yahoo")).get("lastError"))).contains("HTTP 404 en");
    }

    @Test
    void aServerErrorARateLimitOrNoAnswerPauseTheSource() {
        for (MarketSourceException failure : List.of(
                MarketSourceException.http(503, "HTTP 503 en query2.finance.yahoo.com/v10/finance/quoteSummary/AAPL"),
                MarketSourceException.http(429, "HTTP 429 en query2.finance.yahoo.com/v10/finance/quoteSummary/AAPL"),
                MarketSourceException.unreachable("timeout en query2.finance.yahoo.com/v10/finance/quoteSummary/AAPL", null))) {
            MarketDataProvider source = mock(MarketDataProvider.class);
            when(source.id()).thenReturn("yahoo");
            when(source.diagnostics()).thenReturn(Map.of());
            when(source.getProfile("AAPL")).thenThrow(failure);
            FallbackProvider provider = new FallbackProvider(List.of(source));

            try {
                provider.getProfile("AAPL");
            } catch (MarketSourceException expected) {
                // Sin más fuentes, la consulta falla.
            }
            try {
                provider.getProfile("MSFT");
            } catch (MarketSourceException expected) {
                // En pausa: no se le pregunta.
            }

            assertThat(pausedUntil(provider, "yahoo")).as(failure.getMessage()).isNotNull();
            verify(source, times(0)).getProfile("MSFT");
        }
    }

    /** La pausa es de cada fuente: solo cuando no atiende ninguna hay una hora que enseñar al usuario. */
    @Test
    void itIsOnlyPausedAsAWholeWhenEverySourceIs() {
        FallbackProvider provider = fallback();
        when(yahoo.getProfile("AAPL")).thenThrow(MarketSourceException.http(429, "HTTP 429 en yahoo"));
        when(other.getProfile("AAPL")).thenReturn(new CompanyProfile("Apple", "Tecnología"));

        provider.getProfile("AAPL");
        assertThat(pausedUntil(provider, "yahoo")).isNotNull();
        assertThat(provider.pausedUntil()).as("la otra fuente atiende").isNull();

        when(other.getProfile("MSFT")).thenThrow(MarketSourceException.http(503, "HTTP 503 en otra"));
        try {
            provider.getProfile("MSFT");
        } catch (MarketSourceException expected) {
            // Ninguna fuente lo da.
        }
        assertThat(provider.pausedUntil()).isGreaterThan(System.currentTimeMillis());
    }

    /** P2-14: quien pregunta sabe si el símbolo no existe (no insiste) o la fuente está caída (sí). */
    @Test
    void aFailureSaysWhetherItIsTheSymbolOrTheSource() {
        FallbackProvider provider = fallback();
        when(yahoo.getProfile("NOPE")).thenThrow(MarketSourceException.http(404, "HTTP 404"));
        assertThat(failure(() -> provider.getProfile("NOPE"))).satisfies(e -> assertThat(MarketSourceException.isOutage(e)).isFalse());
        when(yahoo.getProfile("AAPL")).thenThrow(MarketSourceException.http(429, "HTTP 429"));
        assertThat(failure(() -> provider.getProfile("AAPL"))).satisfies(e -> assertThat(MarketSourceException.isOutage(e)).isTrue());
        // Con Yahoo en pausa tampoco se sabe si el símbolo existe.
        assertThat(failure(() -> provider.getProfile("NOPE"))).satisfies(e -> assertThat(MarketSourceException.isOutage(e)).isTrue());
    }

    private static Throwable failure(org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
        return org.assertj.core.api.Assertions.catchThrowable(call);
    }
}

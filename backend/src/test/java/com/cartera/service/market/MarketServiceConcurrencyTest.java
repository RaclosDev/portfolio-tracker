package com.cartera.service.market;

import com.cartera.dto.market.AnalystTargets;
import com.cartera.dto.market.Candle;
import com.cartera.dto.market.HistoryRange;
import com.cartera.dto.market.PricePoint;
import com.cartera.dto.market.Quote;
import com.cartera.repository.MarketCacheRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import tools.jackson.databind.json.JsonMapper;

import java.lang.management.ManagementFactory;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Hilos y esperas de {@link MarketService}: nada de hilos para lo que ya está en caché, el consenso caducado no hace
 * esperar a nadie, una sola petición por símbolo y esperas con fin.
 */
class MarketServiceConcurrencyTest {

    private static final List<String> SYMBOLS = IntStream.range(0, 300).mapToObj(i -> "SYM" + i).toList();

    private final MarketDataProvider provider = mock(MarketDataProvider.class);
    /** Se suelta al acabar para que ningún hilo de un test se quede esperando. */
    private final CountDownLatch release = new CountDownLatch(1);

    @AfterEach
    void releaseEverything() {
        release.countDown();
    }

    @SuppressWarnings("unchecked")
    private MarketService service(long targetsTtlHours) {
        return new MarketService(provider, mock(MarketCacheRepository.class), JsonMapper.builder().build(),
                mock(ObjectProvider.class), mock(OpenFigiClient.class), 60, targetsTtlHours);
    }

    private static AnalystTargets targets(double mean) {
        return new AnalystTargets(mean, mean, mean, mean, 10, "buy", 2.0, null, null, null, null, null, null);
    }

    private static long threadsStarted() {
        return ManagementFactory.getThreadMXBean().getTotalStartedThreadCount();
    }

    private void await() {
        try {
            release.await(30, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** La lista en pantalla pide el consenso y los minigráficos de sus 300 valores cada pocos segundos. */
    @Test
    void whatIsCachedIsServedWithoutStartingThreads() {
        when(provider.getTargets(anyString())).thenReturn(targets(100));
        when(provider.getHistory(anyString(), any(HistoryRange.class))).thenReturn(List.of(new PricePoint("2026-12-01", 1)));
        MarketService service = service(12);
        long before = threadsStarted();
        service.getTargets(SYMBOLS, false);
        service.getSparklines(SYMBOLS, HistoryRange.of("3m"));
        // La primera vez hay que pedirlo todo: los hilos del tope (4 y 2, contando el que llama), no uno por símbolo.
        assertThat(threadsStarted() - before).isLessThanOrEqualTo(8);

        long cached = threadsStarted();
        for (int i = 0; i < 5; i++) {
            assertThat(service.getTargets(SYMBOLS, false)).hasSize(300);
            assertThat(service.getSparklines(SYMBOLS, HistoryRange.of("3m"))).hasSize(300);
        }

        // Antes: 300 hilos por llamada (3.000 aquí). El margen es por los hilos que arranque el resto de la JVM.
        assertThat(threadsStarted() - cached).isLessThanOrEqualTo(4);
        verify(provider, times(300)).getTargets(anyString());
    }

    @Test
    void anExpiredConsensusIsServedAtOnceAndRenewedBehind() {
        AtomicInteger calls = new AtomicInteger();
        CountDownLatch renewing = new CountDownLatch(1);
        when(provider.getTargets("AAPL")).thenAnswer(inv -> {
            if (calls.incrementAndGet() == 1) return targets(100);
            // La renovación tarda: la fuente no contesta hasta que el test la suelta.
            renewing.countDown();
            await();
            return targets(120);
        });
        MarketService service = service(0); // caduca al momento

        assertThat(service.getTargets(List.of("AAPL"), false).get("AAPL").mean()).isEqualTo(100);

        // Caducado: sale lo que había sin esperar a la fuente (antes esta llamada se quedaba esperándola).
        Map<String, AnalystTargets> served = assertTimeoutPreemptively(Duration.ofSeconds(5),
                () -> service.getTargets(List.of("AAPL"), false));
        assertThat(served.get("AAPL").mean()).isEqualTo(100);
        // Y por detrás se está renovando.
        assertThat(assertTimeoutPreemptively(Duration.ofSeconds(5), () -> renewing.await(5, TimeUnit.SECONDS))).isTrue();

        release.countDown();
        assertTimeoutPreemptively(Duration.ofSeconds(10), () -> {
            while (service.getTargets(List.of("AAPL"), false).get("AAPL").mean() != 120) Thread.sleep(20);
        });
    }

    @Test
    void twoRequestsForTheSameNewSymbolMakeOneCallToTheSource() throws Exception {
        CountDownLatch asked = new CountDownLatch(1);
        when(provider.getTargets("AAPL")).thenAnswer(inv -> {
            asked.countDown();
            await();
            return targets(100);
        });
        MarketService service = service(12);

        CompletableFuture<Map<String, AnalystTargets>> first = CompletableFuture.supplyAsync(() -> service.getTargets(List.of("AAPL"), false));
        assertThat(asked.await(5, TimeUnit.SECONDS)).isTrue();
        CompletableFuture<Map<String, AnalystTargets>> second = CompletableFuture.supplyAsync(() -> service.getTargets(List.of("AAPL"), false));
        Thread.sleep(200); // la segunda ya está esperando a la primera
        release.countDown();

        assertThat(first.get(5, TimeUnit.SECONDS).get("AAPL").mean()).isEqualTo(100);
        assertThat(second.get(5, TimeUnit.SECONDS).get("AAPL").mean()).isEqualTo(100);
        verify(provider, times(1)).getTargets("AAPL");
    }

    /** Quien espera el resultado que trae otra petición no espera para siempre si aquella se atasca. */
    @Test
    void whoWaitsForAnotherRequestGivesUpAfterTheLimit() throws Exception {
        CountDownLatch asked = new CountDownLatch(2);
        when(provider.getCandles(anyString(), any(LocalDate.class))).thenAnswer(inv -> {
            asked.countDown();
            await();
            return List.of(new Candle("2026-12-01", 1, 1, 1, 1, null));
        });
        when(provider.getQuotes(anyList())).thenAnswer(inv -> {
            asked.countDown();
            await();
            return List.<Quote>of();
        });
        MarketService service = service(12);
        service.waitMs = 300;
        CompletableFuture.runAsync(() -> service.getAllCandles("AAPL"));
        CompletableFuture.runAsync(() -> service.getQuotes(List.of("AAPL")));
        assertThat(asked.await(5, TimeUnit.SECONDS)).isTrue();

        // Una carga única atascada: la segunda petición falla a los 300 ms en vez de quedarse con ella.
        assertTimeoutPreemptively(Duration.ofSeconds(5), () ->
                assertThatThrownBy(() -> service.getAllCandles("AAPL")).isInstanceOf(MarketSourceException.class)
                        .hasMessageContaining("no ha terminado a tiempo"));
        // Una cotización que está trayendo otro: se sigue sin ella (o con la última conocida), sin error.
        assertThat(assertTimeoutPreemptively(Duration.ofSeconds(5), () -> service.getQuotes(List.of("AAPL")))).isEmpty();
    }

    @Test
    void whenEverySourceIsPausedItSaysUntilWhen() {
        MarketService service = service(12);
        assertThat(service.throttledUntilIso()).isNull();
        assertThat(service.diagnostics()).containsEntry("throttled", false);

        when(provider.pausedUntil()).thenReturn(System.currentTimeMillis() + 600_000);

        assertThat(service.throttledUntilIso()).isNotNull();
        assertThat(service.diagnostics()).containsEntry("throttled", true);
    }
}

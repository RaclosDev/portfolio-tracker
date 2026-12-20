package com.cartera.util;

import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;

/** {@link AppThreads#forEach}: hilos acotados por llamada, sin grupo compartido donde una tarea pueda quedarse esperando. */
class AppThreadsTest {

    private static final List<Integer> HUNDRED = IntStream.range(0, 100).boxed().toList();

    private static void pause() {
        try {
            Thread.sleep(2);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    @Test
    void aSingleItemOrALimitOfOneRunsInTheCallingThread() {
        Set<Thread> seen = ConcurrentHashMap.newKeySet();

        AppThreads.forEach("prueba", List.of(1), 8, i -> seen.add(Thread.currentThread()));
        AppThreads.forEach("prueba", HUNDRED, 1, i -> seen.add(Thread.currentThread()));

        assertThat(seen).containsExactly(Thread.currentThread());
    }

    /** Lo que se crea no depende de cuántos elementos haya: antes eran 100 hilos, ahora el que llama y tres más. */
    @Test
    void neverMoreThreadsThanTheLimitHoweverManyItems() {
        Set<Thread> seen = ConcurrentHashMap.newKeySet();
        AtomicInteger running = new AtomicInteger();
        AtomicInteger most = new AtomicInteger();
        AtomicInteger done = new AtomicInteger();

        AppThreads.forEach("prueba", HUNDRED, 4, i -> {
            seen.add(Thread.currentThread());
            most.accumulateAndGet(running.incrementAndGet(), Math::max);
            pause();
            running.decrementAndGet();
            done.incrementAndGet();
        });

        assertThat(done).hasValue(100);
        assertThat(most.get()).isLessThanOrEqualTo(4);
        assertThat(seen).hasSizeLessThanOrEqualTo(4).contains(Thread.currentThread());
        assertThat(seen).allMatch(t -> !t.isVirtual());
    }

    /**
     * Una tarea que reparte a su vez trabajo y lo espera: con un grupo fijo compartido de 2 hilos, las dos tareas de
     * fuera los ocuparían y las de dentro no tendrían dónde correr (bloqueo). Aquí cada llamada trae sus hilos.
     */
    @Test
    void aTaskThatFansOutAgainAndWaitsDoesNotBlock() {
        AtomicInteger done = new AtomicInteger();

        assertTimeoutPreemptively(Duration.ofSeconds(20), () ->
                AppThreads.forEach("fuera", HUNDRED.subList(0, 8), 2, outer ->
                        AppThreads.forEach("dentro", HUNDRED.subList(0, 8), 2, inner ->
                                AppThreads.forEach("fondo", HUNDRED.subList(0, 4), 2, deepest -> {
                                    pause();
                                    done.incrementAndGet();
                                }))));

        assertThat(done).hasValue(8 * 8 * 4);
    }

    @Test
    void aFailureDoesNotStopTheRestAndIsThrownAtTheEnd() {
        AtomicInteger done = new AtomicInteger();

        assertThatThrownBy(() -> AppThreads.forEach("prueba", HUNDRED, 3, i -> {
            if (i == 5) throw new IllegalStateException("falla el 5");
            done.incrementAndGet();
        })).isInstanceOf(IllegalStateException.class).hasMessage("falla el 5");

        assertThat(done).hasValue(99);
    }
}

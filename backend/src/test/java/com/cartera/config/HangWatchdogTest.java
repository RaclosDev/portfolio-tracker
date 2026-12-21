package com.cartera.config;

import org.junit.jupiter.api.Test;

import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BiConsumer;

import static org.assertj.core.api.Assertions.assertThat;

class HangWatchdogTest {

    @Test
    void reiniciaSoloTrasLosFallosSeguidos() {
        var c = new HangWatchdog.Counter(4);
        assertThat(c.record(false)).isFalse();
        assertThat(c.record(false)).isFalse();
        assertThat(c.record(false)).isFalse();
        assertThat(c.record(false)).isTrue();
        assertThat(c.failures()).isEqualTo(4);
    }

    @Test
    void unaRespuestaBuenaVuelveACero() {
        var c = new HangWatchdog.Counter(4);
        c.record(false);
        c.record(false);
        c.record(false);
        assertThat(c.record(true)).isFalse();
        assertThat(c.failures()).isZero();
        assertThat(c.record(false)).isFalse();
    }

    @Test
    void avisaUnaSolaVez() {
        var c = new HangWatchdog.Counter(2);
        c.record(false);
        assertThat(c.record(false)).isTrue();
        assertThat(c.record(false)).isFalse();
    }

    @Test
    void elVolcadoIncluyeLosHilosVirtuales() throws Exception {
        var started = new java.util.concurrent.CountDownLatch(1);
        var release = new java.util.concurrent.CountDownLatch(1);
        Thread v = Thread.ofVirtual().name("virtual-de-prueba").start(() -> {
            started.countDown();
            try {
                release.await();
            } catch (InterruptedException ignored) {
            }
        });
        started.await();
        try {
            String dump = HangWatchdog.threadDump();
            assertThat(dump).contains(Thread.currentThread().getName()).contains("virtual-de-prueba");
        } finally {
            release.countDown();
            v.join();
        }
    }

    /**
     * Un cuelgue es no contestar. Una respuesta que no sea 200 (un 404, un 401, un 429) no reinicia el proceso; un 5xx
     * (Spring dice que la aplicación está rota) y el silencio, sí.
     */
    @Test
    void soloElSilencioYLos5xxCuentanComoCuelgue() throws Exception {
        var status = new AtomicInteger(200);
        var server = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/actuator/health/liveness", exchange -> {
            exchange.sendResponseHeaders(status.get(), -1);
            exchange.close();
        });
        server.start();
        var webServer = org.mockito.Mockito.mock(org.springframework.boot.web.server.WebServer.class);
        org.mockito.Mockito.when(webServer.getPort()).thenReturn(server.getAddress().getPort());
        var event = org.mockito.Mockito.mock(org.springframework.boot.web.server.context.WebServerInitializedEvent.class);
        org.mockito.Mockito.when(event.getWebServer()).thenReturn(webServer);
        HangWatchdog w = new HangWatchdog(Duration.ofSeconds(30), Duration.ofSeconds(2), 4, Duration.ofSeconds(1),
                halts::incrementAndGet, (summary, dump) -> { }, new PrintStream(rawBytes, true, StandardCharsets.UTF_8));
        w.onWebServer(event);
        try {
            assertThat(w.probe()).isTrue();
            for (int code : new int[] {401, 404, 429}) {
                status.set(code);
                assertThat(w.probe()).as("HTTP " + code + ": el servidor contesta").isTrue();
            }
            for (int code : new int[] {500, 503}) {
                status.set(code);
                assertThat(w.probe()).as("HTTP " + code + ": la aplicación dice que está rota").isFalse();
            }
        } finally {
            server.stop(0);
        }
        assertThat(w.probe()).as("sin respuesta").isFalse();
        assertThat(halts.get()).isZero();
    }

    private final AtomicInteger halts = new AtomicInteger();
    private final ByteArrayOutputStream rawBytes = new ByteArrayOutputStream();

    private HangWatchdog watchdog(Duration notifyWait, BiConsumer<String, String> alert) {
        return new HangWatchdog(Duration.ofSeconds(30), Duration.ofSeconds(15), 4, notifyWait, halts::incrementAndGet,
                alert, new PrintStream(rawBytes, true, StandardCharsets.UTF_8));
    }

    private String raw() {
        return rawBytes.toString(StandardCharsets.UTF_8);
    }

    @Test
    void avisaConElVolcadoYTermina() {
        var seen = new AtomicReference<String>();
        watchdog(Duration.ofSeconds(5), (summary, dump) -> seen.set(summary + "\n" + dump)).onHang(4);
        assertThat(halts).hasValue(1);
        assertThat(seen.get()).contains("Servidor colgado: 4").contains(Thread.currentThread().getName());
        assertThat(raw()).isEmpty(); // el registro ya lo tiene: no se repite por la salida estándar
    }

    /** Lo del 12/12: el aviso (Sentry) se quedó esperando para siempre y el proceso no llegó a terminarse. */
    @Test
    void terminaAunqueElAvisoSeQuedeAtascado() {
        var never = new CountDownLatch(1);
        long t0 = System.nanoTime();
        watchdog(Duration.ofMillis(300), (summary, dump) -> {
            try {
                never.await();
            } catch (InterruptedException ignored) {
            }
        }).onHang(4);
        assertThat(halts).hasValue(1);
        assertThat(Duration.ofNanos(System.nanoTime() - t0)).isLessThan(Duration.ofSeconds(10));
        // Y el volcado no se pierde: sale a pelo por la salida estándar.
        assertThat(raw()).contains("Servidor colgado: 4").contains(Thread.currentThread().getName());
        never.countDown();
    }

    @Test
    void terminaAunqueElAvisoFalle() {
        watchdog(Duration.ofSeconds(5), (summary, dump) -> {
            throw new IllegalStateException("registro roto");
        }).onHang(4);
        assertThat(halts).hasValue(1);
        assertThat(raw()).contains("Servidor colgado: 4");
    }

    @Test
    void elUltimoRecursoSoloSaltaSiNadieContestaEnElLimite() {
        var now = new AtomicLong();
        var last = new HangWatchdog.LastResort(Duration.ofMinutes(5), now::get, halts::incrementAndGet);
        now.addAndGet(Duration.ofMinutes(4).toNanos());
        assertThat(last.check()).isFalse();
        last.alive(); // una comprobación de vida buena vuelve a empezar la cuenta
        now.addAndGet(Duration.ofMinutes(4).toNanos());
        assertThat(last.check()).isFalse();
        now.addAndGet(Duration.ofMinutes(2).toNanos());
        assertThat(last.check()).isTrue();
        assertThat(halts).hasValue(1);
    }

    @Test
    void elUltimoRecursoNoSaltaEnElApagadoOrdenado() {
        var now = new AtomicLong();
        var last = new HangWatchdog.LastResort(Duration.ofMinutes(5), now::get, halts::incrementAndGet);
        last.stop();
        now.addAndGet(Duration.ofHours(1).toNanos());
        assertThat(last.check()).isFalse();
        assertThat(halts).hasValue(0);
    }

    @Test
    void elUltimoRecursoTerminaDesdeSuPropioHilo() throws Exception {
        var halted = new CountDownLatch(1);
        var now = new AtomicLong();
        var last = new HangWatchdog.LastResort(Duration.ofMinutes(5), now::get, halted::countDown);
        last.start(Duration.ofMillis(20)); // el ensayo del arranque no termina nada
        assertThat(halted.getCount()).isEqualTo(1);
        now.addAndGet(Duration.ofMinutes(6).toNanos());
        assertThat(halted.await(5, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
    }
}

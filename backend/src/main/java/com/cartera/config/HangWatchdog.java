package com.cartera.config;

import com.sun.management.HotSpotDiagnosticMXBean;
import io.sentry.Attachment;
import io.sentry.Sentry;
import io.sentry.SentryLevel;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.boot.web.server.context.WebServerInitializedEvent;
import org.springframework.context.event.ContextClosedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import java.lang.management.ManagementFactory;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.concurrent.Executors;

/**
 * Vigilante de cuelgues. El 3 de diciembre de 2026 el servidor se quedó ~40 min sin contestar a nada (ni a la
 * comprobación de vida) con la CPU parada: el proceso seguía vivo, así que Render no lo reinició y nadie se enteró.
 *
 * <p>Desde un hilo propio de plataforma (no virtual: no depende de lo que se haya atascado) se pregunta al propio
 * servidor por {@code /actuator/health/liveness} cada {@code interval}. Tras {@code failures} fallos seguidos:
 * <ol>
 *   <li>vuelca todos los hilos, virtuales incluidos, al registro y a Sentry (que avisa por correo), para ver la causa;</li>
 *   <li>termina el proceso, y Render lo vuelve a arrancar solo.</li>
 * </ol>
 * Con 30 s × 4 fallos de 15 s, una petición pesada puntual (0,1 CPU) no basta para reiniciar: hacen falta ~2 min
 * seguidos sin respuesta.
 */
@Component
@ConditionalOnProperty(name = "app.watchdog.enabled", havingValue = "true")
@Slf4j
public class HangWatchdog {

    private final Duration interval;
    private final Duration timeout;
    private final int maxFailures;
    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            // Hilo de plataforma también para el cliente: si el planificador de hilos virtuales está atascado,
            // el vigilante tiene que seguir funcionando.
            .executor(Executors.newSingleThreadExecutor(Thread.ofPlatform().daemon().name("vigilante-http").factory()))
            .build();
    private volatile int port;
    private volatile boolean closing;

    public HangWatchdog(@Value("${app.watchdog.interval-seconds:30}") long intervalSeconds,
                        @Value("${app.watchdog.timeout-seconds:15}") long timeoutSeconds,
                        @Value("${app.watchdog.failures:4}") int maxFailures) {
        this.interval = Duration.ofSeconds(intervalSeconds);
        this.timeout = Duration.ofSeconds(timeoutSeconds);
        this.maxFailures = maxFailures;
    }

    @EventListener
    public void onWebServer(WebServerInitializedEvent event) {
        port = event.getWebServer().getPort();
    }

    /** Empieza cuando la app ya está lista: el arranque (2 min con 0,1 CPU) no cuenta como cuelgue. */
    @EventListener(ApplicationReadyEvent.class)
    public void start() {
        if (port <= 0) return;
        Counter counter = new Counter(maxFailures);
        Thread.ofPlatform().daemon().name("vigilante-cuelgues").start(() -> {
            log.info("Vigilante de cuelgues: cada {} s, reinicio tras {} fallos seguidos", interval.toSeconds(), maxFailures);
            while (!closing) {
                try {
                    Thread.sleep(interval);
                } catch (InterruptedException e) {
                    return;
                }
                if (closing) return;
                if (counter.record(probe())) onHang(counter.failures());
            }
        });
    }

    @EventListener(ContextClosedEvent.class)
    public void stop() {
        closing = true; // al desplegar, el apagado ordenado no es un cuelgue
    }

    private boolean probe() {
        try {
            HttpRequest req = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/actuator/health/liveness"))
                    .timeout(timeout).GET().build();
            int status = http.send(req, HttpResponse.BodyHandlers.discarding()).statusCode();
            if (status == 200) return true;
            log.warn("Vigilante de cuelgues: la comprobación de vida devuelve {}", status);
        } catch (Exception e) {
            log.warn("Vigilante de cuelgues: sin respuesta en {} s ({})", timeout.toSeconds(), e.toString());
        }
        return false;
    }

    private void onHang(int failures) {
        if (closing) return;
        String summary = "Servidor colgado: " + failures + " comprobaciones de vida seguidas sin respuesta. Se reinicia.";
        String dump = threadDump();
        // En trozos: una sola línea de cientos de KB se corta en el registro de Render.
        int parts = Math.max(1, (dump.length() + CHUNK - 1) / CHUNK);
        for (int i = 0; i < parts && i < MAX_LOG_PARTS; i++) {
            log.warn("Volcado de hilos {}/{}:\n{}", i + 1, parts, dump.substring(i * CHUNK, Math.min(dump.length(), (i + 1) * CHUNK)));
        }
        try {
            Sentry.withScope(scope -> {
                scope.setLevel(SentryLevel.FATAL);
                scope.addAttachment(new Attachment(dump.getBytes(StandardCharsets.UTF_8), "volcado-hilos.txt", "text/plain"));
                Sentry.captureMessage(summary);
            });
            Sentry.flush(10_000);
        } catch (RuntimeException e) {
            log.warn("Vigilante de cuelgues: no se pudo avisar a Sentry ({})", e.toString());
        }
        log.warn(summary);
        // halt y no exit: un apagado ordenado esperaría a las mismas peticiones colgadas.
        Runtime.getRuntime().halt(1);
    }

    private static final int CHUNK = 6_000;
    private static final int MAX_LOG_PARTS = 60;

    /** Todos los hilos con su pila, virtuales incluidos (Thread.getAllStackTraces solo da los de plataforma). */
    static String threadDump() {
        try {
            Path file = Files.createTempFile("hilos-", ".txt");
            Files.delete(file); // dumpThreads no sobrescribe
            try {
                ManagementFactory.getPlatformMXBean(HotSpotDiagnosticMXBean.class)
                        .dumpThreads(file.toAbsolutePath().toString(), HotSpotDiagnosticMXBean.ThreadDumpFormat.TEXT_PLAIN);
                return Files.readString(file);
            } finally {
                Files.deleteIfExists(file);
            }
        } catch (Exception e) {
            StringBuilder sb = new StringBuilder("(volcado completo no disponible: ").append(e).append(")\n");
            Thread.getAllStackTraces().forEach((t, stack) -> {
                sb.append('"').append(t.getName()).append("\" ").append(t.getState()).append('\n');
                for (StackTraceElement el : stack) sb.append("    at ").append(el).append('\n');
            });
            return sb.toString();
        }
    }

    /** Cuenta fallos seguidos; avisa una vez al llegar al tope. Un éxito vuelve a cero. */
    static final class Counter {
        private final int max;
        private int failures;

        Counter(int max) {
            this.max = max;
        }

        /** @return true si con este resultado se llega al tope de fallos seguidos. */
        boolean record(boolean ok) {
            if (ok) {
                failures = 0;
                return false;
            }
            return ++failures == max;
        }

        int failures() {
            return failures;
        }
    }

}

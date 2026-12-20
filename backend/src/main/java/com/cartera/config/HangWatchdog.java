package com.cartera.config;

import com.sun.management.HotSpotDiagnosticMXBean;
import io.sentry.Attachment;
import io.sentry.Sentry;
import io.sentry.SentryLevel;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.boot.web.server.context.WebServerInitializedEvent;
import org.springframework.context.event.ContextClosedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.PrintStream;
import java.lang.management.ManagementFactory;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;
import java.util.function.LongSupplier;

/**
 * Vigilante de cuelgues: si el servidor deja de contestar, vuelca los hilos y termina el proceso para que Render lo
 * vuelva a arrancar. Un proceso colgado sigue vivo, así que Render por sí solo no lo reinicia.
 *
 * <p>Historia: el 3/12/2026 el servidor estuvo ~40 min sin contestar y se añadió este vigilante. El 12/12 volvió a
 * colgarse (hilos virtuales, ver {@link com.cartera.util.AppThreads}): el vigilante volcó los hilos pero <b>no llegó a
 * reiniciar</b>, porque antes de terminar el proceso avisaba a Sentry, y Sentry necesitaba cargar una clase con el
 * mismo candado que tenía atascado al servidor. Estuvo 5 horas caído. De ahí las dos reglas de ahora:
 * <ol>
 *   <li><b>El hilo que decide no depende de nada que pueda estar atascado.</b> El registro (logback) y Sentry van en
 *       otro hilo, y se les espera un tiempo fijo ({@code notifyWait}); pase lo que pase, después se termina el proceso.
 *       Si el registro no llegó a escribir el volcado, se escribe a pelo por la salida estándar.</li>
 *   <li><b>Último recurso</b> ({@link LastResort}): un segundo hilo que solo usa clases de {@code java.*} ya cargadas
 *       termina el proceso si pasa {@code hardLimit} sin una comprobación de vida buena, aunque el propio vigilante
 *       se haya quedado atascado.</li>
 * </ol>
 *
 * <p>Con 30 s de pausa y 4 fallos de 15 s, una petición pesada puntual (0,1 CPU) no basta para reiniciar: hacen falta
 * ~3 min seguidos sin respuesta. El último recurso salta a los ~5 min.
 */
@Component
@ConditionalOnProperty(name = "app.watchdog.enabled", havingValue = "true")
@Slf4j
public class HangWatchdog {

    private final Duration interval;
    private final Duration timeout;
    private final int maxFailures;
    private final Duration notifyWait;
    private final Runnable halt;
    private final BiConsumer<String, String> alert;
    private final PrintStream raw;
    private final LastResort lastResort;
    /** Registro y Sentry, fuera del hilo que decide. Uno solo y en orden; si se atasca, lo demás sigue. */
    private final ExecutorService notifier =
            Executors.newSingleThreadExecutor(Thread.ofPlatform().daemon().name("vigilante-aviso").factory());
    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            // Hilo propio también para el cliente: no depende de los hilos de las peticiones.
            .executor(Executors.newSingleThreadExecutor(Thread.ofPlatform().daemon().name("vigilante-http").factory()))
            .build();
    private volatile int port;
    private volatile boolean closing;

    @Autowired
    public HangWatchdog(@Value("${app.watchdog.interval-seconds:30}") long intervalSeconds,
                        @Value("${app.watchdog.timeout-seconds:15}") long timeoutSeconds,
                        @Value("${app.watchdog.failures:4}") int maxFailures) {
        this(Duration.ofSeconds(intervalSeconds), Duration.ofSeconds(timeoutSeconds), maxFailures,
                Duration.ofSeconds(20), HangWatchdog::haltNow, HangWatchdog::logAndSentry, System.out);
    }

    HangWatchdog(Duration interval, Duration timeout, int maxFailures, Duration notifyWait,
                 Runnable halt, BiConsumer<String, String> alert, PrintStream raw) {
        this.interval = interval;
        this.timeout = timeout;
        this.maxFailures = maxFailures;
        this.notifyWait = notifyWait;
        this.halt = halt;
        this.alert = alert;
        this.raw = raw;
        // Lo que tarda el camino normal (fallos + aviso) y dos minutos de margen: el último recurso no se adelanta.
        Duration hardLimit = interval.plus(timeout).multipliedBy(maxFailures).plus(notifyWait).plusMinutes(2);
        this.lastResort = new LastResort(hardLimit, System::nanoTime, halt);
    }

    @EventListener
    public void onWebServer(WebServerInitializedEvent event) {
        port = event.getWebServer().getPort();
    }

    /** Empieza cuando la app ya está lista: el arranque (2 min con 0,1 CPU) no cuenta como cuelgue. */
    @EventListener(ApplicationReadyEvent.class)
    public void start() {
        if (port <= 0) return;
        log.info("Vigilante de cuelgues: cada {} s, reinicio tras {} fallos seguidos; último recurso a los {} s",
                interval.toSeconds(), maxFailures, lastResort.limit().toSeconds());
        Counter counter = new Counter(maxFailures);
        lastResort.start(Duration.ofSeconds(5));
        Thread.ofPlatform().daemon().name("vigilante-cuelgues").start(() -> {
            while (!closing) {
                try {
                    Thread.sleep(interval);
                } catch (InterruptedException e) {
                    return;
                }
                if (closing) return;
                boolean ok = probe();
                if (ok) lastResort.alive();
                if (counter.record(ok)) onHang(counter.failures());
            }
        });
    }

    @EventListener(ContextClosedEvent.class)
    public void stop() {
        closing = true; // al desplegar, el apagado ordenado no es un cuelgue
        lastResort.stop();
    }

    boolean probe() {
        try {
            HttpRequest req = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/actuator/health/liveness"))
                    .timeout(timeout).GET().build();
            int status = http.send(req, HttpResponse.BodyHandlers.discarding()).statusCode();
            if (status != 200) say("Vigilante de cuelgues: la comprobación de vida devuelve " + status);
            return answered(status);
        } catch (Exception e) {
            say("Vigilante de cuelgues: sin respuesta en " + timeout.toSeconds() + " s (" + e + ")");
        }
        return false;
    }

    /**
     * ¿Cuenta esta respuesta como «el servidor contesta»? Un cuelgue es no contestar. Antes cualquier código distinto
     * de 200 contaba como fallo: si la ruta dejara de dar 200 por otro motivo (un 404 por configuración, un 401, un
     * 429 de un límite de peticiones), el proceso se reiniciaría cada tres minutos sin estar colgado y sin que el
     * reinicio arreglara nada. Los 5xx sí cuentan: un 503 es la forma que tiene Spring de decir que la aplicación
     * está rota ({@code LivenessState.BROKEN}) y hay que reiniciarla.
     *
     * <p>Que las peticiones tarden porque todos los hilos de Tomcat esperan a una fuente lenta sí sigue contando (es
     * un tiempo agotado, no una respuesta): tres minutos así es un servidor que no atiende a nadie, que es justo
     * para lo que está este vigilante. El remedio de fondo es el tiempo máximo de las llamadas a las fuentes.
     */
    static boolean answered(int status) {
        return status < 500;
    }

    /** Al registro, pero desde el hilo de avisos: si el registro está atascado, el vigilante no se queda con él. */
    private void say(String message) {
        notifier.execute(() -> log.warn(message));
    }

    /**
     * El servidor no contesta: volcado, aviso (con tiempo tasado) y fin del proceso. Nada de lo que hay entre el
     * volcado y {@code halt} puede dejar esperando a este hilo.
     */
    void onHang(int failures) {
        if (closing) return;
        String summary = "Servidor colgado: " + failures + " comprobaciones de vida seguidas sin respuesta. Se reinicia.";
        String dump = threadDump();
        Future<?> notified = notifier.submit(() -> alert.accept(summary, dump));
        boolean done = false;
        try {
            notified.get(notifyWait.toMillis(), TimeUnit.MILLISECONDS);
            done = true;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (Exception e) {
            // Tiempo agotado o el aviso falló: se sigue igual, lo importante es reiniciar.
        }
        if (!done) {
            // El registro no ha acabado (o está atascado él también): el volcado no se pierde.
            raw.println(summary + " (aviso sin terminar en " + notifyWait.toSeconds() + " s; volcado de hilos a continuación)");
            raw.println(dump);
            raw.flush();
        }
        // halt y no exit: un apagado ordenado esperaría a las mismas peticiones colgadas.
        halt.run();
    }

    private static void haltNow() {
        Runtime.getRuntime().halt(1);
    }

    private static final int CHUNK = 6_000;
    /** Con hilos de plataforma el volcado ocupa más: 200 peticiones colgadas son ~120 trozos. */
    private static final int MAX_LOG_PARTS = 200;

    /** Volcado al registro (en trozos: una sola línea de cientos de KB se corta en Render) y aviso a Sentry. */
    private static void logAndSentry(String summary, String dump) {
        int parts = Math.max(1, (dump.length() + CHUNK - 1) / CHUNK);
        for (int i = 0; i < parts && i < MAX_LOG_PARTS; i++) {
            log.warn("Volcado de hilos {}/{}:\n{}", i + 1, parts, dump.substring(i * CHUNK, Math.min(dump.length(), (i + 1) * CHUNK)));
        }
        log.warn(summary);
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
    }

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

    /**
     * Último recurso: termina el proceso si pasa {@code limit} sin que nadie llame a {@link #alive()}.
     *
     * <p>Tiene que funcionar con todo lo demás atascado, también la carga de clases de la aplicación (es lo que pasó
     * el 12/12). Por eso aquí dentro solo se usan clases de {@code java.*}, y el camino que termina el proceso se
     * recorre una vez en {@link #start} (sin terminar nada) para que llegue ya enlazado al momento de la verdad.
     * No usar aquí el registro, Sentry, lambdas nuevas ni concatenación de textos.
     */
    static final class LastResort {
        private static final byte[] MESSAGE = ("Vigilante de cuelgues (último recurso): el servidor no contesta y el"
                + " vigilante no ha conseguido reiniciarlo. Se termina el proceso.\n").getBytes(StandardCharsets.UTF_8);

        private final long limitNanos;
        private final LongSupplier clock;
        private final Runnable halt;
        private final FileOutputStream err = new FileOutputStream(FileDescriptor.err);
        private volatile long lastAlive;
        private volatile boolean stopped;

        LastResort(Duration limit, LongSupplier clock, Runnable halt) {
            this.limitNanos = limit.toNanos();
            this.clock = clock;
            this.halt = halt;
            this.lastAlive = clock.getAsLong();
        }

        Duration limit() {
            return Duration.ofNanos(limitNanos);
        }

        /** El servidor acaba de contestar bien. */
        void alive() {
            lastAlive = clock.getAsLong();
        }

        void stop() {
            stopped = true;
        }

        boolean expired() {
            return clock.getAsLong() - lastAlive > limitNanos;
        }

        void start(Duration every) {
            alive();
            fire(true); // ensayo: deja enlazado el camino de fire(false)
            long pauseMs = every.toMillis();
            Thread.ofPlatform().daemon().name("vigilante-ultimo-recurso").start(() -> {
                while (!stopped) {
                    try {
                        Thread.sleep(pauseMs);
                    } catch (InterruptedException e) {
                        return;
                    }
                    if (check()) return;
                }
            });
        }

        /** @return true si ha terminado el proceso (solo se ve en los tests, donde {@code halt} no lo termina). */
        boolean check() {
            if (stopped || !expired()) return false;
            fire(false);
            return true;
        }

        private void fire(boolean rehearsal) {
            try {
                err.write(MESSAGE, 0, rehearsal ? 0 : MESSAGE.length);
            } catch (IOException e) {
                // Sin salida de errores se termina igual.
            }
            if (!rehearsal) halt.run();
        }
    }

}

package com.cartera.service.alerts;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBooleanProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * Repaso de avisos de todos los usuarios, cada pocos segundos ({@code app.alerts.interval-seconds}). Trabaja con los
 * datos en memoria de {@link AlertWorkset} y los precios del proveedor: una vuelta sin novedades no toca la base de
 * datos, así que esta puede dormirse aunque el vigilante no pare.
 */
@Slf4j
@Component
@RequiredArgsConstructor
@ConditionalOnBooleanProperty("app.alerts.scheduler-enabled")
public class AlertScheduler {

    private final AlertService alerts;
    private final AlertWorkset workset;
    private final AlertWatchStatus status;
    private final AlertLease lease;

    @Value("${app.alerts.interval-seconds:10}")
    private long intervalSeconds;

    /**
     * Lo que se espera a cada usuario antes de pasar al siguiente. Uno con muchos valores que ninguna fuente conoce
     * podía tener la vuelta parada minutos, y mientras tanto nadie recibía avisos. Su comprobación no se corta: sigue
     * por detrás y las vueltas siguientes se lo saltan hasta que acaba.
     */
    static final Duration BUDGET = Duration.ofSeconds(5);
    /** Comprobaciones a la vez, como mucho (la de la vuelta y las que siguen por detrás): cada una es un hilo. */
    static final int MAX_AT_ONCE = 4;

    /** {@link #BUDGET}; los tests lo acortan. */
    Duration budget = BUDGET;
    /** Acaba de tomar el relevo: la anterior ya ha terminado su última vuelta cuando llega la siguiente de esta. */
    private boolean relieving;
    /**
     * Cuánto después del relevo se vuelve a leer todo, una vez: la instancia anterior aún atiende la web unos segundos, y
     * lo que se guarde en ella (un aviso, una orden) no llega aquí hasta la recarga de cada seis horas.
     */
    static final Duration SETTLE = Duration.ofMinutes(2);
    /** {@link #SETTLE}; los tests lo acortan. */
    Duration settle = SETTLE;
    private Instant settledAt;
    private final Set<UUID> inFlight = ConcurrentHashMap.newKeySet();
    private final Semaphore slots = new Semaphore(MAX_AT_ONCE);
    /** Los hilos se reutilizan de una vuelta a otra; {@link #slots} les pone tope. */
    private final ExecutorService workers = Executors.newCachedThreadPool(Thread.ofPlatform().daemon().name("avisos-", 1).factory());

    // Con timeUnit en segundos: la primera vuelta, 5 s después de arrancar (antes ponía 5_000, que eran 83 minutos
    // sin vigilar tras cada despliegue).
    @Scheduled(initialDelay = 5, fixedDelayString = "${app.alerts.interval-seconds:10}", timeUnit = java.util.concurrent.TimeUnit.SECONDS)
    public void run() {
        // Recién arrancada, esta instancia se queda el relevo del vigilante (durante un despliegue la anterior sigue
        // unos segundos en marcha, ver AlertLease) y deja pasar esta vuelta: así la anterior termina la suya y guarda
        // lo que ya ha avisado antes de que esta empiece a mirar. Si no se puede escribir, se vigila igual.
        if (!lease.claimed() && lease.claim()) {
            relieving = true;
            return;
        }
        if (relieving) {
            relieving = false;
            settledAt = Instant.now().plus(settle);
            alerts.forgetPrevious();
        } else if (settledAt != null && !Instant.now().isBefore(settledAt)) {
            settledAt = null;
            workset.reloadAll();
            alerts.forgetPrevious();
        }
        // Los precios pueden tener como mucho lo que dura una vuelta: así cada vuelta trae precios nuevos.
        long maxAgeMs = Math.max(1, intervalSeconds) * 1000 - 500;
        long start = System.nanoTime();
        status.roundStarted(Instant.now());
        try {
            for (UUID id : workset.users()) check(id, maxAgeMs);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt(); // se está apagando
        } finally {
            status.round(Instant.now(), (System.nanoTime() - start) / 1_000_000);
        }
    }

    private void check(UUID id, long maxAgeMs) throws InterruptedException {
        if (!inFlight.add(id)) return; // sigue con la de una vuelta anterior
        try {
            slots.acquire();
        } catch (InterruptedException e) {
            inFlight.remove(id);
            throw e;
        }
        Future<?> tick = workers.submit(() -> {
            status.tickStarted(Instant.now());
            try {
                alerts.tick(id, Instant.now(), false, maxAgeMs);
            } catch (RuntimeException e) {
                status.userError(Instant.now());
                log.warn("No se pudo comprobar los avisos de un usuario", e);
            } finally {
                status.tickDone();
                inFlight.remove(id);
                slots.release();
            }
        });
        try {
            tick.get(budget.toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            log.debug("La comprobación de un usuario tarda más de {}; sigue por detrás", budget);
        } catch (ExecutionException e) {
            log.warn("La comprobación de un usuario ha terminado mal", e.getCause());
        }
    }

    /** Recarga de seguridad: por si algún cambio no pasó por la API (p. ej. a mano en la base de datos). */
    @Scheduled(initialDelay = 6, fixedDelay = 6, timeUnit = java.util.concurrent.TimeUnit.HOURS)
    public void reload() {
        workset.reloadAll();
    }
}

package com.cartera.service.alerts;

import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Estado del vigilante de avisos desde el último arranque, para el detalle de {@code /api/health}: si está dando
 * vueltas y si las notificaciones llegan a los dispositivos. Sin esto, «no me ha avisado» no se puede distinguir de «no había nada
 * que avisar». No guarda nada que identifique a un usuario: solo horas, contadores y el servicio de push que falló.
 */
@Component
public class AlertWatchStatus {

    private volatile Instant roundStartedAt;
    private volatile Thread roundThread;
    /** Comprobaciones de un usuario en marcha, con su hilo: pueden seguir cuando la vuelta ya ha acabado. */
    private final Map<Thread, Instant> ticks = new ConcurrentHashMap<>();
    private volatile Instant lastRoundAt;
    private volatile long lastRoundMs = -1;
    private final AtomicLong rounds = new AtomicLong();
    private final AtomicLong userErrors = new AtomicLong();
    private volatile Instant lastUserErrorAt;

    private final AtomicLong pushSent = new AtomicLong();
    private final AtomicLong pushFailed = new AtomicLong();
    private volatile Instant lastPushOkAt;
    private volatile Instant lastPushFailedAt;
    private volatile String lastPushFailure;

    /** Empieza una vuelta en este hilo: si se atasca, el health enseña dónde. */
    public void roundStarted(Instant at) {
        roundStartedAt = at;
        roundThread = Thread.currentThread();
    }

    /** Empieza la comprobación de un usuario en este hilo. */
    void tickStarted(Instant at) {
        ticks.put(Thread.currentThread(), at);
    }

    void tickDone() {
        ticks.remove(Thread.currentThread());
    }

    /**
     * Lo que lleva más tiempo en marcha: la vuelta o la comprobación de un usuario (una atascada deja sin avisos a ese
     * usuario aunque las vueltas sigan). null si no hay nada en marcha. A igual hora, la comprobación: es la que trabaja.
     */
    private Map.Entry<Thread, Instant> oldest() {
        Map.Entry<Thread, Instant> out = null;
        for (Map.Entry<Thread, Instant> e : ticks.entrySet()) {
            if (out == null || e.getValue().isBefore(out.getValue())) out = Map.entry(e.getKey(), e.getValue());
        }
        Thread t = roundThread;
        Instant since = roundStartedAt;
        return t != null && since != null && (out == null || since.plusSeconds(1).isBefore(out.getValue())) ? Map.entry(t, since) : out;
    }

    /** Una vuelta completa del vigilante (todos los usuarios). */
    public void round(Instant finishedAt, long durationMs) {
        roundThread = null;
        rounds.incrementAndGet();
        lastRoundAt = finishedAt;
        lastRoundMs = durationMs;
    }

    /** La comprobación de un usuario lanzó una excepción. */
    public void userError(Instant at) {
        userErrors.incrementAndGet();
        lastUserErrorAt = at;
    }

    public void pushOk(Instant at) {
        pushSent.incrementAndGet();
        lastPushOkAt = at;
    }

    /** {@code why}: el servicio y el motivo, p. ej. «fcm.googleapis.com: HTTP 403». Nunca el endpoint completo. */
    public void pushFailed(Instant at, String why) {
        pushFailed.incrementAndGet();
        lastPushFailedAt = at;
        lastPushFailure = why;
    }

    /**
     * ¿Está atascada la vuelta en curso? Lo está si empezó hace más de {@code limit} y no ha terminado. Sin vuelta en
     * curso (recién arrancado, vigilante apagado, entre dos vueltas) nunca: no se mide cuánto hace del último aviso,
     * que de noche y en fin de semana puede ser mucho, sino cuánto lleva sin acabar una vuelta que debería durar segundos.
     */
    public boolean stalled(Instant now, java.time.Duration limit) {
        Map.Entry<Thread, Instant> running = oldest();
        return running != null && now.isAfter(running.getValue().plus(limit));
    }

    public Map<String, Object> snapshot(boolean schedulerEnabled, boolean pushEnabled) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("schedulerEnabled", schedulerEnabled);
        out.put("rounds", rounds.get());
        out.put("lastRoundAt", iso(lastRoundAt));
        out.put("lastRoundMs", lastRoundMs < 0 ? null : lastRoundMs);
        Map.Entry<Thread, Instant> running = oldest();
        Thread t = running == null ? null : running.getKey();
        Instant since = running == null ? null : running.getValue();
        out.put("currentRoundSince", iso(since));
        // Una vuelta dura segundos: si pasa del minuto está atascada, y la pila dice en qué (solo código, sin datos).
        if (t != null && since != null && Instant.now().isAfter(since.plusSeconds(60))) {
            out.put("currentRoundStack", java.util.Arrays.stream(t.getStackTrace()).limit(40).map(String::valueOf).toList());
        }
        out.put("userErrors", userErrors.get());
        out.put("lastUserErrorAt", iso(lastUserErrorAt));
        Map<String, Object> p = new LinkedHashMap<>();
        p.put("enabled", pushEnabled);
        p.put("sent", pushSent.get());
        p.put("failed", pushFailed.get());
        p.put("lastOkAt", iso(lastPushOkAt));
        p.put("lastFailedAt", iso(lastPushFailedAt));
        p.put("lastFailure", lastPushFailure);
        out.put("push", p);
        return out;
    }

    private static String iso(Instant at) {
        return at == null ? null : AlertRules.iso(at);
    }
}

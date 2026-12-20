package com.cartera.service.alerts;

import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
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
        Thread t = roundThread;
        Instant since = roundStartedAt;
        return t != null && since != null && now.isAfter(since.plus(limit));
    }

    public Map<String, Object> snapshot(boolean schedulerEnabled, boolean pushEnabled) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("schedulerEnabled", schedulerEnabled);
        out.put("rounds", rounds.get());
        out.put("lastRoundAt", iso(lastRoundAt));
        out.put("lastRoundMs", lastRoundMs < 0 ? null : lastRoundMs);
        Thread t = roundThread;
        Instant since = roundStartedAt;
        out.put("currentRoundSince", t == null ? null : iso(since));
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

package com.cartera.service.alerts;

import com.cartera.exception.ApiException;
import com.cartera.model.PushSubscription;
import com.cartera.repository.PushSubscriptionRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Pregunta a la app de Android si tiene los avisos activados.
 *
 * <p>Al volver a la app desde los ajustes del móvil, lo que se reanuda es la ventana de Chrome con la web: el
 * código de la app no llega a ejecutarse y la web no sabe si se han activado o desactivado. La web pide una
 * consulta; el servidor manda al móvil un mensaje silencioso de FCM (llega aunque las notificaciones estén
 * desactivadas) y la app contesta con el estado real, que la web recoge unos instantes después.
 *
 * <p>Las consultas viven en memoria un par de minutos: si se pierden (un reinicio), la web se queda como estaba.
 */
@Service
public class NativePushProbeService {

    private static final Duration LIFETIME = Duration.ofMinutes(2);
    private static final int MAX_PENDING = 10_000;

    private final PushSubscriptionRepository subscriptions;
    private final FcmSender fcm;
    private final Clock clock;
    private final Map<UUID, Probe> probes = new ConcurrentHashMap<>();

    @Autowired
    public NativePushProbeService(PushSubscriptionRepository subscriptions, FcmSender fcm) {
        this(subscriptions, fcm, Clock.systemUTC());
    }

    NativePushProbeService(PushSubscriptionRepository subscriptions, FcmSender fcm, Clock clock) {
        this.subscriptions = subscriptions;
        this.fcm = fcm;
        this.clock = clock;
    }

    private static final class Probe {
        final UUID userId;
        final Instant createdAt;
        volatile Boolean enabled;

        Probe(UUID userId, Instant createdAt) {
            this.userId = userId;
            this.createdAt = createdAt;
        }
    }

    /**
     * Manda la consulta al móvil de {@code token}, que tiene que estar registrado en esta cuenta. Sin transacción: la
     * llamada a Firebase puede tardar segundos y retendría una de las 5 conexiones a la base de datos.
     */
    public UUID start(UUID userId, String token) {
        if (!FcmSender.isValidToken(token) || !fcm.isEnabled()) throw ApiException.badRequest("Dispositivo no válido.");
        String endpoint = FcmSender.endpointFor(token);
        PushSubscription device = subscriptions.findByEndpoint(endpoint)
                .filter(s -> userId.equals(s.getUserId()))
                .orElseThrow(() -> ApiException.notFound("Este móvil no tiene los avisos registrados."));
        cleanUp();
        if (probes.size() >= MAX_PENDING) throw ApiException.busy("Inténtalo de nuevo en un momento.");
        UUID id = UUID.randomUUID();
        probes.put(id, new Probe(userId, clock.instant()));
        // «cuenta»: así la app sabe de quién es la sesión y descarta los avisos atrasados de la cuenta anterior.
        FcmSender.Result result = fcm.sendData(device.getEndpoint(),
                Map.of("estado", id.toString(), "cuenta", userId.toString()), 60);
        if (result == FcmSender.Result.GONE) {
            subscriptions.deleteByEndpoint(userId, device.getEndpoint());
            probes.remove(id);
            // Distinto del 404: este móvil sí estaba registrado, pero con un token que Firebase ya no reconoce.
            throw new ApiException(HttpStatus.GONE, "Este móvil tiene que volver a registrar los avisos.");
        }
        return id;
    }

    /** La respuesta de la app. El identificador aleatorio de la consulta es lo único que la autoriza. */
    public void answer(UUID id, boolean enabled) {
        if (id == null) return;
        Probe probe = probes.get(id);
        if (probe != null && !expired(probe)) probe.enabled = enabled;
    }

    /** Lo que ha contestado la app, o null si todavía no ha contestado (o la consulta no es de esta cuenta). */
    public Boolean result(UUID userId, UUID id) {
        Probe probe = id == null ? null : probes.get(id);
        if (probe == null || expired(probe) || !probe.userId.equals(userId)) return null;
        return probe.enabled;
    }

    private boolean expired(Probe probe) {
        return probe.createdAt.plus(LIFETIME).isBefore(clock.instant());
    }

    private void cleanUp() {
        probes.values().removeIf(this::expired);
    }
}

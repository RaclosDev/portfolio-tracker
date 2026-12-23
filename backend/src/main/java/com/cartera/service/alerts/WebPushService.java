package com.cartera.service.alerts;

import com.cartera.dto.alerts.AlertDtos.PushDevice;
import com.cartera.dto.alerts.AlertDtos.PushKey;
import com.cartera.dto.alerts.AlertDtos.PushPayload;
import com.cartera.dto.alerts.AlertDtos.SendResult;
import com.cartera.dto.alerts.AlertDtos.Subscription;
import com.cartera.exception.ApiException;
import com.cartera.service.Quotas;
import com.cartera.model.PushSubscription;
import com.cartera.repository.PushSubscriptionRepository;
import lombok.extern.slf4j.Slf4j;
import nl.martijndwars.webpush.Notification;
import nl.martijndwars.webpush.PushService;
import nl.martijndwars.webpush.Urgency;
import org.apache.http.HttpResponse;
import org.bouncycastle.jce.provider.BouncyCastleProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

import java.net.URI;
import java.security.GeneralSecurityException;
import java.security.Security;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * Notificaciones Web Push: el navegador de cada dispositivo (móvil, tablet, PC) se suscribe y el servidor le envía
 * los avisos aunque la web esté cerrada. Sin claves VAPID configuradas no se envía nada.
 */
@Slf4j
@Service
public class WebPushService {

    private static final int TTL_SECONDS = 6 * 3600;
    /** Lo que se espera, como mucho, la respuesta de un servicio de push. */
    private static final long SEND_TIMEOUT_SECONDS = 15;
    static final String NATIVE_KEY = "fcm";
    static final String NATIVE_LABEL = "Android · app";
    /**
     * Servicios push de los navegadores (Chrome/Edge/Android, Firefox, Windows, Safari/iOS). Solo a ellos se
     * envía: con un endpoint cualquiera, el servidor haría peticiones a la dirección que eligiera el usuario (SSRF).
     */
    private static final List<String> PUSH_HOSTS = List.of("fcm.googleapis.com", "android.googleapis.com",
            ".push.services.mozilla.com", ".notify.windows.com", ".push.apple.com");

    private final PushSubscriptionRepository subscriptions;
    private final JsonMapper json;
    private final String publicKey;
    private final PushService sender;
    private final AlertWatchStatus status;
    /** Móviles con la app de Android (endpoint {@code fcm-token:…}). */
    private final FcmSender fcm;

    public WebPushService(PushSubscriptionRepository subscriptions, JsonMapper json, AlertWatchStatus status,
                          FcmSender fcm,
                          @Value("${app.push.vapid-public-key:}") String publicKey,
                          @Value("${app.push.vapid-private-key:}") String privateKey,
                          @Value("${app.push.vapid-subject}") String subject) throws GeneralSecurityException {
        this.subscriptions = subscriptions;
        this.json = json;
        this.status = status;
        this.fcm = fcm;
        boolean enabled = !publicKey.isBlank() && !privateKey.isBlank();
        this.publicKey = enabled ? publicKey : null;
        if (enabled && Security.getProvider(BouncyCastleProvider.PROVIDER_NAME) == null) {
            Security.addProvider(new BouncyCastleProvider());
        }
        this.sender = enabled ? new PushService(publicKey, privateKey, subject) : null;
    }

    public boolean enabled() {
        return sender != null;
    }

    /** Si se pueden enviar avisos a la app de Android por FCM. */
    public boolean nativeEnabled() {
        return fcm.isEnabled();
    }

    public PushKey key() {
        return new PushKey(publicKey, enabled(), nativeEnabled());
    }

    /** Alta o actualización del dispositivo (el mismo endpoint pasa al usuario que se suscribe ahora). */
    @Transactional
    public void subscribe(UUID userId, Subscription sub, String label) {
        if (!enabled()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Las notificaciones no están configuradas en el servidor.");
        }
        if (!allowedEndpoint(sub.endpoint())) {
            throw ApiException.badRequest("endpoint: no es de un servicio de notificaciones conocido");
        }
        PushSubscription s = subscriptions.findByEndpoint(sub.endpoint()).orElseGet(PushSubscription::new);
        // Un dispositivo nuevo (o que pasa de otra cuenta a esta) cuenta; renovar uno ya registrado no.
        if (!userId.equals(s.getUserId())) {
            Quotas.check(subscriptions.countByUserId(userId) + 1, Quotas.MAX_PUSH_DEVICES, "dispositivos con avisos");
        }
        s.setUserId(userId);
        s.setEndpoint(sub.endpoint());
        s.setP256dh(sub.keys().p256dh());
        s.setAuth(sub.keys().auth());
        s.setLabel(label == null || label.isBlank() ? null : label.trim());
        subscriptions.save(s);
    }

    /**
     * Alta del móvil con la app de Android (su token de FCM). El token solo lo conoce la app de ese móvil, que lo
     * pasa a la web en la URL: si estaba con otra cuenta (cambio de sesión en el mismo móvil), pasa a esta.
     */
    @Transactional
    public void subscribeNative(UUID userId, String token) {
        if (!FcmSender.isValidToken(token)) throw ApiException.badRequest("token: no es un dispositivo válido");
        if (!nativeEnabled()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Los avisos de la app no están configurados en el servidor.");
        }
        String endpoint = FcmSender.endpointFor(token);
        PushSubscription s = subscriptions.findByEndpoint(endpoint).orElseGet(PushSubscription::new);
        if (!userId.equals(s.getUserId())) {
            Quotas.check(subscriptions.countByUserId(userId) + 1, Quotas.MAX_PUSH_DEVICES, "dispositivos con avisos");
        }
        s.setUserId(userId);
        s.setEndpoint(endpoint);
        // La tabla no admite claves vacías y los móviles con la app no usan las de Web Push.
        s.setP256dh(NATIVE_KEY);
        s.setAuth(NATIVE_KEY);
        s.setLabel(NATIVE_LABEL);
        subscriptions.save(s);
    }

    @Transactional
    public void unsubscribeNative(UUID userId, String token) {
        if (FcmSender.isValidToken(token)) subscriptions.deleteByEndpoint(userId, FcmSender.endpointFor(token));
    }

    /**
     * Al cerrar las sesiones de la cuenta: sus móviles con la app dejan de recibir avisos, que ya no son de quien los
     * tiene en la mano. Al volver a entrar, la web los registra sola. {@code keepToken}: el móvil que conserva su
     * sesión (el que cambia la contraseña), o null.
     */
    @Transactional
    public void unsubscribeAllNative(UUID userId, String keepToken) {
        subscriptions.deleteNativeExcept(userId, FcmSender.isValidToken(keepToken) ? FcmSender.endpointFor(keepToken) : "");
    }

    /**
     * Firebase ha cambiado el token de un móvil: su registro pasa al nuevo. Lo autoriza conocer el anterior, que solo
     * tienen esa app y el servidor. Un móvil que no está registrado no se da de alta aquí.
     */
    @Transactional
    public void renewNative(String previous, String token) {
        if (!FcmSender.isValidToken(previous) || !FcmSender.isValidToken(token) || previous.equals(token)) return;
        subscriptions.findByEndpoint(FcmSender.endpointFor(previous)).ifPresent(s -> {
            String endpoint = FcmSender.endpointFor(token);
            if (subscriptions.findByEndpoint(endpoint).isPresent()) {
                subscriptions.delete(s); // la web ya había registrado el nuevo
                return;
            }
            s.setEndpoint(endpoint);
            subscriptions.save(s);
        });
    }

    @Transactional
    public void unsubscribe(UUID userId, String endpoint) {
        subscriptions.deleteByEndpoint(userId, endpoint);
    }

    @Transactional
    public void remove(UUID userId, Long id) {
        if (subscriptions.deleteOwned(userId, id) == 0) throw ApiException.notFound("Dispositivo no encontrado.");
    }

    @Transactional(readOnly = true)
    public List<PushDevice> devices(UUID userId) {
        return subscriptions.findByUserIdOrderByCreatedAtAsc(userId).stream()
                .map(s -> new PushDevice(s.getId(), s.getLabel(), AlertRules.iso(s.getCreatedAt()),
                        s.getLastOkAt() == null ? null : AlertRules.iso(s.getLastOkAt()), host(s.getEndpoint())))
                .toList();
    }

    /** Envía a todos los dispositivos del usuario. Los que ya no existen (desinstalados, permiso retirado) se borran. */
    public SendResult sendAll(UUID userId, PushPayload payload) {
        if (!enabled() && !nativeEnabled()) return new SendResult(0, 0);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("title", payload.title());
        body.put("body", payload.body());
        if (payload.tag() != null) body.put("tag", payload.tag());
        if (payload.url() != null) body.put("url", payload.url());
        // El service worker solo la enseña si el dispositivo sigue con la sesión de este usuario.
        body.put("accountId", userId.toString());
        String text = json.writeValueAsString(body);
        int sent = 0;
        int failed = 0;
        for (PushSubscription s : subscriptions.findByUserIdOrderByCreatedAtAsc(userId)) {
            if (FcmSender.isNativeEndpoint(s.getEndpoint())) {
                FcmSender.Result result = fcm.send(s.getEndpoint(), text, TTL_SECONDS);
                if (result == FcmSender.Result.SENT) {
                    sent++;
                    status.pushOk(Instant.now());
                    subscriptions.markOk(s.getId(), Instant.now());
                } else {
                    failed++;
                    status.pushFailed(Instant.now(), "app de Android: " + result);
                    if (result == FcmSender.Result.GONE) subscriptions.deleteById(s.getId());
                }
                continue;
            }
            if (!enabled()) continue;
            if (!allowedEndpoint(s.getEndpoint())) {
                failed++;
                status.pushFailed(Instant.now(), "servicio de push no admitido");
                continue;
            }
            try {
                Notification n = Notification.builder().endpoint(s.getEndpoint()).userPublicKey(s.getP256dh())
                        .userAuth(s.getAuth()).payload(text).ttl(TTL_SECONDS).urgency(Urgency.HIGH).build();
                int code = send(n);
                if (code >= 200 && code < 300) {
                    sent++;
                    status.pushOk(Instant.now());
                    subscriptions.markOk(s.getId(), Instant.now());
                    continue;
                }
                failed++;
                status.pushFailed(Instant.now(), host(s.getEndpoint()) + ": HTTP " + code);
                if (code == 404 || code == 410) subscriptions.deleteById(s.getId());
                else log.warn("No se pudo enviar una notificación a {}: HTTP {}", host(s.getEndpoint()), code);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                failed++;
                break;
            } catch (Exception e) {
                failed++;
                status.pushFailed(Instant.now(), host(s.getEndpoint()) + ": " + e.getClass().getSimpleName());
                log.warn("No se pudo enviar una notificación a {}: {}", host(s.getEndpoint()), e.toString());
            }
        }
        return new SendResult(sent, failed);
    }

    /**
     * Envía con tiempo máximo. {@code PushService.send} espera la respuesta sin límite: un servicio de push que no
     * contestase dejaba parada la vuelta de avisos, que atiende a todos los usuarios en el mismo hilo.
     */
    private int send(Notification n) throws Exception {
        Future<HttpResponse> pending = sender.sendAsync(n);
        try {
            return pending.get(SEND_TIMEOUT_SECONDS, TimeUnit.SECONDS).getStatusLine().getStatusCode();
        } catch (TimeoutException e) {
            pending.cancel(true);
            throw e;
        }
    }

    static boolean allowedEndpoint(String endpoint) {
        try {
            URI uri = URI.create(endpoint);
            String h = uri.getHost();
            if (!"https".equals(uri.getScheme()) || h == null || uri.getPort() != -1 || uri.getUserInfo() != null) {
                return false;
            }
            String host = h.toLowerCase(java.util.Locale.ROOT);
            return PUSH_HOSTS.stream().anyMatch(a -> a.startsWith(".") ? host.endsWith(a) : host.equals(a));
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private static String host(String endpoint) {
        if (FcmSender.isNativeEndpoint(endpoint)) return NATIVE_LABEL;
        try {
            String h = URI.create(endpoint).getHost();
            return h == null ? "" : h;
        } catch (IllegalArgumentException e) {
            return "";
        }
    }
}

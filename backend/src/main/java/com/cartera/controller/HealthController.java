package com.cartera.controller;

import com.cartera.config.CurrentUser;
import com.cartera.exception.ApiException;
import com.cartera.service.alerts.AlertWatchStatus;
import com.cartera.service.alerts.WebPushService;
import com.cartera.service.auth.PasswordAuthService;
import com.cartera.service.market.MarketService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.lang.management.MemoryPoolMXBean;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Comprobación de vida que usan el frontend (aviso de nueva versión) y el monitor externo (UptimeRobot, cada 5 min y
 * sin credenciales).
 *
 * <p><b>Público</b>: solo {@code ok} y {@code version} (y {@code problem} cuando {@code ok} es false). Es todo lo que
 * necesitan la web y el monitor. A quien puede ver el detalle se le añade {@code detailAvailable: true}.
 *
 * <p><b>Detalle</b> ({@code GET /api/health?detail=1}): memoria, hilos, estado del vigilante de avisos (con la pila de
 * la vuelta en curso si se atasca) y estado de cada fuente de mercado con su último error. Antes era público; ya no,
 * porque los errores de las fuentes llevan la URL que se pedía, y esa URL a veces lleva el símbolo que estaba
 * consultando un usuario. Solo lo ve la cuenta propietaria ({@code APP_OWNER_EMAIL}) con su sesión, o quien mande la
 * cabecera {@code X-Health-Key} con el valor de {@code HEALTH_DETAIL_KEY} (para pedirlo con curl; sin esa variable,
 * solo con sesión de propietario).
 *
 * <p><b>{@code ok: false} y 503</b>: cuando la vuelta de avisos en curso lleva más de {@code ALERTS_STALLED_MINUTES}
 * (5 por defecto) sin terminar. Una vuelta dura segundos; si lleva minutos, nadie está recibiendo avisos y antes no
 * se enteraba nadie. Con el 503 el monitor externo avisa al dueño. No da falsos positivos al arrancar ni con
 * {@code ALERTS_SCHEDULER=false} (no hay vuelta en curso), ni de noche o en fin de semana (las vueltas siguen dando,
 * solo que casi sin trabajo). El vigilante de cuelgues ({@code HangWatchdog}) no mira esta ruta sino
 * {@code /actuator/health/liveness}, y Render no tiene {@code healthCheckPath}: este 503 no reinicia nada.
 */
@Slf4j
@RestController
public class HealthController {

    static final String KEY_HEADER = "X-Health-Key";
    /** Una clave más corta se podría adivinar probando: no se acepta. */
    static final int MIN_KEY_LENGTH = 16;

    private final MarketService market;
    private final String version;
    private final AlertWatchStatus alerts;
    private final WebPushService push;
    private final boolean schedulerEnabled;
    private final String ownerEmail;
    private final byte[] detailKey;
    private final Duration stalledAfter;

    public HealthController(MarketService market, @Value("${app.version}") String version, AlertWatchStatus alerts,
                            WebPushService push, @Value("${app.alerts.scheduler-enabled:false}") boolean schedulerEnabled,
                            @Value("${app.owner.email:}") String ownerEmail,
                            @Value("${app.health.detail-key:${HEALTH_DETAIL_KEY:}}") String detailKey,
                            @Value("${app.alerts.stalled-minutes:${ALERTS_STALLED_MINUTES:5}}") long stalledMinutes) {
        this.market = market;
        this.alerts = alerts;
        this.push = push;
        this.schedulerEnabled = schedulerEnabled;
        this.version = version.matches("[0-9a-f]{8,40}") ? version.substring(0, 7) : version;
        this.ownerEmail = ownerEmail == null || ownerEmail.isBlank() ? null : PasswordAuthService.normalizeEmail(ownerEmail);
        String key = detailKey == null ? "" : detailKey.trim();
        if (!key.isEmpty() && key.length() < MIN_KEY_LENGTH) {
            log.warn("HEALTH_DETAIL_KEY tiene menos de {} caracteres y no se usa: el detalle de /api/health queda solo "
                    + "para la sesión de la cuenta propietaria.", MIN_KEY_LENGTH);
            key = "";
        }
        this.detailKey = key.isEmpty() ? null : key.getBytes(StandardCharsets.UTF_8);
        // 0 o menos: nunca se da por atascado.
        this.stalledAfter = stalledMinutes > 0 ? Duration.ofMinutes(stalledMinutes) : null;
    }

    @GetMapping("/api/health")
    public ResponseEntity<Map<String, Object>> health(@AuthenticationPrincipal CurrentUser user,
                                                      @RequestParam(required = false) String detail,
                                                      @RequestHeader(value = KEY_HEADER, required = false) String key) {
        boolean allowed = mayReadDetail(user, key);
        if (detail != null && !allowed) {
            throw ApiException.forbidden("El detalle del estado solo lo ve la cuenta propietaria.");
        }
        boolean stalled = stalledAfter != null && alerts.stalled(Instant.now(), stalledAfter);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", !stalled);
        out.put("version", version);
        if (stalled) out.put("problem", "avisos-atascados");
        // Solo a quien puede pedirlo: así Ajustes enseña «Estado del servidor» a la cuenta propietaria y a nadie más.
        if (allowed) out.put("detailAvailable", true);
        if (detail != null) {
            out.put("provider", market.providerId());
            // Los contadores de «alerts» empiezan en cada arranque: esta hora dice desde cuándo cuentan.
            out.put("startedAt", Instant.ofEpochMilli(ManagementFactory.getRuntimeMXBean().getStartTime()).toString());
            out.put("alerts", alerts.snapshot(schedulerEnabled, push.enabled()));
            out.put("market", market.diagnostics());
            out.put("memory", memory());
        }
        return ResponseEntity.status(stalled ? HttpStatus.SERVICE_UNAVAILABLE : HttpStatus.OK).body(out);
    }

    /** La cuenta propietaria con su sesión, o la clave del monitor en la cabecera (comparada en tiempo constante). */
    private boolean mayReadDetail(CurrentUser user, String key) {
        if (user != null && ownerEmail != null && ownerEmail.equals(user.email())) return true;
        return detailKey != null && key != null && MessageDigest.isEqual(detailKey, key.getBytes(StandardCharsets.UTF_8));
    }

    /** Memoria de la JVM en MB: para ver qué ocupa antes de tocar los límites del contenedor. */
    static Map<String, Object> memory() {
        Map<String, Object> out = new LinkedHashMap<>();
        var mem = ManagementFactory.getMemoryMXBean();
        out.put("heapUsedMb", mb(mem.getHeapMemoryUsage().getUsed()));
        out.put("heapCommittedMb", mb(mem.getHeapMemoryUsage().getCommitted()));
        out.put("heapMaxMb", mb(mem.getHeapMemoryUsage().getMax()));
        out.put("nonHeapCommittedMb", mb(mem.getNonHeapMemoryUsage().getCommitted()));
        for (MemoryPoolMXBean pool : ManagementFactory.getMemoryPoolMXBeans()) {
            if (pool.getName().equals("Metaspace")) out.put("metaspaceMb", mb(pool.getUsage().getCommitted()));
        }
        out.put("threads", ManagementFactory.getThreadMXBean().getThreadCount());
        long rss = rssMb();
        if (rss >= 0) out.put("rssMb", rss);
        return out;
    }

    /**
     * Memoria real del proceso (lo que Render compara con los 512 MB): heap, metaspace, pilas de hilos y memoria
     * nativa juntos. Solo en Linux; -1 si no se puede leer.
     */
    static long rssMb() {
        try {
            for (String line : Files.readAllLines(Path.of("/proc/self/status"))) {
                if (line.startsWith("VmRSS:")) return Long.parseLong(line.replaceAll("\\D", "")) / 1024;
            }
        } catch (IOException | RuntimeException e) {
            // Sin /proc (Windows, macOS): no se informa.
        }
        return -1;
    }

    private static long mb(long bytes) {
        return bytes < 0 ? -1 : bytes / (1024 * 1024);
    }
}

package com.cartera.controller;

import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.ResponseEntity;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.TimeUnit;

/**
 * Tiempos de carga y respuesta de las visitas reales (LCP, INP y CLS), separados por móvil y escritorio y por pantalla.
 * Solo se cuentan en memoria, por tramos: ni cuenta, ni IP, ni ruta completa. Cada seis horas y al apagarse dejan una
 * línea en el registro con el percentil 75 y el número de visitas; la base de datos no se toca (Neon sigue dormida).
 */
@Slf4j
@RestController
public class WebVitalsController {

    static final Set<String> DEVICES = Set.of("movil", "escritorio");
    static final Set<String> PAGES = Set.of("portada", "demo", "lista", "cartera", "otra");
    /** Límite superior de cada tramo; lo que pasa del último va a uno más. Los objetivos (2.500, 200 y 0,1) son borde. */
    static final double[] LCP_MS = {500, 1000, 1500, 2000, 2500, 3000, 4000, 6000, 10_000};
    static final double[] INP_MS = {50, 100, 150, 200, 300, 500, 1000, 2000};
    static final double[] CLS = {0.01, 0.05, 0.1, 0.15, 0.25, 0.5};

    /** Lo que no se pudo medir llega como null (Safari no da todas las medidas). */
    public record WebVitals(String device, String page, Double lcp, Double inp, Double cls) {}

    // Claves de listas cerradas: 2 dispositivos × 5 pantallas × 3 medidas, como mucho.
    private final Map<String, long[]> counts = new TreeMap<>();

    @PostMapping("/api/client-errors/vitals")
    public ResponseEntity<Void> report(@RequestBody WebVitals v) {
        if (v.device() == null || v.page() == null || !DEVICES.contains(v.device()) || !PAGES.contains(v.page())) {
            return ResponseEntity.badRequest().build();
        }
        String who = v.device() + " " + v.page() + " ";
        add(who + "LCP", LCP_MS, v.lcp());
        add(who + "INP", INP_MS, v.inp());
        add(who + "CLS", CLS, v.cls());
        return ResponseEntity.noContent().build();
    }

    private synchronized void add(String key, double[] limits, Double value) {
        if (value == null || !Double.isFinite(value) || value < 0) return;
        int i = 0;
        while (i < limits.length && value > limits[i]) i++;
        counts.computeIfAbsent(key, k -> new long[limits.length + 1])[i]++;
    }

    @Scheduled(initialDelay = 6, fixedDelay = 6, timeUnit = TimeUnit.HOURS)
    @PreDestroy
    public void flush() {
        String line = summary();
        if (!line.isEmpty()) log.info("Tiempos de las visitas (percentil 75): {}", line);
    }

    /** «movil lista LCP ≤2500 (12 visitas)…» y pone los contadores a cero. */
    synchronized String summary() {
        StringBuilder out = new StringBuilder();
        counts.forEach((key, buckets) -> {
            double[] limits = key.endsWith("LCP") ? LCP_MS : key.endsWith("INP") ? INP_MS : CLS;
            long total = 0;
            for (long n : buckets) total += n;
            long seen = 0;
            int i = -1;
            while (seen < Math.ceil(total * 0.75)) seen += buckets[++i];
            if (!out.isEmpty()) out.append("; ");
            out.append(key).append(i < limits.length ? " ≤" + text(limits[i]) : " >" + text(limits[limits.length - 1]))
                    .append(" (").append(total).append(')');
        });
        counts.clear();
        return out.toString();
    }

    private static String text(double limit) {
        return limit == Math.rint(limit) ? String.valueOf((long) limit) : String.valueOf(limit);
    }
}

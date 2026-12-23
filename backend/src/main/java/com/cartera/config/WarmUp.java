package com.cartera.config;

import com.cartera.controller.BootstrapController;
import com.cartera.model.User;
import com.cartera.repository.UserRepository;
import com.cartera.dto.portfolio.OperationResponse;
import com.cartera.service.auth.PasskeyService;
import com.cartera.service.market.CompanyLogoService;
import com.cartera.service.market.DemoPayload;
import com.cartera.service.portfolio.PortfolioService;
import com.cartera.util.AppThreads;
import java.io.IOException;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.SmartLifecycle;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * Calienta la app antes de abrir el puerto. Render pasa el tráfico a la instancia nueva en cuanto el puerto acepta
 * conexiones, y con 0,1 CPU la primera visita tras desplegar pagaba la JVM fría: 30 s en cargar. Aquí se construye
 * la primera pantalla de cada cuenta (consultas, cotizaciones a la caché, JSON) mientras la versión anterior sigue
 * atendiendo, y la demo pública (precios, velas de cinco años y su JSON). Al final, los cierres de la gráfica de
 * Evolución: sin ellos en memoria, la primera de cada cuenta tardaba unos 4 s. El servidor web arranca en una fase
 * posterior, así que espera a que esto termine.
 */
@Component
@ConditionalOnProperty(name = "app.warmup.enabled", havingValue = "true")
@RequiredArgsConstructor
@Slf4j
public class WarmUp implements SmartLifecycle {

    /** Tope de cuentas y de tiempo: un despliegue no debe quedarse colgado por una fuente de precios lenta. */
    private static final int MAX_USERS = 20;
    private static final long BUDGET_MS = 90_000;
    /** Tope de las gráficas, de todas a la vez: tras un reinicio no hay versión anterior atendiendo y esto se espera. */
    static final long HISTORY_BUDGET_MS = 20_000;
    private static final ZoneId MADRID = ZoneId.of("Europe/Madrid");

    private final UserRepository users;
    private final BootstrapController bootstrap;
    private final JwtUtil jwt;
    private final JsonMapper json;
    private final DemoPayload demo;
    private final CompanyLogoService logos;
    private final PortfolioService portfolio;
    private final PasskeyService passkeys;
    private volatile boolean running;

    @Override
    public void start() {
        long t0 = System.currentTimeMillis();
        int done = 0;
        Map<UUID, List<OperationResponse>> withPortfolio = new LinkedHashMap<>();
        try {
            for (User u : users.findAll(PageRequest.of(0, MAX_USERS))) {
                if (System.currentTimeMillis() - t0 > BUDGET_MS) break;
                try {
                    jwt.verify(jwt.generateAccessToken(u.getId(), u.getEmail()));
                    BootstrapController.Bootstrap first = bootstrap.get(new CurrentUser(u.getId(), u.getEmail()), null, null);
                    json.writeValueAsBytes(first);
                    if (!first.portfolio().operations().isEmpty()) withPortfolio.put(u.getId(), first.portfolio().operations());
                    done++;
                } catch (RuntimeException e) {
                    log.warn("Calentamiento: falló la cuenta {}: {}", u.getId(), e.toString());
                }
            }
        } catch (RuntimeException e) {
            log.warn("Calentamiento interrumpido: {}", e.toString());
        }
        log.info("Calentamiento: {} cuentas en {} ms", done, System.currentTimeMillis() - t0);
        try {
            logos.warmUp();
        } catch (RuntimeException e) {
            log.warn("Calentamiento: fallaron los logos: {}", e.toString());
        }
        try {
            passkeys.warmUp();
        } catch (IOException | RuntimeException e) {
            log.warn("Calentamiento: falló la entrada con huella: {}", e.toString());
        }
        // La demo pública: precios, velas y su JSON listos antes de la primera visita.
        long t1 = System.currentTimeMillis();
        try {
            demo.quotes();
            demo.full();
            log.info("Calentamiento: demo en {} ms", System.currentTimeMillis() - t1);
        } catch (RuntimeException e) {
            log.warn("Calentamiento: falló la demo: {}", e.toString());
        }
        warmHistories(withPortfolio, t0);
        running = true;
    }

    /**
     * El histórico de un año de cada cuenta, el que abre la gráfica. En otro hilo y con la espera limitada: si los cierres
     * guardados están pasados se piden a la fuente, y una lenta no puede retrasar la apertura del puerto (lo que falte
     * sigue por detrás).
     */
    private void warmHistories(Map<UUID, List<OperationResponse>> accounts, long t0) {
        long started = System.currentTimeMillis();
        long budget = Math.min(HISTORY_BUDGET_MS, BUDGET_MS - (started - t0));
        if (accounts.isEmpty() || budget <= 0) return;
        CompletableFuture<Void> all = new CompletableFuture<>();
        AppThreads.start("calentamiento-historico", () -> {
            try {
                accounts.forEach((id, operations) -> {
                    if (System.currentTimeMillis() - started > budget) return;
                    try {
                        LocalDate today = LocalDate.now(MADRID);
                        portfolio.history(id, historyFrom(operations, today), today, null);
                    } catch (RuntimeException e) {
                        log.warn("Calentamiento: falló el histórico de la cuenta {}: {}", id, e.toString());
                    }
                });
            } finally {
                // También si el hilo muere por un Error: el arranque no se queda esperando hasta agotar el tope.
                all.complete(null);
            }
        });
        try {
            all.get(budget, TimeUnit.MILLISECONDS);
            log.info("Calentamiento: histórico de {} cuentas en {} ms", accounts.size(), System.currentTimeMillis() - started);
        } catch (TimeoutException e) {
            log.info("Calentamiento: el histórico sigue por detrás tras {} ms", budget);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (java.util.concurrent.ExecutionException e) {
            log.warn("Calentamiento: falló el histórico: {}", e.toString());
        }
    }

    /** Desde cuándo lo pide la web al abrir la gráfica ({@code periodStart('1y')}): un año, o la primera operación. */
    static LocalDate historyFrom(List<OperationResponse> operations, LocalDate today) {
        LocalDate year = today.minusYears(1);
        LocalDate first = operations.stream().map(o -> LocalDate.parse(o.date())).min(LocalDate::compareTo).orElse(year);
        return first.isAfter(year) ? first : year;
    }

    @Override
    public void stop() {
        running = false;
    }

    @Override
    public boolean isRunning() {
        return running;
    }

    /** Antes que el servidor web ({@code DEFAULT_PHASE - 2048}): el puerto no se abre hasta acabar. */
    @Override
    public int getPhase() {
        return 0;
    }
}

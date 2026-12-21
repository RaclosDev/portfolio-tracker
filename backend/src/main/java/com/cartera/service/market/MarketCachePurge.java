package com.cartera.service.market;

import com.cartera.repository.MarketCacheRepository;
import com.cartera.service.market.composition.CompositionService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.List;

/**
 * Limpieza nocturna de {@code market_cache}, que no tenía ninguna: la base de datos es de 0,5 GB y, llena, fallan
 * todas las escrituras. Qué se borra y qué no, en {@link MarketCacheRepository#purge}.
 */
@Slf4j
@Component
public class MarketCachePurge {

    /**
     * Lo que no se borra por viejo aunque su símbolo ya no lo tenga nadie:
     * <ul>
     *   <li>{@code quote}: la última cotización conocida, la reserva cuando ninguna fuente contesta. Una fila pequeña
     *       por símbolo.</li>
     *   <li>la composición de un fondo: «si todas las fuentes fallan, se muestra la última conocida» (README). Va
     *       por ISIN, que muchas veces no está guardado en el valor sino que sale de la cotización, así que aquí no
     *       se puede saber quién la sigue usando.</li>
     *   <li>la ficha, el ticker de un ISIN y la dirección del logo: filas mínimas, y volver a pedirlas gasta el
     *       cupo de APIs con límite (OpenFIGI, Financial Hub).</li>
     * </ul>
     * Lo demás (históricos, velas, dividendos, consenso y los tipos de versiones anteriores que ya nadie lee) es lo
     * que ocupa y se puede volver a pedir.
     */
    static final List<String> KEPT_KINDS = List.of("quote", "profile", CompositionService.KIND,
            CompositionService.ISIN_TICKER_KIND, FinancialHubProvider.LOGO_KIND);
    /** Filas por borrado: una pasada no retiene la base de datos con un borrado enorme. */
    static final int BATCH = 2_000;
    /** Borrados por noche, como mucho: lo que quede se va la noche siguiente. */
    static final int MAX_BATCHES = 10;

    private final MarketCacheRepository cache;
    private final int days;

    public MarketCachePurge(MarketCacheRepository cache, @Value("${app.market.cache-purge-days:90}") int days) {
        this.cache = cache;
        this.days = days;
    }

    /** De madrugada, con las demás limpiezas: la base de datos se despierta una sola vez. */
    @Scheduled(cron = "0 25 4 * * *")
    public void purge() {
        if (days <= 0) return;
        int total = 0;
        for (int i = 0; i < MAX_BATCHES; i++) {
            int deleted = cache.purge(days, KEPT_KINDS, BATCH);
            total += deleted;
            if (deleted < BATCH) break;
        }
        if (total > 0) log.info("Caché de mercado: {} filas de más de {} días que ya no usa nadie, borradas", total, days);
    }
}

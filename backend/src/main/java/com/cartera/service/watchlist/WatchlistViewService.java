package com.cartera.service.watchlist;

import com.cartera.dto.ItemResponse;
import com.cartera.dto.ListResponse;
import com.cartera.dto.Settings;
import com.cartera.dto.VisitedResponse;
import com.cartera.dto.WatchlistView;
import com.cartera.dto.market.AnalystTargets;
import com.cartera.dto.market.Quote;
import com.cartera.model.WatchList;
import com.cartera.repository.WatchItemRepository;
import com.cartera.service.SettingsService;
import com.cartera.service.VisitedService;
import com.cartera.service.market.MarketService;
import com.cartera.service.market.YahooProvider;
import com.github.benmanes.caffeine.cache.Caffeine;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

/** Monta una lista en pantalla: cotizaciones, consenso de analistas, tipos de cambio y cálculos de cada fila. */
@Slf4j
@Service
@RequiredArgsConstructor
public class WatchlistViewService {

    public static final long VISITED_LIST_ID = -1;
    public static final String VISITED_LIST_NAME = "Visitados";
    private static final ZoneId MADRID = ZoneId.of("Europe/Madrid");
    /** Tras un fallo al guardar un ISIN no se intenta guardar ninguno durante este rato. */
    static final java.time.Duration ISIN_RETRY = java.time.Duration.ofMinutes(5);

    private final WatchListService lists;
    private final WatchItemRepository items;
    private final VisitedService visited;
    private final SettingsService settings;
    private final MarketService market;
    private final TransactionTemplate tx;
    /**
     * ISIN ya guardados en la base de datos (valor@ISIN). El vigilante trabaja con los valores en memoria, que siguen
     * sin ISIN hasta la recarga: sin esta marca escribiría lo mismo cada 10 s y la base de datos no podría dormirse.
     */
    private final Set<String> isinsSaved = java.util.Collections.newSetFromMap(
            Caffeine.newBuilder().maximumSize(20_000).<String, Boolean>build().asMap());
    /** Hasta cuándo no se guardan ISIN porque el último intento falló (la base de datos no contesta). */
    private volatile Instant isinWritesPausedUntil = Instant.MIN;

    /**
     * {@code maxAgeMs}: antigüedad máxima de los precios (más corta con la lista en pantalla), o null para la normal.
     * Sin transacción: las llamadas a mercado tardan y no deben retener una conexión del pool mientras tanto.
     */
    public WatchlistView view(UUID userId, Long listId, boolean force, Long maxAgeMs) {
        return view(userId, listId, force, maxAgeMs, false);
    }

    /** {@code first}: la primera carga, con los últimos precios conocidos y sin esperar a la fuente ({@code renew}). */
    public WatchlistView view(UUID userId, Long listId, boolean force, Long maxAgeMs, boolean first) {
        WatchList list = lists.owned(userId, listId);
        List<ItemResponse> rows = items.findByListIdOrderByPositionAscIdAsc(listId).stream().map(ItemResponse::of).toList();
        return build(userId, new ListResponse(list.getId(), list.getName(), rows.size()), rows, force, maxAgeMs, first);
    }

    /**
     * Guarda en el valor el ISIN que trae la cotización. Es un extra (el logo no depende de qué fuente conteste la
     * próxima vez): si la base de datos no responde, la lista y los avisos siguen con el ISIN de la cotización. Antes un
     * fallo aquí tumbaba la lista entera y la comprobación de avisos del usuario. Tras un fallo no se insiste durante
     * unos minutos: cada intento espera una conexión, y el vigilante pasa por aquí cada 10 s.
     */
    private void saveIsin(String key, ItemResponse item, String isin) {
        Instant now = Instant.now();
        if (now.isBefore(isinWritesPausedUntil)) return;
        try {
            tx.executeWithoutResult(st -> items.fillIsin(item.id(), item.symbol(), isin));
            isinsSaved.add(key);
        } catch (RuntimeException e) {
            isinWritesPausedUntil = now.plus(ISIN_RETRY);
            log.warn("No se pudo guardar el ISIN de {}; se reintentará más tarde: {}", item.symbol(), e.toString());
        }
    }

    /** La lista «Visitados»: filas sin precios de compra montadas con lo abierto desde el buscador. */
    public WatchlistView visited(UUID userId, boolean force, Long maxAgeMs) {
        return visited(userId, force, maxAgeMs, false);
    }

    /** {@code first}: como en {@link #view(UUID, Long, boolean, Long, boolean)}. */
    public WatchlistView visited(UUID userId, boolean force, Long maxAgeMs, boolean first) {
        List<VisitedResponse> entries = visited.list(userId);
        List<ItemResponse> rows = new ArrayList<>();
        for (int i = 0; i < entries.size(); i++) {
            VisitedResponse e = entries.get(i);
            Instant at = Instant.parse(e.visitedAt());
            String name = e.name() == null || e.name().isEmpty() ? null : e.name();
            rows.add(new ItemResponse((long) -(i + 1), VISITED_LIST_ID, e.symbol(), null, e.isin(), name, List.of(),
                    null, null, null, null, false, null, null, List.of(), false, null, null, null, null, at, at));
        }
        return build(userId, new ListResponse(VISITED_LIST_ID, VISITED_LIST_NAME, rows.size()), rows, force, maxAgeMs, first);
    }

    private WatchlistView build(UUID userId, ListResponse list, List<ItemResponse> rows, boolean force, Long maxAgeMs,
                                boolean first) {
        Settings s = settings.get(userId);
        if (!first || force) return build(list, rows, s, force, maxAgeMs);
        AtomicBoolean renew = new AtomicBoolean();
        List<String> symbols = rows.stream().map(ItemResponse::symbol).toList();
        return build(list, rows, s, market.getLastQuotes(symbols, maxAgeMs != null ? maxAgeMs : market.quoteTtlMs(), renew), renew);
    }

    /** Cotizaciones de unos símbolos, de la misma caché que la lista. El vigilante pide así las de todas a la vez. */
    public Map<String, Quote> quotes(List<String> symbols, Long maxAgeMs) {
        if (symbols.isEmpty()) return Map.of();
        return market.getQuotes(symbols, false, maxAgeMs != null ? maxAgeMs : market.quoteTtlMs());
    }

    public WatchlistView build(ListResponse list, List<ItemResponse> rows, Settings s, boolean force, Long maxAgeMs) {
        List<String> symbols = rows.stream().map(ItemResponse::symbol).toList();
        return build(list, rows, s, market.getQuotes(symbols, force, maxAgeMs != null ? maxAgeMs : market.quoteTtlMs()));
    }

    /**
     * Monta la vista con datos que ya se tienen (el vigilante de avisos los guarda en memoria) y sus cotizaciones ya
     * pedidas: no lee nada de la base de datos, solo pide consenso y cambios a la caché de mercado.
     */
    public WatchlistView build(ListResponse list, List<ItemResponse> rows, Settings s, Map<String, Quote> quotes) {
        return build(list, rows, s, quotes, null);
    }

    private WatchlistView build(ListResponse list, List<ItemResponse> rows, Settings s, Map<String, Quote> quotes,
                                AtomicBoolean renew) {
        List<String> symbols = rows.stream().map(ItemResponse::symbol).toList();
        List<String> equities = symbols.stream().filter(sym -> {
            Quote q = quotes.get(sym);
            return !MarketService.NO_ANALYST_COVERAGE.contains(q == null || q.quoteType() == null ? "" : q.quoteType());
        }).toList();
        // El consenso cambia poco: no se fuerza su refresco (caché de horas).
        Map<String, AnalystTargets> targets = market.getTargets(equities, false);
        Set<String> fxStale = new LinkedHashSet<>();
        List<String> currencies = quotes.values().stream().map(Quote::currency).filter(Objects::nonNull).distinct().toList();
        Map<String, Double> fx = renew != null ? market.getLastFxRates(s.baseCurrency(), currencies, fxStale, renew)
                : market.getFxRates(s.baseCurrency(), currencies, null, fxStale);

        LocalDate today = LocalDate.now(MADRID);
        List<WatchlistView.Row> out = new ArrayList<>();
        for (ItemResponse item : rows) {
            Quote quote = quotes.get(item.symbol());
            AnalystTargets t = targets.get(item.symbol());
            Double fxRate = quote != null && quote.currency() != null ? fx.get(quote.currency()) : null;
            ItemResponse shown = item.name() != null || quote == null ? item : item.withName(quote.name());
            // Sin ISIN guardado, el de la cotización se queda en el valor: así el logo no depende de qué fuente
            // conteste la próxima vez (Yahoo no lo trae).
            if (item.isin() == null && quote != null && quote.isin() != null) {
                String saved = item.id() + "@" + quote.isin();
                if (item.id() > 0 && !isinsSaved.contains(saved)) saveIsin(saved, item, quote.isin());
                shown = shown.withIsin(quote.isin());
            }
            out.add(new WatchlistView.Row(shown, quote, t, Metrics.compute(item, quote, t, fxRate, s, today)));
        }
        return new WatchlistView(list, s, out, fx, List.copyOf(fxStale),
                YahooProvider.ISO_MS.format(Instant.now()), market.throttledUntilIso(),
                renew != null && renew.get() ? true : null);
    }
}

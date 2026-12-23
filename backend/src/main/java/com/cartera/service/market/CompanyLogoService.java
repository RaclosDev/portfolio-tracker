package com.cartera.service.market;

import com.cartera.repository.CompanyLogoRepository;
import com.cartera.repository.CompanyLogoRepository.Row;
import com.github.benmanes.caffeine.cache.Caffeine;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * Logo (SVG) de cada valor por ISIN, guardado en la base de datos: se descarga de Financial Hub la primera vez
 * que alguien lo pide y desde entonces se sirve desde aquí. Al caducar se sirve igualmente lo guardado y se
 * comprueba en segundo plano si ha cambiado, así que solo espera a la fuente la primera petición de cada ISIN.
 */
@Slf4j
@Service
public class CompanyLogoService {

    static final long DAY_MS = 86_400_000L;
    /** Cada cuánto se comprueba si el logo ha cambiado (su URL lleva el hash: si no cambia, no se descarga). */
    static final long RECHECK_MS = 7 * DAY_MS;
    /** Los que no tienen logo se vuelven a buscar antes: puede que la fuente lo añada. */
    static final long RECHECK_NONE_MS = DAY_MS;
    /** Un logo es un SVG de pocos KB; algo mucho mayor no es lo que esperamos. */
    static final int MAX_SVG_CHARS = 300_000;
    /**
     * Tope de los logos en memoria, en caracteres (un byte cada uno): 12 MB. Contando entradas, 2.000 logos de los
     * grandes cabían en teoría en 600 MB, más que el servidor entero.
     */
    static final long MEMORY_CHARS = 12_000_000;
    /** Logos que se traen de una vez de la base de datos con la primera petición, y el tamaño máximo de cada uno. */
    static final int WARM_ROWS = 400;
    static final int WARM_MAX_CHARS = 15_000;

    /** Lo que no puede ir en un SVG que servimos desde nuestro dominio: código o contenido HTML incrustado. */
    private static final Pattern UNSAFE = Pattern.compile(
            "<\\s*script|<\\s*foreignObject|javascript:|<!ENTITY|\\son[a-z]+\\s*=", Pattern.CASE_INSENSITIVE);

    /** Declaración XML y comentarios al principio del fichero. */
    private static final Pattern PROLOG = Pattern.compile("^(\\s*(<\\?xml[^>]*\\?>|<!--.*?-->))*\\s*", Pattern.DOTALL);

    private static final Map<String, String> HEADERS =
            Map.of("Accept", "image/svg+xml", "User-Agent", "watchlist (uso personal)");

    private final FinancialHubProvider financialHub;
    private final MarketHttp http;
    private final CompanyLogoRepository store;
    private final Executor background;

    /** Los más pedidos, para no ir a la base de datos en cada fila de cada tabla. */
    private final Map<String, Row> memory = Caffeine.newBuilder().maximumWeight(MEMORY_CHARS)
            .weigher((String isin, Row row) -> 300 + (row.svg() == null ? 0 : row.svg().length())).<String, Row>build().asMap();
    private final Object warming = new Object();
    private volatile boolean warmed;
    private final Set<String> refreshing = ConcurrentHashMap.newKeySet();

    @Autowired
    public CompanyLogoService(FinancialHubProvider financialHub, MarketHttp http, CompanyLogoRepository store) {
        // Un solo hilo: los logos de una lista caducan casi a la vez, y comprobarlos todos juntos se llevaba el
        // procesador (0,1 en Render) mientras el navegador esperaba los demás.
        this(financialHub, http, store, Executors.newSingleThreadExecutor(Thread.ofPlatform().daemon().name("logos").factory()));
    }

    CompanyLogoService(FinancialHubProvider financialHub, MarketHttp http, CompanyLogoRepository store, Executor background) {
        this.financialHub = financialHub;
        this.http = http;
        this.store = store;
        this.background = background;
    }

    /**
     * El SVG del logo, o null si el valor no tiene. Solo lanza excepción si nunca se ha visto ese ISIN y la
     * fuente falla: es pasajero y el navegador lo reintenta.
     */
    public String svg(String isin) {
        String key = isin.trim().toUpperCase(Locale.ROOT);
        Row row = memory.get(key);
        if (row == null) {
            warmUp();
            row = memory.get(key);
        }
        if (row == null) {
            row = store.find(key);
            if (row != null) memory.put(key, row);
        }
        if (row == null) return fetch(key, null).svg();
        if (stale(row, System.currentTimeMillis())) refreshLater(key, row);
        return row.svg();
    }

    /**
     * Los logos ya guardados de varios valores, para pintar una lista con una sola petición. Nunca espera a la fuente ni
     * busca valores nuevos: los que no están guardados (o son muy grandes) no salen y se piden de uno en uno. Con valor
     * null, los que se sabe que no tienen. Lo caducado se sirve y se comprueba en segundo plano, como en {@link #svg}.
     */
    public Map<String, String> saved(Collection<String> isins) {
        warmUp();
        Map<String, String> out = new HashMap<>();
        Set<String> unknown = new LinkedHashSet<>();
        long now = System.currentTimeMillis();
        for (String isin : isins) {
            String key = isin.trim().toUpperCase(Locale.ROOT);
            Row row = memory.get(key);
            if (row == null) unknown.add(key);
            else add(out, key, row, now);
        }
        store.findAll(unknown, WARM_MAX_CHARS).forEach((key, row) -> {
            memory.putIfAbsent(key, row);
            add(out, key, row, now);
        });
        return out;
    }

    private void add(Map<String, String> out, String key, Row row, long now) {
        if (row.svg() != null && row.svg().length() > WARM_MAX_CHARS) return;
        if (stale(row, now)) refreshLater(key, row);
        out.put(key, row.svg());
    }

    /**
     * Tras un arranque la memoria está vacía y el navegador pide los logos de toda la lista a la vez. Uno a uno eran
     * decenas de consultas por las 5 conexiones del pool, que además hay que abrir (con 0,1 CPU, solo eso pasa del
     * segundo). Se traen los más recientes en una consulta, en el calentamiento del arranque ({@code WarmUp}); sin él (en
     * local), con la primera petición, y las demás la esperan.
     */
    public void warmUp() {
        if (warmed) return;
        synchronized (warming) {
            if (warmed) return;
            Map<String, Row> recent = store.findRecent(WARM_ROWS, WARM_MAX_CHARS);
            recent.forEach(memory::putIfAbsent);
            warmed = true;
            log.info("Logos en memoria: {}", recent.size());
        }
    }

    static boolean stale(Row row, long now) {
        return now - row.checkedAtMillis() >= (row.svg() != null ? RECHECK_MS : RECHECK_NONE_MS);
    }

    private void refreshLater(String key, Row known) {
        if (!refreshing.add(key)) return;
        background.execute(() -> {
            try {
                fetch(key, known);
            } catch (RuntimeException e) {
                // Se queda lo guardado; se volverá a intentar en la siguiente petición.
                log.debug("No se pudo comprobar el logo de {}: {}", key, e.getMessage());
            } finally {
                refreshing.remove(key);
            }
        });
    }

    /** Busca el logo en la fuente y lo guarda; si ya teníamos ese mismo SVG, solo apunta la comprobación. */
    Row fetch(String key, Row known) {
        long now = System.currentTimeMillis();
        boolean hadLogo = known != null && known.svg() != null;
        String url = financialHub.logoUrl(key);
        Row row;
        if (url == null) {
            // Un logo que ya teníamos no se pierde porque una búsqueda no lo devuelva.
            row = hadLogo ? new Row(known.svg(), known.sourceUrl(), now) : new Row(null, null, now);
        } else if (hadLogo && url.equals(known.sourceUrl())) {
            row = new Row(known.svg(), url, now);
        } else {
            String svg = safeSvg(http.getText(url, HEADERS));
            if (svg == null) log.info("Logo de {} descartado: no es un SVG seguro ({})", key, url);
            row = svg == null && hadLogo ? new Row(known.svg(), known.sourceUrl(), now) : new Row(svg, url, now);
        }
        memory.put(key, row);
        store.save(key, row);
        return row;
    }

    /** El SVG tal cual si parece un logo sin nada ejecutable; null si no. */
    static String safeSvg(String body) {
        if (body == null) return null;
        String s = body.strip();
        if (s.isEmpty() || s.length() > MAX_SVG_CHARS) return null;
        // Delante del <svg> solo puede ir la declaración XML y comentarios (los de TradingView llevan uno).
        String start = PROLOG.matcher(s).replaceFirst("");
        if (!start.regionMatches(true, 0, "<svg", 0, 4)) return null;
        return UNSAFE.matcher(s).find() ? null : s;
    }
}

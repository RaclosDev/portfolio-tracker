package com.cartera.service.market;

import com.cartera.repository.CompanyLogoRepository;
import com.cartera.repository.CompanyLogoRepository.Row;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.util.Collections;
import java.util.LinkedHashMap;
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
    private static final int MEMORY_ENTRIES = 2_000;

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
    private final Map<String, Row> memory = Collections.synchronizedMap(new LinkedHashMap<>(256, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Row> eldest) {
            return size() > MEMORY_ENTRIES;
        }
    });
    private final Set<String> refreshing = ConcurrentHashMap.newKeySet();

    @Autowired
    public CompanyLogoService(FinancialHubProvider financialHub, MarketHttp http, CompanyLogoRepository store) {
        this(financialHub, http, store, Executors.newVirtualThreadPerTaskExecutor());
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
            row = store.find(key);
            if (row != null) memory.put(key, row);
        }
        if (row == null) return fetch(key, null).svg();
        if (stale(row, System.currentTimeMillis())) refreshLater(key, row);
        return row.svg();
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

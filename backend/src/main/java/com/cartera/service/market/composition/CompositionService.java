package com.cartera.service.market.composition;

import com.cartera.util.AppThreads;
import com.cartera.dto.market.FundComposition;
import com.cartera.dto.market.FundHolding;
import com.cartera.repository.MarketCacheRepository;
import com.cartera.service.market.MarketSourceException;
import com.cartera.service.market.OpenFigiClient;
import com.cartera.service.market.YahooProvider;
import com.cartera.util.Isin;
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.locks.ReentrantLock;

/**
 * Composición de fondos y ETF: qué empresas llevan dentro y con qué peso. Se prueban las fuentes en orden
 * (Financial Hub → extraETF → onvista → FT → Yahoo) y vale la primera que responde con datos coherentes.
 * Las posiciones que llegan solo con ISIN se completan con su ticker (OpenFIGI).
 */
@Slf4j
@Service
public class CompositionService {

    /** v3: Financial Hub da la cartera completa, también por ticker; las de antes solo tenían las 10 mayores. */
    public static final String KIND = "holdings-v3";
    public static final String ISIN_TICKER_KIND = "isin-ticker";
    /** ISIN con el que una fuente ha cotizado cada símbolo. */
    static final String SYMBOL_ISIN_KIND = "symbol-isin";
    /** Las gestoras publican la composición una vez al mes: una semana de caché; un día si ninguna fuente la tenía. */
    private static final long TTL_MS = 7 * 24 * 3_600_000L;
    private static final long EMPTY_TTL_MS = 24 * 3_600_000L;
    /** Lo que vale una composición si ha fallado una fuente mejor que la que la da: enseguida se vuelve a probar. */
    static final long RETRY_MS = 3_600_000L;
    /** Hasta cuándo se prefiere la guardada a una más corta de otra fuente: pasado un mes puede ser que el fondo haya cambiado. */
    static final long KEEP_MS = 30 * 24 * 3_600_000L;
    /** Un ISIN que OpenFIGI no conoce se vuelve a preguntar al cabo de un mes, por si lo ha dado de alta. */
    private static final long UNKNOWN_TICKER_TTL_MS = 30 * 24 * 3_600_000L;

    private final List<CompositionSource> sources;
    private final MarketCacheRepository cache;
    private final JsonMapper json;
    private final OpenFigiClient figi;
    private final Map<String, CompletableFuture<FundComposition>> pending = new ConcurrentHashMap<>();
    /** Cuánto espera una petición la composición que está trayendo otra antes de dejarlo (antes, sin fin). */
    long waitMs = 60_000;

    /** Una composición ya leída ({@code value} null: ninguna fuente la tiene), cuándo se consultó y hasta cuándo vale. */
    private record Known(FundComposition value, long fetchedAt, long validUntil) {
        Known(FundComposition value, long fetchedAt) {
            this(value, fetchedAt, fetchedAt + (value != null ? TTL_MS : EMPTY_TTL_MS));
        }
    }

    /**
     * Tope de las composiciones en memoria, en posiciones: unas 20.000 (una ocupa unos 220 bytes: 4 MB), que son
     * diez fondos de los grandes o cientos de los normales.
     */
    static final long MEM_MAX_HOLDINGS = 20_000;
    /**
     * Las composiciones ya leídas. Sin esto cada petición releía de la base de datos y volvía a analizar el JSON
     * entero, que desde que Financial Hub da la cartera completa son hasta 2.000 posiciones por fondo (cuando eran
     * las 10 mayores no se notaba). La base de datos sigue siendo donde se guarda; esto solo evita releerla.
     */
    private final Cache<String, Known> mem = Caffeine.newBuilder().maximumWeight(MEM_MAX_HOLDINGS)
            .weigher((String key, Known known) -> 1 + (known.value() == null ? 0 : known.value().holdings().size())).build();
    /** ISIN de cada símbolo (vacío: no se sabe), para que la clave de un fondo no dependa de qué fuente lo cotice hoy. */
    private final Cache<String, String> symbolIsin = Caffeine.newBuilder().maximumSize(10_000).build();
    /** Ticker de cada ISIN ya resuelto (el valor vacío es «OpenFIGI no lo conoce»). */
    private final Map<String, String> isinTicker = new ConcurrentHashMap<>();
    /**
     * Las consultas a OpenFIGI van de una en una (sin clave admite pocas por minuto), pero en segundo plano y no en el
     * camino de la petición: quien pide una composición espera como mucho {@link #figiWaitMs}, no a toda la cola.
     * ReentrantLock: viene de cuando había hilos virtuales (ver AppThreads); con hilos de plataforma vale igual.
     */
    private final ReentrantLock figiLock = new ReentrantLock();
    private final ExecutorService figiWorkers = AppThreads.perTask("figi");
    /** Cuánto se espera a OpenFIGI antes de servir la composición sin los tickers que falten (se completan después). */
    long figiWaitMs = 2_000;
    /** Los ISIN que ya se están preguntando, para no ponerlos otra vez en la cola con cada petición. */
    private final Set<String> figiAsked = ConcurrentHashMap.newKeySet();
    /** Si OpenFIGI deja de contestar (sin clave, 25 consultas por minuto), hasta cuándo no se le pregunta. */
    private volatile long figiPausedUntil;
    private static final long FIGI_PAUSE_MS = 60_000;

    public CompositionService(List<CompositionSource> sources, MarketCacheRepository cache, JsonMapper json, OpenFigiClient figi) {
        this.sources = sources;
        this.cache = cache;
        this.json = json;
        this.figi = figi;
    }

    /**
     * Apunta el ISIN que da la cotización de un símbolo: no todas las fuentes lo traen. Solo vale el de una fuente, no el
     * que escribe el usuario, porque lo comparten todas las cuentas.
     */
    public void rememberIsin(String symbol, String isin) {
        if (symbol == null || !Isin.isIsin(isin)) return;
        String sym = symbol.toUpperCase(Locale.ROOT);
        String code = isin.trim().toUpperCase(Locale.ROOT);
        if (code.equals(symbolIsin.getIfPresent(sym))) return;
        symbolIsin.put(sym, code);
        cache.save(SYMBOL_ISIN_KIND, sym, code);
    }

    private String rememberedIsin(String symbol) {
        if (symbol == null || symbol.isBlank()) return null;
        String isin = symbolIsin.get(symbol.toUpperCase(Locale.ROOT), sym -> {
            MarketCacheRepository.Row row = cache.find(SYMBOL_ISIN_KIND, sym);
            String saved = row != null ? text(row.data()) : null;
            return saved != null ? saved : "";
        });
        return isin.isEmpty() ? null : isin;
    }

    /** Composición de un fondo o ETF, de la primera fuente que la tenga. null si ninguna lo conoce. */
    public FundComposition getComposition(CompositionSource.Ref asked) {
        // El ISIN viene de lo que el usuario guardó en su valor: si no es un ISIN de verdad no se usa (ni como clave
        // de la caché compartida ni en las URL de las fuentes) y se busca por el símbolo.
        CompositionSource.Ref ref = new CompositionSource.Ref(
                Isin.isIsin(asked.isin()) ? asked.isin().trim().toUpperCase(Locale.ROOT) : rememberedIsin(asked.symbol()),
                asked.symbol());
        String raw = ref.isin() != null ? ref.isin() : ref.symbol();
        if (raw == null || raw.isBlank() || sources.isEmpty()) return null;
        String key = raw.toUpperCase(Locale.ROOT);
        CompletableFuture<FundComposition> mine = new CompletableFuture<>();
        CompletableFuture<FundComposition> running = pending.putIfAbsent(key, mine);
        if (running != null) return await(running);
        try {
            FundComposition value = withTickers(load(key, ref));
            mine.complete(value);
            return value;
        } catch (RuntimeException e) {
            mine.completeExceptionally(e);
            throw e;
        } finally {
            pending.remove(key, mine);
        }
    }

    private FundComposition await(CompletableFuture<FundComposition> running) {
        try {
            return running.get(waitMs, TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            throw new MarketSourceException("La consulta de la composición en curso no ha terminado a tiempo");
        } catch (ExecutionException e) {
            if (e.getCause() instanceof RuntimeException re) throw re;
            throw new IllegalStateException(e.getCause());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new MarketSourceException("Consulta interrumpida", e);
        }
    }

    private FundComposition load(String key, CompositionSource.Ref ref) {
        Known known = known(key);
        if (known != null && System.currentTimeMillis() < known.validUntil()) return known.value();
        boolean failed = false;
        for (CompositionSource source : sources) {
            try {
                CompositionSource.Result found = source.getComposition(ref);
                if (found == null) continue;
                FundComposition value = new FundComposition(found.holdings(), found.asOf(), source.id(),
                        YahooProvider.ISO_MS.format(Instant.now()));
                if (failed) return second(key, value, lastValue(known, key, ref));
                cache.save(KIND, key, value);
                mem.put(key, new Known(value, System.currentTimeMillis()));
                return value;
            } catch (RuntimeException e) {
                failed = true;
                log.warn("Sin composición de {} en {}; se prueba la siguiente fuente: {}", key, source.id(),
                        MarketSourceException.summary(e));
            }
        }
        // Mejor la última conocida que nada; «no existe» solo se recuerda si todas las fuentes han contestado.
        Known last = failed ? lastValue(known, key, ref) : known;
        if (last != null && last.value() != null) {
            mem.put(key, new Known(last.value(), last.fetchedAt(), System.currentTimeMillis() + RETRY_MS));
            return last.value();
        }
        if (!failed) {
            cache.save(KIND, key, null);
            mem.put(key, new Known(null, System.currentTimeMillis()));
        }
        return null;
    }

    /**
     * La composición de una fuente de reserva porque otra mejor ha fallado: suele traer solo las diez mayores. Se queda la
     * guardada si es más completa y, en los dos casos, dentro de una hora se vuelve a probar. No se escribe en la base de
     * datos: ahí sigue la última buena.
     */
    private FundComposition second(String key, FundComposition value, Known last) {
        long now = System.currentTimeMillis();
        boolean keep = last != null && last.value() != null && now - last.fetchedAt() < KEEP_MS
                && last.value().holdings().size() > value.holdings().size();
        Known chosen = new Known(keep ? last.value() : value, keep ? last.fetchedAt() : now, now + RETRY_MS);
        mem.put(key, chosen);
        return chosen.value();
    }

    /** Lo último que se sabe de una clave: en memoria o, si no está, en la base de datos. */
    private Known known(String key) {
        Known known = mem.getIfPresent(key);
        if (known != null) return known;
        MarketCacheRepository.Row row = cache.find(KIND, key);
        if (row == null) return null;
        known = new Known(row.data() != null && !row.data().isNull()
                ? json.treeToValue(row.data(), FundComposition.class) : null, row.fetchedAtMillis());
        mem.put(key, known);
        return known;
    }

    /** Lo guardado del fondo o, si con su ISIN no hay nada, lo que se guardó con el símbolo cuando aún no se sabía. */
    private Known lastValue(Known known, String key, CompositionSource.Ref ref) {
        if (known != null && known.value() != null) return known;
        return ref.symbol() != null && key.equals(rememberedIsin(ref.symbol()))
                ? known(ref.symbol().toUpperCase(Locale.ROOT)) : known;
    }

    /**
     * Financial Hub da las posiciones por ISIN, sin ticker: se completa con OpenFIGI (IBM, OHLA) para reconocerlas
     * de un vistazo. Cada ISIN se pregunta una vez y se guarda; si OpenFIGI no contesta, se queda sin ticker hasta otra vez.
     */
    private FundComposition withTickers(FundComposition comp) {
        if (comp == null) return null;
        List<String> missing = comp.holdings().stream()
                .filter(h -> h.ticker() == null && h.isin() != null)
                .sorted(Comparator.comparingDouble(FundHolding::weight).reversed())
                .map(h -> h.isin().toUpperCase(Locale.ROOT)).distinct()
                .filter(i -> !isinTicker.containsKey(i)).toList();
        if (!missing.isEmpty()) {
            long now = System.currentTimeMillis();
            cache.findAll(ISIN_TICKER_KIND, missing).forEach((isin, r) -> {
                String ticker = text(r.data());
                if (ticker != null || now - r.fetchedAtMillis() < UNKNOWN_TICKER_TTL_MS) isinTicker.put(isin, ticker != null ? ticker : "");
            });
            List<String> ask = missing.stream().filter(i -> !isinTicker.containsKey(i)).toList();
            if (!ask.isEmpty() && now >= figiPausedUntil) {
                // Con otra consulta en marcha no se espera: a esta no le toca hasta que acabe aquella.
                boolean busy = !figiAsked.isEmpty();
                List<String> mine = ask.stream().filter(figiAsked::add).toList();
                Future<?> resolving = mine.isEmpty() ? CompletableFuture.completedFuture(null) : figiWorkers.submit(() -> {
                    try {
                        resolveTickers(mine);
                    } finally {
                        mine.forEach(figiAsked::remove);
                    }
                });
                try {
                    if (!busy) resolving.get(figiWaitMs, TimeUnit.MILLISECONDS);
                } catch (TimeoutException e) {
                    // Sigue en segundo plano: esta vez sin esos tickers, la próxima ya los tiene.
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                } catch (ExecutionException e) {
                    log.debug("No se pudieron completar los tickers: {}", e.getMessage());
                }
            }
        }
        return comp.withHoldings(comp.holdings().stream().map(h -> {
            if (h.ticker() != null || h.isin() == null) return h;
            String t = isinTicker.get(h.isin().toUpperCase(Locale.ROOT));
            return h.withTicker(t == null || t.isEmpty() ? null : t);
        }).toList());
    }

    /**
     * Pregunta a OpenFIGI lo que aún no se sabe, de uno en uno entre todas las peticiones y por tandas en el orden en que
     * llegan (las empresas de más peso primero): lo que ya se sabe se puede enseñar aunque falte el resto.
     */
    private void resolveTickers(List<String> isins) {
        figiLock.lock();
        try {
            List<String> ask = isins.stream().filter(i -> !isinTicker.containsKey(i)).toList();
            for (int i = 0; i < ask.size() && System.currentTimeMillis() >= figiPausedUntil; i += OpenFigiClient.BATCH) {
                List<String> batch = ask.subList(i, Math.min(ask.size(), i + OpenFigiClient.BATCH));
                Map<String, String> found;
                try {
                    found = figi.homeTickers(batch);
                } catch (RuntimeException e) {
                    found = Map.of();
                }
                found.forEach((isin, ticker) -> {
                    isinTicker.put(isin, ticker != null ? ticker : "");
                    cache.save(ISIN_TICKER_KIND, isin, ticker);
                });
                // Los que no conoce salen como null: si falta alguno es que ha dejado de contestar.
                if (found.size() < batch.size()) figiPausedUntil = System.currentTimeMillis() + FIGI_PAUSE_MS;
            }
        } finally {
            figiLock.unlock();
        }
    }

    private static String text(JsonNode n) {
        return n != null && n.isString() && !n.asString().isEmpty() ? n.asString() : null;
    }
}

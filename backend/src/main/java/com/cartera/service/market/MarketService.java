package com.cartera.service.market;

import com.cartera.exception.ApiException;
import com.cartera.util.AppThreads;
import com.cartera.dto.market.AnalystTargets;
import com.cartera.dto.market.Candle;
import com.cartera.dto.market.CandlesResult;
import com.cartera.dto.market.Dividend;
import com.cartera.dto.market.DividendsResult;
import com.cartera.dto.market.CompanyProfile;
import com.cartera.dto.market.DailyHistory;
import com.cartera.dto.market.DailyHistoryResult;
import com.cartera.dto.market.HistoryRange;
import com.cartera.dto.market.HistoryResult;
import com.cartera.dto.market.InstrumentHit;
import com.cartera.dto.market.IntradayInterval;
import com.cartera.dto.market.Listing;
import com.cartera.dto.market.PriceJump;
import com.cartera.dto.market.PricePoint;
import com.cartera.dto.market.Quote;
import com.cartera.dto.market.Split;
import com.cartera.dto.market.SymbolSearchResult;
import com.cartera.repository.MarketCacheRepository;
import com.cartera.util.Isin;
import com.cartera.util.MarketSymbols;
import com.cartera.util.Words;
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Capa de caché sobre las fuentes de mercado: memoria con TTL para no pedir lo mismo en cada refresco y la tabla
 * {@code market_cache} como último dato conocido (sin conexión se sirve marcado {@code stale}).
 */
@Service
@Slf4j
public class MarketService {

    /** Sube la versión cuando AnalystTargets gane campos: así no se sirve la caché antigua sin ellos. */
    private static final String TARGETS_KIND = "targets-v2";
    /** Si falla la fuente del consenso, cuánto se espera para volver a pedir uno que nunca se ha visto. */
    private static final long TARGETS_RETRY_MS = 5 * 60_000;
    /**
     * Lo mismo al renovar uno caducado: ya se enseña el último conocido y cambia poco. Los que no se llegaron a pedir
     * (ver {@link #queueTargetsRefresh}) vuelven antes que los que fallaron, para que unos pocos que fallan siempre no
     * dejen a los demás sin renovar.
     */
    private static final long TARGETS_FAILED_MS = 60 * 60_000;
    private static final long TARGETS_POSTPONED_MS = 20 * 60_000;
    /** Fallos seguidos al renovar consensos con los que se deja el resto para más tarde: la fuente no los da ahora. */
    static final int TARGETS_GIVE_UP = 3;
    /**
     * Antigüedad máxima del precio con el que se contesta sin esperar. Corta a propósito: el de ayer puede ser de antes
     * de un split que ya está apuntado en la cartera, y el valor saldría multiplicado.
     */
    static final long LAST_MAX_AGE_MS = 60 * 60_000L;
    /** Un precio que se multiplica o divide por esto entre dos lecturas puede ser un split. */
    private static final double JUMP = 1.3;
    /** Con un último precio más viejo que esto (un puente) el salto no dice nada. */
    private static final long JUMP_GAP_MS = 4 * 24 * 60 * 60_000L;
    /** Días que se recuerda un salto y que se buscan splits hacia atrás. */
    private static final int JUMP_DAYS = 7;
    private static final long SPLIT_RECHECK_MS = 60 * 60_000L;
    private static final ZoneId NEW_YORK = ZoneId.of("America/New_York");
    private static final long HISTORY_TTL_MS = 60 * 60_000L;
    private static final long EMPTY_HISTORY_TTL_MS = 5 * 60_000L;
    private static final long PROFILE_TTL_MS = 30L * 24 * 60 * 60_000;
    private static final long ALL_CANDLES_TTL_MS = 6 * 60 * 60_000L;
    /**
     * Las velas diarias se renuevan cada minuto mientras el gráfico está abierto, pero en la base de datos solo hacen
     * falta como respaldo (sin conexión o tras un reinicio): se guardan como mucho cada seis horas. Escribir ~1.300
     * velas en cada vuelta impedía que la base de datos se durmiera.
     */
    private static final long CANDLES_PERSIST_MS = 6 * 60 * 60_000L;
    private static final long DIVIDENDS_TTL_MS = 12 * 60 * 60_000L;
    /** Los minigráficos usan observaciones diarias o mensuales: se renuevan cada 3 h. */
    private static final long SPARK_TTL_MS = 3 * 60 * 60_000L;
    /** Pausa entre históricos renovados en segundo plano, para no ir a ráfagas. */
    private static final long REFRESH_GAP_MS = 1_500;
    /**
     * Cuánto espera una petición el resultado que está trayendo otra (o una tarea suya) antes de seguir sin él. Las
     * llamadas a las fuentes ya tienen plazo ({@link MarketHttp#TOTAL_TIMEOUT}), pero una carga recorre varias fuentes
     * y páginas: sin este tope, quien esperaba a una carga atascada se quedaba atascado con ella.
     */
    static final long WAIT_MS = 60_000;
    private static final Pattern PREFIXED = Pattern.compile("^[A-Z]+:\\S+$", Pattern.CASE_INSENSITIVE);
    private static final Pattern ISIN_TICKER = Pattern.compile("^(?:FT:)?([A-Z]{2}[A-Z0-9]{9}\\d)[.:][A-Z]+$");

    /** Tipos sin consenso de analistas: no se pregunta por ellos. */
    public static final Set<String> NO_ANALYST_COVERAGE =
            Set.of("ETF", "MUTUALFUND", "INDEX", "CURRENCY", "CRYPTOCURRENCY", "FUTURE");

    /** Divisas que cotizan en centésimas (Londres en peniques, Tel Aviv en agorot…). */
    public record MinorUnit(String major, int factor) {
    }

    public static final Map<String, MinorUnit> MINOR_UNITS = Map.of(
            "GBp", new MinorUnit("GBP", 100),
            "GBX", new MinorUnit("GBP", 100),
            "ILA", new MinorUnit("ILS", 100),
            "ZAc", new MinorUnit("ZAR", 100));

    private static final long ALL_INTRADAY_EXT_TTL_MS = 30 * 60_000L;
    /** La historia intradía completa se guarda media hora: lo antiguo no cambia y lo nuevo llega con las recientes. */
    private static final long ALL_INTRADAY_TTL_MS = 30 * 60_000L;

    private record Entry<T>(T value, long fetchedAt) {
    }

    private static final TypeReference<List<PricePoint>> POINTS = new TypeReference<>() {
    };
    private static final TypeReference<List<Candle>> CANDLES = new TypeReference<>() {
    };
    private static final TypeReference<List<Dividend>> DIVIDENDS = new TypeReference<>() {
    };

    private final MarketDataProvider provider;
    private final MarketCacheRepository cache;
    private final JsonMapper json;
    /**
     * Para leer lo guardado en la base de datos. Un boolean que vale false no se escribe ({@code Quote.fallback} va con
     * NON_DEFAULT) y, al leer, Jackson 3 rechaza por defecto un primitivo ausente: ninguna cotización guardada sin
     * «fallback» (casi todas) se podía volver a leer. Aquí un primitivo ausente es su valor por defecto.
     */
    private final JsonMapper stored;
    private final InstrumentCatalog catalog;
    private final OpenFigiClient figi;
    private final long quoteTtlMs;
    private final long targetsTtlMs;

    /**
     * Tope de la caché en memoria, en puntos guardados (una vela o un cierre cuenta 1; una cotización, 1). Una vela
     * ocupa unos 150 bytes, así que son unos 60 MB como mucho. Contando entradas en vez de tamaño, las listas de
     * miles de velas llenaban el heap con los días y Render reiniciaba la instancia al pasar de 512 MB.
     */
    static final long MEM_MAX_POINTS = 400_000;

    private final Cache<String, Entry<?>> mem = Caffeine.newBuilder()
            .maximumWeight(MEM_MAX_POINTS).weigher((String key, Entry<?> entry) -> weight(entry.value())).build();

    /** Lo que pesa un valor en {@link #mem}: sus puntos si es una lista o un histórico, y 1 por la entrada. */
    static int weight(Object value) {
        if (value instanceof List<?> list) return 1 + list.size();
        if (value instanceof DailyHistory history && history.points() != null) return 1 + history.points().size();
        return 1;
    }

    /** Puntos que hay ahora en {@link #mem}, ya aplicado el tope. */
    long memPoints() {
        mem.cleanUp();
        return mem.policy().eviction().orElseThrow().weightedSize().orElse(0);
    }
    /** Cotizaciones nuevas aún sin guardar: se guardan juntas de vez en cuando ({@link #flushQuotes()}). */
    private final Set<String> quotesUnsaved = ConcurrentHashMap.newKeySet();
    /** Símbolos ya buscados en la base de datos como reserva: no se vuelven a leer. */
    private final Set<String> quotesLoaded = ConcurrentHashMap.newKeySet();
    /** Lo que las fuentes no han dado la última vez que se les pidió ({@link #getLastQuotes}). */
    private final Cache<String, Boolean> quotesFailed = Caffeine.newBuilder().maximumSize(10_000)
            .expireAfterWrite(1, TimeUnit.HOURS).build();
    private final Map<String, CompletableFuture<Quote>> quotePending = new ConcurrentHashMap<>();
    /** Desde cuándo llegan precios de un valor en otra divisa que la conocida (fuente alternativa): ver {@link #currencyChanged}. */
    private final Map<String, Long> currencyMismatchSince = Caffeine.newBuilder().maximumSize(10_000)
            .<String, Long>build().asMap();
    /** Cuánto se rechazan los precios en otra divisa antes de aceptar que la divisa del valor ha cambiado de verdad. */
    static final long CURRENCY_SWITCH_MS = 24 * 60 * 60_000L;
    /** Saltos bruscos de precio recientes, por si son splits ({@link #recentJump}). */
    private final Map<String, PriceJump> jumps = Caffeine.newBuilder().maximumSize(1_000)
            .expireAfterWrite(JUMP_DAYS, TimeUnit.DAYS).<String, PriceJump>build().asMap();
    /** Valores sin velas en ninguna fuente: el vigilante las pide en cada vuelta para los avisos de indicador. */
    private final Cache<String, Boolean> withoutCandles = Caffeine.newBuilder().maximumSize(5_000)
            .expireAfterWrite(EMPTY_HISTORY_TTL_MS, TimeUnit.MILLISECONDS).build();
    private final Map<String, CompletableFuture<DailyHistoryResult>> dailyPending = new ConcurrentHashMap<>();
    private final Map<String, CompletableFuture<CandlesResult>> candlesPending = new ConcurrentHashMap<>();
    private final Map<String, CompletableFuture<CandlesResult>> allCandlesPending = new ConcurrentHashMap<>();
    private final Map<String, CompletableFuture<CandlesResult>> allIntradayPending = new ConcurrentHashMap<>();
    /*
     * La historia intradía completa (hasta 11.000 velas por valor e intervalo) va en {@code mem}, solo en memoria.
     * Tuvo una caché propia de 40 entradas porque entonces {@code mem} contaba entradas y no tamaño; desde que se
     * mide en puntos, aquella era la que quedaba sin tope de tamaño (40 × 11.000 velas, unos 66 MB más).
     */
    /** Cuándo se guardaron por última vez las velas diarias de cada valor en la base de datos. */
    private final Map<String, Long> candlesPersistedAt = new ConcurrentHashMap<>();
    private final Map<String, CompletableFuture<DividendsResult>> dividendsPending = new ConcurrentHashMap<>();
    /** Lo que se renueva en segundo plano, de uno en uno; cada tarea dice si ha pedido algo a la fuente. */
    private final Map<String, Supplier<Boolean>> refreshQueue = new ConcurrentHashMap<>();
    /** Cierres diarios pedidos hace poco en segundo plano: si la fuente falla, no se insiste en cada visita. */
    private final Cache<String, Boolean> dailyAsked = Caffeine.newBuilder().maximumSize(5_000)
            .expireAfterWrite(10, TimeUnit.MINUTES).build();
    private final AtomicBoolean refreshing = new AtomicBoolean();
    private final Map<String, CompletableFuture<AnalystTargets>> targetsPending = new ConcurrentHashMap<>();
    /** Consensos caducados que esperan a renovarse en segundo plano, de uno en uno. */
    private final Set<String> targetsQueue = ConcurrentHashMap.newKeySet();
    private final AtomicBoolean targetsRefreshing = new AtomicBoolean();
    private final ExecutorService workers = AppThreads.perTask("mercado");
    /** {@link #WAIT_MS}; los tests lo acortan. */
    long waitMs = WAIT_MS;
    /** {@link #REFRESH_GAP_MS} entre consensos; los tests lo acortan. */
    long targetsGapMs = REFRESH_GAP_MS;

    public MarketService(MarketDataProvider provider, MarketCacheRepository cache, JsonMapper json,
                         ObjectProvider<InstrumentCatalog> catalog, OpenFigiClient figi,
                         @Value("${app.market.quote-ttl-seconds}") long quoteTtlSeconds,
                         @Value("${app.market.targets-ttl-hours}") long targetsTtlHours) {
        this.provider = provider;
        this.cache = cache;
        this.json = json;
        this.stored = json.rebuild().disable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES).build();
        this.catalog = catalog.getIfAvailable();
        this.figi = figi;
        this.quoteTtlMs = quoteTtlSeconds * 1000;
        this.targetsTtlMs = targetsTtlHours * 3_600_000;
    }

    public String providerId() {
        return provider.id();
    }

    /*
     * Aquí hubo una pausa global («throttledUntil»): si la fuente contestaba 429 no se le preguntaba nada durante un
     * rato creciente. Viene de cuando había una sola fuente. Desde que hay varias, las pausas son de cada una
     * (FallbackProvider: «un 429 de Yahoo no bloquea las alternativas») y ese proveedor nunca deja salir el 429, así
     * que la pausa global no se activaba jamás. Lo que queda es su heredera: cuándo vuelve la primera fuente si
     * están todas en pausa a la vez, que es lo único que de verdad deja al usuario sin datos nuevos.
     */

    /** Hora (ISO) hasta la que todas las fuentes están en pausa, o null si alguna atiende. */
    public String throttledUntilIso() {
        Long until = provider.pausedUntil();
        return until != null && until > System.currentTimeMillis() ? YahooProvider.ISO_MS.format(Instant.ofEpochMilli(until)) : null;
    }

    /** Estado de las fuentes (pausas y últimos fallos) para diagnosticar desde /api/health. */
    public Map<String, Object> diagnostics() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("throttled", throttledUntilIso() != null);
        out.put("sources", provider.diagnostics());
        return out;
    }

    private void onProviderError(RuntimeException error, String what) {
        log.warn("{}: {}", what, MarketSourceException.summary(error));
    }

    // ---------------------------------------------------------------- cotizaciones

    public void invalidateQuotes() {
        mem.asMap().keySet().removeIf(k -> k.startsWith("quote:"));
    }

    public Map<String, Quote> getQuotes(List<String> symbols) {
        return getQuotes(symbols, false, quoteTtlMs);
    }

    /** Antigüedad máxima normal de una cotización. */
    public long quoteTtlMs() {
        return quoteTtlMs;
    }

    /**
     * Cotizaciones con caché de {@code quoteTtl}. {@code maxAgeMs} la acorta (el gráfico abierto y la lista en
     * pantalla piden sus precios cada dos segundos): las pantallas que lo piden a la vez comparten una sola petición
     * a la fuente. Los fondos (valor liquidativo diario, {@code asOf}) no se piden más a menudo.
     */
    public Map<String, Quote> getQuotes(List<String> symbols, boolean force, long maxAgeMs) {
        Map<String, Quote> out = new LinkedHashMap<>();
        long now = System.currentTimeMillis();
        List<String> missing = new ArrayList<>();
        for (String sym : new LinkedHashSet<>(symbols)) {
            Entry<Quote> hit = memGet("quote:" + sym);
            long ttl = hit != null && hit.value().asOf() != null ? quoteTtlMs : Math.min(maxAgeMs, quoteTtlMs);
            if (!force && hit != null && now - hit.fetchedAt() < ttl) out.put(sym, hit.value());
            else missing.add(sym);
        }
        if (missing.isEmpty()) return out;

        // Una sola petición por símbolo aunque lo pidan a la vez varias pantallas, cuentas o el bucle de avisos.
        Map<String, CompletableFuture<Quote>> mine = new LinkedHashMap<>();
        Map<String, CompletableFuture<Quote>> waits = new LinkedHashMap<>();
        for (String sym : missing) {
            CompletableFuture<Quote> f = new CompletableFuture<>();
            CompletableFuture<Quote> existing = quotePending.putIfAbsent(sym, f);
            if (existing == null) mine.put(sym, f);
            waits.put(sym, existing != null ? existing : f);
        }
        if (!mine.isEmpty()) {
            try {
                Map<String, Quote> fetched = fetchQuotes(new ArrayList<>(mine.keySet()));
                mine.forEach((sym, f) -> f.complete(fetched.get(sym)));
            } catch (RuntimeException e) {
                mine.values().forEach(f -> f.complete(null));
                throw e;
            } finally {
                mine.forEach(quotePending::remove);
            }
        }
        waits.forEach((sym, f) -> {
            Quote q;
            try {
                q = join(f);
            } catch (MarketSourceException e) {
                // Quien la estaba trayendo no acaba: mejor el último precio conocido, marcado, que esperar sin fin.
                Entry<Quote> last = lastQuote(sym);
                q = last != null ? last.value().withStale(true) : null;
            }
            if (q != null) out.put(sym, q);
        });
        return out;
    }

    /**
     * Para la primera pantalla: el último precio conocido (memoria o base de datos) si es de hace menos de
     * {@link #LAST_MAX_AGE_MS}, sin esperar a la fuente, y se renueva por detrás. {@code renew} se pone a true si alguno
     * se está renovando: la web vuelve a pedir enseguida. No se marcan {@code stale}, que es «la fuente ha fallado».
     *
     * <p>Los que no tienen un precio reciente se esperan, como en {@link #getQuotes}; salvo los que la fuente no acaba de
     * dar, que salen con lo que haya: uno solo retirado de bolsa haría esperar siempre a los demás.
     */
    public Map<String, Quote> getLastQuotes(List<String> symbols, long maxAgeMs, AtomicBoolean renew) {
        List<String> unique = List.copyOf(new LinkedHashSet<>(symbols));
        List<String> unread = unique.stream().filter(sym -> !quotesLoaded.contains(sym)).toList();
        loadAll("quote", unread, data -> stored.treeToValue(data, Quote.class))
                .forEach((sym, saved) -> {
                    if (saved.value() != null) mem.asMap().putIfAbsent("quote:" + sym, aged(saved));
                });
        quotesLoaded.addAll(unread); // al final: la lista y la cartera se piden a la vez y la otra aún no lo vería
        long now = System.currentTimeMillis();
        Set<String> waited = unique.stream().filter(sym -> {
            Entry<Quote> last = lastQuote(sym);
            return (last == null || now - last.fetchedAt() >= LAST_MAX_AGE_MS) && quotesFailed.getIfPresent(sym) == null;
        }).collect(Collectors.toCollection(LinkedHashSet::new));
        Map<String, Quote> fresh = waited.isEmpty() ? Map.of() : getQuotes(List.copyOf(waited), false, maxAgeMs);
        Map<String, Quote> out = new LinkedHashMap<>();
        List<String> old = new ArrayList<>();
        for (String sym : unique) {
            if (waited.contains(sym)) {
                if (fresh.get(sym) != null) out.put(sym, fresh.get(sym));
                continue;
            }
            Entry<Quote> last = lastQuote(sym);
            long age = last == null ? Long.MAX_VALUE : now - last.fetchedAt();
            if (last != null) out.put(sym, age < LAST_MAX_AGE_MS ? last.value() : last.value().withStale(true));
            if (last == null || age >= (last.value().asOf() != null ? quoteTtlMs : Math.min(maxAgeMs, quoteTtlMs))) old.add(sym);
        }
        if (!old.isEmpty()) {
            renew.set(true);
            // Quien vuelva a pedirlos mientras tanto espera a esta misma petición (quotePending).
            workers.execute(() -> getQuotes(old, false, maxAgeMs));
        }
        return out;
    }

    /**
     * Lo guardado en la base de datos lleva la hora en que se escribió (cada seis horas y al apagar), no la del precio:
     * uno de hace horas, guardado al reiniciar, parecía recién pedido.
     */
    private static Entry<Quote> aged(Entry<Quote> saved) {
        try {
            return new Entry<>(saved.value(), Math.min(saved.fetchedAt(), Instant.parse(saved.value().fetchedAt()).toEpochMilli()));
        } catch (RuntimeException e) {
            return saved;
        }
    }

    private Map<String, Quote> fetchQuotes(List<String> missing) {
        Map<String, Quote> out = new HashMap<>();
        long now = System.currentTimeMillis();
        List<Quote> fetched = List.of();
        try {
            fetched = provider.getQuotes(missing);
        } catch (RuntimeException e) {
            onProviderError(e, "No se pudieron obtener " + missing.size() + " cotizaciones");
        }
        Map<String, Quote> bySymbol = new HashMap<>();
        for (Quote q : fetched) bySymbol.put(q.symbol().toUpperCase(Locale.ROOT), q);
        for (String sym : missing) {
            Quote q = bySymbol.get(sym.toUpperCase(Locale.ROOT));
            if (q != null && currencyChanged(sym, q, now)) q = null; // se sirve el último precio, marcado como no fresco
            if (q != null) {
                Quote quote = q.withSymbol(sym).withStale(false);
                noteJump(sym, quote, now);
                mem.put("quote:" + sym, new Entry<>(quote, now));
                // En directo llega una cada pocos segundos: se guarda en la base de datos solo de vez en cuando, como
                // reserva para cuando la fuente falle tras un reinicio. Así el vigilante no la despierta.
                quotesUnsaved.add(sym);
                quotesFailed.invalidate(sym);
                out.put(sym, quote);
            } else {
                quotesFailed.put(sym, true);
                // Sin precio nuevo: el último en memoria y, si no hay, el guardado (se lee una sola vez).
                Entry<Quote> last = lastQuote(sym);
                if (last != null && last.value() != null) out.put(sym, last.value().withStale(true));
            }
        }
        return out;
    }

    /** El último precio conocido de un valor: el de memoria y, si no hay, el guardado (se lee una sola vez). */
    private Entry<Quote> lastQuote(String sym) {
        Entry<Quote> last = memGet("quote:" + sym);
        if (last == null && quotesLoaded.add(sym)) {
            last = load("quote", sym, Quote.class);
            if (last != null && last.value() != null) mem.put("quote:" + sym, last = aged(last));
        }
        return last != null && last.value() != null ? last : null;
    }

    /**
     * ¿Llega el precio en una divisa distinta de la conocida? Las fuentes alternativas pueden cotizar en otra divisa
     * (justETF siempre en euros) y los niveles de compra del usuario no guardan divisa: comparar un precio en euros
     * con un nivel en dólares da avisos falsos. Mientras la divisa no coincida se rechaza el precio nuevo (se sirve el
     * último, no fresco, y no se avisa con él). Si la diferencia dura un día entero se acepta como cambio real.
     */
    private boolean currencyChanged(String sym, Quote fresh, long now) {
        Entry<Quote> last = lastQuote(sym);
        String before = last != null ? last.value().currency() : null;
        if (before == null || fresh.currency() == null || before.equals(fresh.currency())) {
            currencyMismatchSince.remove(sym);
            return false;
        }
        long since = currencyMismatchSince.computeIfAbsent(sym, k -> now);
        if (now - since >= CURRENCY_SWITCH_MS) {
            log.warn("{} cotiza ahora en {} y no en {}; se acepta el cambio de divisa.", sym, fresh.currency(), before);
            currencyMismatchSince.remove(sym);
            return false;
        }
        return true;
    }

    /** Apunta que el precio ha saltado de golpe desde la última lectura, si ha pasado. Se llama antes de guardarla. */
    private void noteJump(String sym, Quote fresh, long now) {
        Entry<Quote> last = lastQuote(sym);
        if (last == null || now - last.fetchedAt() > JUMP_GAP_MS) return;
        Double before = last.value().price();
        Double after = fresh.price();
        if (before == null || after == null || before <= 0 || after <= 0
                || !Objects.equals(last.value().currency(), fresh.currency())) return;
        double factor = before / after;
        if (factor < JUMP && factor > 1 / JUMP) return;
        jumps.put(sym, new PriceJump(before, after, Instant.ofEpochMilli(now), null, Instant.ofEpochMilli(now)));
    }

    /**
     * El último salto brusco de un valor (una semana), o null. Si aún no se sabe si fue un split se pregunta a la
     * fuente, como mucho una vez por hora: solo se da por split si ella lo dice y casa con el salto; una caída del 50 %
     * de verdad se queda sin confirmar. Un salto es raro, así que casi nunca se pregunta nada.
     */
    public PriceJump recentJump(String sym) {
        PriceJump jump = jumps.get(sym);
        Instant now = Instant.now();
        if (jump == null || jump.at().isBefore(now.minusSeconds(JUMP_DAYS * 86_400L))) return null;
        if (jump.split() != null || now.isBefore(jump.checkAgainAt())) return jump;
        Double confirmed = null;
        try {
            List<Split> splits = provider.getSplits(sym, LocalDate.now(ZoneOffset.UTC).minusDays(JUMP_DAYS));
            for (Split s : splits != null ? splits : List.<Split>of()) {
                // Además del split, el valor se mueve lo suyo entre las dos lecturas: se deja un margen del 25 %.
                if (Math.abs(Math.log(s.ratio() / (jump.before() / jump.after()))) < Math.log(1.25)) confirmed = s.ratio();
            }
        } catch (RuntimeException e) {
            onProviderError(e, "No se pudo comprobar si " + sym + " ha hecho un split");
        }
        PriceJump checked = new PriceJump(jump.before(), jump.after(), jump.at(), confirmed, now.plusMillis(SPLIT_RECHECK_MS));
        return jumps.replace(sym, jump, checked) ? checked : jumps.get(sym);
    }

    /** Guarda en la base de datos las cotizaciones nuevas (cada pocas horas y al apagar). */
    @Scheduled(initialDelay = 6, fixedDelay = 6, timeUnit = TimeUnit.HOURS)
    @PreDestroy
    public void flushQuotes() {
        for (String sym : List.copyOf(quotesUnsaved)) {
            quotesUnsaved.remove(sym);
            Entry<Quote> e = memGet("quote:" + sym);
            if (e == null || e.value() == null) continue;
            try {
                cache.save("quote", sym, e.value());
            } catch (RuntimeException ex) {
                log.warn("No se pudo guardar la cotización de {}: {}", sym, ex.toString());
            }
        }
    }

    // ---------------------------------------------------------------- consenso

    /**
     * Consenso de analistas de varios valores. Lo que ya se tiene se resuelve en el hilo que llama: la lista en
     * pantalla lo pide cada dos segundos y la vuelta de avisos cada pocos, casi siempre con todo guardado, y antes
     * cada símbolo iba en su hilo aunque no hubiera nada que pedir.
     *
     * <p>Un consenso caducado se sirve igualmente y se renueva por detrás, de uno en uno. Antes caducaban todos a la
     * vez (a las 12 h de la primera carga) y los pedía en bloque quien llegara primero, fuera una petición o la vuelta
     * de avisos, que se quedaban esperando a la fuente. Solo se espera por lo que nunca se ha visto y si lo pide el
     * usuario ({@code force}), y ahí con una sola petición por símbolo.
     */
    public Map<String, AnalystTargets> getTargets(List<String> symbols, boolean force) {
        Map<String, AnalystTargets> out = new ConcurrentHashMap<>();
        Set<String> nulls = ConcurrentHashMap.newKeySet();
        List<String> unique = new ArrayList<>(new LinkedHashSet<>(symbols));
        // Lo que no está en memoria (tras un reinicio, todo) se lee de la base de datos en una sola consulta.
        Map<String, Entry<AnalystTargets>> saved = loadAll(TARGETS_KIND, unique,
                data -> stored.treeToValue(data, AnalystTargets.class));
        List<String> toFetch = new ArrayList<>();
        long now = System.currentTimeMillis();
        for (String sym : unique) {
            String key = TARGETS_KIND + ":" + sym;
            Entry<AnalystTargets> cached = memGet(key);
            if (cached == null) {
                cached = saved.get(sym);
                if (cached != null) mem.put(key, cached);
            }
            if (cached == null || force) {
                toFetch.add(sym);
                continue;
            }
            put(out, nulls, sym, cached.value());
            if (now - cached.fetchedAt() >= targetsTtlMs) queueTargetsRefresh(sym);
        }
        forEach(toFetch, 4, sym -> {
            AnalystTargets value;
            try {
                value = once(targetsPending, sym, () -> fetchTargets(sym));
            } catch (MarketSourceException e) {
                // Lo está trayendo otra petición y no acaba: la lista sale con lo que hubiera, no falla entera.
                Entry<AnalystTargets> last = memGet(TARGETS_KIND + ":" + sym);
                value = last != null ? last.value() : null;
            }
            put(out, nulls, sym, value);
        });
        // El mapa admite null: «la fuente no tiene consenso» para ese valor.
        Map<String, AnalystTargets> result = new LinkedHashMap<>();
        for (String sym : new LinkedHashSet<>(symbols)) result.put(sym, nulls.contains(sym) ? null : out.get(sym));
        return result;
    }

    /** Pide el consenso a la fuente y lo guarda; si falla, vale un rato más lo que hubiera. */
    private AnalystTargets fetchTargets(String sym) {
        try {
            return askTargets(sym);
        } catch (RuntimeException e) {
            onProviderError(e, "Sin consenso para " + sym);
            return keepTargets(sym, TARGETS_RETRY_MS);
        }
    }

    private AnalystTargets askTargets(String sym) {
        AnalystTargets t = provider.getTargets(sym);
        AnalystTargets value = t != null ? t.withFetchedAt(isoNow()) : null;
        mem.put(TARGETS_KIND + ":" + sym, new Entry<>(value, System.currentTimeMillis()));
        cache.save(TARGETS_KIND, sym, value);
        return value;
    }

    /**
     * Lo que hubiera (con la fecha en que se consiguió) vale {@code retryMs} más: no se vuelve a leer la base de datos
     * ni a pedir en cada vuelta.
     */
    private AnalystTargets keepTargets(String sym, long retryMs) {
        Entry<AnalystTargets> cached = memGet(TARGETS_KIND + ":" + sym);
        AnalystTargets value = cached != null ? cached.value() : null;
        mem.put(TARGETS_KIND + ":" + sym, new Entry<>(value, System.currentTimeMillis() - targetsTtlMs + retryMs));
        return value;
    }

    /**
     * Renueva consensos caducados poco a poco, en un solo hilo y sin bloquear a quien los pidió. Si fallan unos cuantos
     * seguidos (Yahoo no da la credencial) no se insiste con el resto: se dejan para más tarde.
     */
    private void queueTargetsRefresh(String symbol) {
        targetsQueue.add(symbol);
        if (!targetsRefreshing.compareAndSet(false, true)) return;
        AppThreads.start("targets-refresh", () -> {
            int failures = 0;
            int postponed = 0;
            try {
                while (!targetsQueue.isEmpty()) {
                    String sym = targetsQueue.iterator().next();
                    targetsQueue.remove(sym);
                    Entry<?> hit = mem.getIfPresent(TARGETS_KIND + ":" + sym);
                    // Ya lo ha renovado otro (o un fallo reciente lo deja para más tarde).
                    if (hit != null && System.currentTimeMillis() - hit.fetchedAt() < targetsTtlMs) continue;
                    if (failures >= TARGETS_GIVE_UP) {
                        keepTargets(sym, TARGETS_POSTPONED_MS);
                        postponed++;
                        continue;
                    }
                    try {
                        once(targetsPending, sym, () -> askTargets(sym));
                        failures = 0;
                    } catch (RuntimeException e) {
                        failures++;
                        onProviderError(e, "Consenso de " + sym + " sin renovar");
                        keepTargets(sym, TARGETS_FAILED_MS);
                    }
                    Thread.sleep(targetsGapMs);
                }
                if (postponed > 0) log.info("Consenso: {} valores más se dejan para luego; sigue el último conocido", postponed);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            } finally {
                targetsQueue.clear();
                targetsRefreshing.set(false);
            }
        });
    }

    private static <T> void put(Map<String, T> out, Set<String> nulls, String key, T value) {
        if (value == null) nulls.add(key);
        else out.put(key, value);
    }

    // ---------------------------------------------------------------- tipos de cambio

    /**
     * Tipos de cambio: unidades de cada divisa por 1 de {@code base}. Las divisas en centésimas (GBp) llevan el
     * factor ×100. {@code date} pide el cierre de ese día; {@code staleOut} recoge las que salen de lo guardado (con
     * {@code date}, las que la fuente no ha podido dar).
     */
    public Map<String, Double> getFxRates(String base, List<String> currencies, LocalDate date, Set<String> staleOut) {
        return fxRates(base, currencies, date, staleOut, null);
    }

    /** Los de ahora, sin esperar a la fuente si hay un cambio reciente (ver {@link #getLastQuotes}). */
    public Map<String, Double> getLastFxRates(String base, List<String> currencies, Set<String> staleOut, AtomicBoolean renew) {
        return fxRates(base, currencies, null, staleOut, renew);
    }

    private Map<String, Double> fxRates(String base, List<String> currencies, LocalDate date, Set<String> staleOut,
                                        AtomicBoolean renew) {
        Map<String, Double> rates = new ConcurrentHashMap<>();
        rates.put(base, 1.0);
        Set<String> majors = new LinkedHashSet<>();
        for (String c : currencies) {
            if (c != null) majors.add(MINOR_UNITS.containsKey(c) ? MINOR_UNITS.get(c).major() : c);
        }
        majors.remove(base);
        if (date != null) {
            // Cierre de ese día (o el último anterior: fines de semana y festivos).
            Set<String> unknown = ConcurrentHashMap.newKeySet();
            forEach(new ArrayList<>(majors), majors.size(), c -> {
                FxCloses closes = fxCloses(base, c, date.minusDays(10));
                Double p = closes.on(date);
                if (p != null) rates.put(c, p);
                if (closes.unknown(date)) unknown.add(c);
            });
            if (staleOut != null) staleOut.addAll(unknown);
        } else {
            List<String> pairs = majors.stream().map(c -> base + c + "=X").toList();
            Map<String, Quote> quotes = renew != null ? getLastQuotes(pairs, quoteTtlMs, renew) : getQuotes(pairs);
            for (String c : majors) {
                Quote q = quotes.get(base + c + "=X");
                if (q == null || q.price() == null || q.price() == 0) continue;
                rates.put(c, q.price());
                // Cambio guardado de una consulta anterior: la valoración en esa divisa no está al día.
                if (q.stale() && staleOut != null) staleOut.add(c);
            }
        }
        for (String c : currencies) {
            MinorUnit minor = c != null ? MINOR_UNITS.get(c) : null;
            if (minor != null && rates.containsKey(minor.major())) {
                rates.put(c, rates.get(minor.major()) * minor.factor());
                if (staleOut != null && staleOut.contains(minor.major())) staleOut.add(c);
            }
        }
        return new LinkedHashMap<>(rates);
    }

    /** Días que puede tener el último cierre para valer en una fecha: un puente largo, no una fuente parada. */
    private static final int FX_CLOSE_DAYS = 7;

    /** Cierres de un cambio. {@code stale}: la fuente ha fallado y son los que había guardados, si había. */
    private record FxCloses(TreeMap<LocalDate, Double> closes, boolean stale) {
        /** El de ese día o el último anterior (fines de semana y festivos). */
        Double on(LocalDate day) {
            Map.Entry<LocalDate, Double> close = closes.floorEntry(day);
            return close == null ? null : close.getValue();
        }

        /** Con la fuente caída no se sabe si ese día hay dato: lo guardado no llega hasta él. */
        boolean unknown(LocalDate day) {
            return stale && (closes.isEmpty() || closes.lastKey().isBefore(day));
        }
    }

    private FxCloses fxCloses(String base, String currency, LocalDate from) {
        DailyHistoryResult history = getDailyHistory(base + currency + "=X", from);
        TreeMap<LocalDate, Double> closes = new TreeMap<>();
        for (PricePoint x : history.points()) if (x.c() > 0) closes.put(LocalDate.parse(x.t().substring(0, 10)), x.c());
        return new FxCloses(closes, history.stale());
    }

    /**
     * El cierre de {@code currency} en cada día (o el último anterior: fines de semana y festivos), con una sola
     * consulta del histórico. El de hoy es el de ahora. Los días sin dato no vienen; si no vienen porque la fuente ha
     * fallado, es un 503: se puede reintentar.
     */
    public Map<String, Double> getFxCloses(String base, String currency, List<LocalDate> days, LocalDate today) {
        Map<String, Double> out = new LinkedHashMap<>();
        LocalDate first = days.stream().min(LocalDate::compareTo).orElse(today);
        FxCloses closes = first.isBefore(today) ? fxCloses(base, currency, first.minusDays(10)) : null;
        if (closes != null && days.stream().anyMatch(d -> d.isBefore(today) && closes.unknown(d))) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "No se ha podido consultar el cambio de esos días.");
        }
        for (LocalDate day : days) {
            if (!day.isBefore(today)) {
                Double now = getFxRates(base, List.of(currency), null, null).get(currency);
                if (now != null) {
                    out.put(day.toString(), now);
                    continue;
                }
                // Sin cambio de hoy ni guardado: vale el último cierre y, si tampoco hay, se puede reintentar.
                if (closes == null || closes.closes().floorEntry(day) == null) {
                    throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "No se ha podido consultar el cambio de hoy.");
                }
            }
            Map.Entry<LocalDate, Double> close = closes.closes().floorEntry(day);
            if (close != null && !close.getKey().isBefore(day.minusDays(FX_CLOSE_DAYS))) out.put(day.toString(), close.getValue());
        }
        return out;
    }

    // ---------------------------------------------------------------- búsqueda

    /**
     * Búsqueda por nombre o ticker; si es un ISIN, se traduce con OpenFIGI a tickers de Yahoo y se comprueban. Con
     * ISIN se juntan los resultados de las fuentes directas (fondos, bolsas alemanas de onvista) y los de Yahoo.
     */
    public List<SymbolSearchResult> search(String query) {
        if (!Isin.isIsin(query)) return byName(query);
        List<SymbolSearchResult> direct = safeSearch(query);
        // Las bolsas de onvista van al final: Yahoo da además gráficos e históricos.
        List<SymbolSearchResult> venues = direct.stream().filter(r -> MarketSymbols.isVenueSymbol(r.symbol())).toList();
        List<SymbolSearchResult> ft = direct.stream().filter(r -> MarketSymbols.parseFtSymbol(r.symbol()) != null).toList();
        List<SymbolSearchResult> own = direct.stream()
                .filter(r -> !MarketSymbols.isVenueSymbol(r.symbol()) && MarketSymbols.parseFtSymbol(r.symbol()) == null)
                .toList();
        // FT encuentra casi cualquier ISIN: no cuenta como fuente directa para dejar de consultar Yahoo.
        List<SymbolSearchResult> out = new ArrayList<>(own.isEmpty() ? isinYahoo(query) : own);
        out.addAll(ft);
        out.addAll(venues);
        return out;
    }

    /**
     * Productos que encajan con un nombre, ISIN o WKN (paso 1 del buscador: qué valor es). Además del catálogo, los
     * tickers de Yahoo que llevan el ISIN en el símbolo (p. ej. JE00B588CD74.SG) también son un producto. Primero los
     * que más palabras de la búsqueda tienen en el nombre.
     */
    public List<InstrumentHit> instruments(String rawQuery) {
        String query = rawQuery;
        // Un símbolo con prefijo (FT:SEC0:GER:EUR, XETRA:IE00…) no es un nombre: si lleva el ISIN se busca por él.
        if (PREFIXED.matcher(query.trim()).matches()) {
            String isin = null;
            for (String part : query.toUpperCase(Locale.ROOT).split(":")) {
                if (Isin.isIsin(part)) {
                    isin = part;
                    break;
                }
            }
            if (isin == null) return List.of();
            query = isin;
        }
        final String q = query;
        CompletableFuture<List<InstrumentHit>> fromCatalog = CompletableFuture.supplyAsync(() -> {
            if (catalog == null) return List.of();
            try {
                return catalog.findInstruments(q);
            } catch (RuntimeException e) {
                log.warn("No se pudo buscar el producto «{}»: {}", q, MarketSourceException.summary(e));
                return List.of();
            }
        }, workers);
        List<SymbolSearchResult> tickers = Isin.isIsin(q) || q.trim().length() < 3 ? List.of() : safeByName(q);
        List<InstrumentHit> all = new ArrayList<>(join(fromCatalog));
        for (SymbolSearchResult r : tickers) {
            Matcher m = ISIN_TICKER.matcher(r.symbol());
            if (!m.matches() || !Isin.isIsin(m.group(1))) continue;
            // Yahoo marca estos símbolos de Stuttgart como fondo aunque sean ETC o acciones: mejor sin tipo que uno falso.
            all.add(new InstrumentHit(m.group(1), r.name(), r.symbol().startsWith("FT:") ? r.type() : null));
        }
        Map<String, InstrumentHit> byIsin = new LinkedHashMap<>();
        for (InstrumentHit hit : all) byIsin.putIfAbsent(hit.isin(), hit);
        List<String> words = Words.queryWords(q);
        List<InstrumentHit> hits = new ArrayList<>(byIsin.values());
        // Orden estable: a igual puntuación se mantiene el de las fuentes.
        hits.sort(Comparator.comparingInt((InstrumentHit h) -> Words.wordScore(h.name(), words)).reversed());
        return hits.subList(0, Math.min(12, hits.size()));
    }

    /**
     * Búsqueda por nombre o ticker. Si un nombre largo no da nada, reintenta por parejas de palabras y deja los
     * resultados que tienen al menos dos palabras de la búsqueda.
     */
    private List<SymbolSearchResult> byName(String query) {
        List<SymbolSearchResult> found = provider.search(query);
        List<String> pairs = Words.wordPairs(query);
        if (!found.isEmpty() || pairs.isEmpty()) return found;
        List<CompletableFuture<List<SymbolSearchResult>>> calls = pairs.stream()
                .map(p -> CompletableFuture.supplyAsync(() -> safeSearch(p), workers)).toList();
        List<List<SymbolSearchResult>> lists = calls.stream().map(this::join).toList();
        return Words.rankByWords(query, lists, SymbolSearchResult::symbol, SymbolSearchResult::name);
    }

    private List<SymbolSearchResult> safeByName(String query) {
        try {
            return byName(query);
        } catch (RuntimeException e) {
            return List.of();
        }
    }

    private List<SymbolSearchResult> safeSearch(String query) {
        try {
            return provider.search(query);
        } catch (RuntimeException e) {
            return List.of();
        }
    }

    /**
     * Bolsas donde se puede seguir un ISIN, con su precio (paso 2: dónde). Primero las que tienen gráfico. Se juntan
     * lo que las fuentes dan por ISIN, la traducción de OpenFIGI y los tickers de Yahoo con el mismo nombre de
     * producto (Yahoo no encuentra por ISIN, p. ej., SGBS.MI ni GZURD.XD).
     */
    public List<Listing> listings(String isin) {
        CompletableFuture<List<SymbolSearchResult>> directF = CompletableFuture.supplyAsync(() -> safeSearch(isin), workers);
        CompletableFuture<List<SymbolSearchResult>> figiF = CompletableFuture.supplyAsync(() -> isinYahoo(isin), workers);
        List<InstrumentHit> products = instruments(isin);
        InstrumentHit product = products.isEmpty() ? null : products.getFirst();
        List<SymbolSearchResult> named = product == null ? List.of()
                : safeByName(product.name()).stream().filter(r -> Words.sameName(r.name(), product.name())).toList();
        List<SymbolSearchResult> figiFound = join(figiF);

        Map<String, SymbolSearchResult> bySymbol = new LinkedHashMap<>();
        for (List<SymbolSearchResult> list : List.of(join(directF), figiFound, named)) {
            for (SymbolSearchResult r : list) bySymbol.putIfAbsent(r.symbol(), r);
        }
        List<SymbolSearchResult> found = new ArrayList<>(bySymbol.values());
        if (found.size() > 24) found = found.subList(0, 24);
        Map<String, Quote> quotes = getQuotes(found.stream().map(SymbolSearchResult::symbol).toList());
        Set<String> figiSymbols = new java.util.HashSet<>();
        for (SymbolSearchResult f : figiFound) figiSymbols.add(f.symbol());

        List<Listing> out = new ArrayList<>();
        for (SymbolSearchResult r : found) {
            Quote q = quotes.get(r.symbol());
            // Con el mismo nombre es el mismo producto aunque la fuente lo clasifique distinto (un ETC como acción).
            // Tampoco se duda de lo que traduce OpenFIGI, que va por ISIN y bolsa.
            boolean trusted = figiSymbols.contains(r.symbol()) || (product != null
                    && (Words.sameName(r.name(), product.name()) || (q != null && q.name() != null && Words.sameName(q.name(), product.name()))));
            boolean hasIsin = r.symbol().toUpperCase(Locale.ROOT).startsWith(isin.toUpperCase(Locale.ROOT));
            if (!trusted && !sameKind(product != null ? product.type() : null, q != null ? q.quoteType() : null, hasIsin)) continue;
            boolean priceOnly = MarketSymbols.isVenueSymbol(r.symbol()) || (q != null && "onvista".equals(q.source()));
            String exchange = priceOnly && q != null && q.exchange() != null ? q.exchange() : r.exchange();
            out.add(new Listing(r.symbol(), r.name(), exchange, r.type(), q != null ? q.currency() : null,
                    q != null && !q.stale() ? q.price() : null, priceOnly));
        }
        List<Listing> kept = pricedLikeTheRest(out);
        kept.sort(Comparator.comparing(Listing::priceOnly).thenComparing(l -> l.price() == null));
        return kept;
    }

    private List<SymbolSearchResult> isinYahoo(String query) {
        List<String> candidates = figi.candidates(query);
        if (candidates.isEmpty()) return List.of();
        Map<String, Quote> quotes = getQuotes(candidates);
        List<SymbolSearchResult> out = new ArrayList<>();
        for (String s : candidates) {
            Quote q = quotes.get(s);
            if (q == null || q.stale()) continue;
            out.add(new SymbolSearchResult(q.symbol(), q.name() != null ? q.name() : q.symbol(), q.exchange(), q.quoteType()));
        }
        return out;
    }

    /**
     * Las fuentes devuelven a veces por un ISIN algo que no es ese producto: una acción entre las bolsas de un ETF (o
     * al revés). Los símbolos que llevan el propio ISIN se libran: Yahoo marca como fondo todo lo de Stuttgart.
     */
    static boolean sameKind(String productType, String quoteType, boolean hasIsin) {
        if (productType == null || quoteType == null || hasIsin) return true;
        boolean productEquity = "EQUITY".equalsIgnoreCase(productType);
        boolean quoteEquity = "EQUITY".equalsIgnoreCase(quoteType);
        return !((MarketSymbols.isFundType(productType) && quoteEquity) || (productEquity && MarketSymbols.isFundType(quoteType)));
    }

    /**
     * El mismo producto vale casi lo mismo en todas las bolsas de una divisa. Un precio que se aparta más de un 8 % de
     * la mediana de su divisa es otro valor o un precio viejo que la fuente no marca (p. ej. 1NVDA.MI): se quita.
     */
    static List<Listing> pricedLikeTheRest(List<Listing> all) {
        Map<String, List<Double>> byCurrency = new HashMap<>();
        for (Listing l : all) {
            if (l.price() != null && l.currency() != null) byCurrency.computeIfAbsent(l.currency(), k -> new ArrayList<>()).add(l.price());
        }
        Map<String, Double> medians = new HashMap<>();
        byCurrency.forEach((currency, prices) -> {
            if (prices.size() < 3) return;
            prices.sort(null);
            medians.put(currency, prices.get(prices.size() / 2));
        });
        List<Listing> out = new ArrayList<>();
        for (Listing l : all) {
            Double median = l.currency() != null ? medians.get(l.currency()) : null;
            if (l.price() == null || median == null || Math.abs(l.price() / median - 1) <= 0.08) out.add(l);
        }
        return out;
    }

    // ---------------------------------------------------------------- históricos

    public DailyHistoryResult getDailyHistory(String symbol, LocalDate from) {
        String start = dailyStart(from);
        return once(dailyPending, start + ":" + symbol, () -> loadDailyHistory(symbol, start));
    }

    private static String dailyStart(LocalDate from) {
        return from.minusDays(7).getYear() + "-01-01";
    }

    /**
     * Cierres diarios para pintar la gráfica de la cartera sin esperar a la fuente: si los guardados son posteriores al
     * último cierre de Estados Unidos ya tienen todos los días terminados, así que se dan tal cual y se renuevan en
     * segundo plano (el valor de hoy lo pone el precio en directo). Más viejos, o con un salto de precio que puede ser
     * un split, se piden antes de contestar. Lo que necesita el dato exacto usa {@link #getDailyHistory}.
     */
    public DailyHistoryResult getDailyHistorySaved(String symbol, LocalDate from) {
        String kind = "daily-v1-" + dailyStart(from);
        String key = kind + ":" + symbol;
        Entry<DailyHistory> saved = memGet(key);
        if (saved == null) {
            saved = load(kind, symbol, DailyHistory.class);
            if (saved != null) mem.put(key, saved);
        }
        if (saved == null || saved.value() == null || saved.value().points().isEmpty() || !hasLastClose(symbol, saved.fetchedAt())) {
            return getDailyHistory(symbol, from);
        }
        if (System.currentTimeMillis() - saved.fetchedAt() >= HISTORY_TTL_MS && dailyAsked.asMap().putIfAbsent(key, true) == null) {
            queueRefresh(key, () -> {
                getDailyHistory(symbol, from);
                return true;
            });
        }
        return DailyHistoryResult.of(saved.value(), false);
    }

    /** ¿Lo guardado entonces tiene ya todos los días terminados? No si el precio ha saltado: puede ser un split. */
    private boolean hasLastClose(String symbol, long fetchedAt) {
        return !jumps.containsKey(symbol) && !CRYPTO.matcher(symbol).matches()
                && fetchedAt >= lastUsClose(ZonedDateTime.now(NEW_YORK)).toInstant().toEpochMilli();
    }

    /** «BTC-EUR»: cotiza también en fin de semana, así que el cierre de Wall Street no dice si está al día. */
    private static final java.util.regex.Pattern CRYPTO = java.util.regex.Pattern.compile(".+-[A-Z]{3}");

    /** El último cierre de Wall Street (con un margen para que las fuentes lo publiquen), que es el más tardío del día. */
    static ZonedDateTime lastUsClose(ZonedDateTime now) {
        ZonedDateTime close = now.withZoneSameInstant(NEW_YORK).truncatedTo(ChronoUnit.DAYS).withHour(16).withMinute(30);
        while (close.isAfter(now) || close.getDayOfWeek().getValue() > 5) close = close.minusDays(1);
        return close;
    }

    private DailyHistoryResult loadDailyHistory(String symbol, String start) {
        String kind = "daily-v1-" + start;
        String key = kind + ":" + symbol;
        Entry<DailyHistory> cached = memGet(key);
        if (cached == null) cached = load(kind, symbol, DailyHistory.class);
        if (cached != null && cached.value() != null && System.currentTimeMillis() - cached.fetchedAt() < HISTORY_TTL_MS) {
            mem.put(key, cached);
            return DailyHistoryResult.of(cached.value(), false);
        }
        try {
            DailyHistory value = provider.getDailyHistory(symbol, LocalDate.parse(start));
            if (value == null) value = DailyHistory.EMPTY;
            if (value.points().isEmpty() && cached != null && cached.value() != null && !cached.value().points().isEmpty()) {
                throw new MarketSourceException("Sin cierres diarios actualizados");
            }
            mem.put(key, new Entry<>(value, System.currentTimeMillis()));
            cache.save(kind, symbol, value);
            return DailyHistoryResult.of(value, false);
        } catch (RuntimeException e) {
            onProviderError(e, "Sin histórico diario de " + symbol);
        }
        return DailyHistoryResult.of(cached != null && cached.value() != null ? cached.value() : DailyHistory.EMPTY, true);
    }

    /** Histórico de cierres (caché 1 h; sin conexión, el último guardado). */
    public HistoryResult getHistory(String symbol, HistoryRange range) {
        String kind = "history-" + range.id();
        String key = kind + ":" + symbol;
        Entry<List<PricePoint>> hit = memGet(key);
        // Tras un reinicio (cada publicación) la memoria está vacía: lo guardado vale si es reciente, para no pedir a
        // Yahoo el histórico de toda la lista de golpe (eso es lo que le hace limitarnos).
        if (hit == null) {
            hit = load(kind, symbol, POINTS);
            if (hit != null) mem.put(key, hit);
        }
        if (hit != null && hit.value() != null
                && System.currentTimeMillis() - hit.fetchedAt() < (hit.value().isEmpty() ? EMPTY_HISTORY_TTL_MS : HISTORY_TTL_MS)) {
            return new HistoryResult(hit.value(), false);
        }
        try {
            List<PricePoint> points = provider.getHistory(symbol, range);
            if (points.isEmpty() && hit != null && hit.value() != null && !hit.value().isEmpty()) {
                throw new MarketSourceException("Sin cierres históricos");
            }
            mem.put(key, new Entry<>(points, System.currentTimeMillis()));
            cache.save(kind, symbol, points);
            return new HistoryResult(points, false);
        } catch (RuntimeException e) {
            onProviderError(e, "Sin histórico de " + symbol);
        }
        Entry<List<PricePoint>> stored = load(kind, symbol, POINTS);
        return new HistoryResult(stored != null && stored.value() != null ? stored.value() : List.of(), true);
    }

    /**
     * Cierres del periodo de varios valores, para los minigráficos de las tablas. Lo guardado se sirve al momento
     * aunque tenga horas; lo viejo se renueva en segundo plano de uno en uno.
     */
    public Map<String, List<Double>> getSparklines(List<String> symbols, HistoryRange range) {
        Map<String, List<Double>> out = new ConcurrentHashMap<>();
        String kind = "history-" + range.id();
        List<String> unique = new ArrayList<>(new LinkedHashSet<>(symbols));
        // Una sola consulta para todo lo que no está en memoria, en vez de una por símbolo.
        Map<String, Entry<List<PricePoint>>> saved = loadAll(kind, unique, data -> stored.convertValue(data, POINTS));
        // Lo guardado se resuelve aquí mismo, sin hilos; solo lo que hay que pedir se reparte, de dos en dos.
        List<String> toFetch = new ArrayList<>();
        for (String sym : unique) {
            String key = kind + ":" + sym;
            Entry<List<PricePoint>> hit = memGet(key);
            if (hit == null) {
                hit = saved.get(sym);
                if (hit != null) mem.put(key, hit);
            }
            long age = hit != null ? System.currentTimeMillis() - hit.fetchedAt() : Long.MAX_VALUE;
            // Reintentar pronto los vacíos permite aprovechar nuevas fuentes o cobertura recuperada.
            if (hit != null && hit.value() != null && (!hit.value().isEmpty() || age < EMPTY_HISTORY_TTL_MS)) {
                out.put(sym, closes(hit.value()));
                if (age >= SPARK_TTL_MS) queueRefresh(sym, range);
            } else {
                toFetch.add(sym);
            }
        }
        forEach(toFetch, 2, sym -> out.put(sym, closes(getHistory(sym, range).points())));
        Map<String, List<Double>> ordered = new LinkedHashMap<>();
        for (String sym : unique) ordered.put(sym, out.getOrDefault(sym, List.of()));
        return ordered;
    }

    private static List<Double> closes(List<PricePoint> points) {
        return points.stream().map(PricePoint::c).toList();
    }

    /** Renueva históricos viejos poco a poco, sin bloquear la respuesta. */
    private void queueRefresh(String symbol, HistoryRange range) {
        String key = "history-" + range.id() + ":" + symbol;
        queueRefresh(key, () -> {
            Entry<?> hit = mem.getIfPresent(key);
            if (hit != null && System.currentTimeMillis() - hit.fetchedAt() < SPARK_TTL_MS) return false;
            mem.invalidate(key);
            getHistory(symbol, range);
            return true;
        });
    }

    private void queueRefresh(String key, Supplier<Boolean> task) {
        refreshQueue.put(key, task);
        if (!refreshing.compareAndSet(false, true)) return;
        AppThreads.start("market-refresh", () -> {
            try {
                while (!refreshQueue.isEmpty()) {
                    var next = refreshQueue.entrySet().iterator().next();
                    refreshQueue.remove(next.getKey());
                    try {
                        if (!next.getValue().get()) continue;
                    } catch (RuntimeException e) {
                        log.debug("Sin renovar {} en segundo plano: {}", next.getKey(), e.getMessage());
                    }
                    Thread.sleep(REFRESH_GAP_MS);
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            } finally {
                refreshQueue.clear();
                refreshing.set(false);
            }
        });
    }

    // ---------------------------------------------------------------- velas

    /**
     * Velas del gráfico: diarias de los últimos cinco años ({@code interval} null) o intradía recientes. La última va
     * en directo, así que la caché dura lo mismo que la de las cotizaciones; si las fuentes fallan, se sirven las
     * últimas guardadas (las intradía solo en memoria: son muchas y caducan enseguida).
     */
    public CandlesResult getCandles(String symbol, IntradayInterval interval) {
        String id = (interval == null ? "1d" : interval.name()) + ":" + symbol;
        return once(candlesPending, id, () -> loadCandles(symbol, interval));
    }

    /**
     * Velas diarias para pintar el gráfico sin esperar a la fuente (cinco años, entre 1,5 y 6 s): las guardadas, si
     * tienen todos los días terminados. {@code renew} pide a la web las de ahora a continuación, que son las que traen
     * bien la vela de hoy. Lo que necesita el dato exacto usa {@link #getCandles}.
     */
    public CandlesResult getCandlesSaved(String symbol) {
        String key = "candles-5y:" + symbol;
        Entry<List<Candle>> saved = memGet(key);
        if (saved == null) {
            saved = load("candles-5y", symbol, CANDLES);
            if (saved != null && saved.value() != null) mem.put(key, saved);
        }
        if (saved == null || saved.value() == null || saved.value().isEmpty()
                || !hasLastClose(symbol, saved.fetchedAt()) || farFromPrice(symbol, saved.value().getLast().c())) {
            return getCandles(symbol, null);
        }
        boolean old = System.currentTimeMillis() - saved.fetchedAt() >= Math.max(quoteTtlMs, 30_000);
        return new CandlesResult(saved.value(), false, old ? true : null);
    }

    /** Un split sin corregir en lo guardado: el último precio conocido no cuadra con el último cierre. */
    private boolean farFromPrice(String symbol, double close) {
        Entry<Quote> quote = lastQuote(symbol);
        if (quote == null || quote.value().price() == null || quote.value().price() <= 0 || close <= 0) return false;
        double factor = quote.value().price() / close;
        return factor >= JUMP || factor <= 1 / JUMP;
    }

    private CandlesResult loadCandles(String symbol, IntradayInterval interval) {
        boolean daily = interval == null;
        String kind = daily ? "candles-5y" : "candles-" + interval.name();
        String key = kind + ":" + symbol;
        Entry<List<Candle>> hit = memGet(key);
        if (hit != null && System.currentTimeMillis() - hit.fetchedAt() < Math.max(quoteTtlMs, 30_000)) {
            return new CandlesResult(hit.value(), false);
        }
        if (withoutCandles.getIfPresent(key) != null) return new CandlesResult(hit != null ? hit.value() : List.of(), true);
        try {
            List<Candle> candles = daily
                    ? provider.getCandles(symbol, LocalDate.now(ZoneOffset.UTC).minusDays(5 * 366))
                    : provider.getIntradayCandles(symbol, interval);
            if (candles != null && !candles.isEmpty()) {
                long now = System.currentTimeMillis();
                mem.put(key, new Entry<>(candles, now));
                long persisted = candlesPersistedAt.getOrDefault(symbol, 0L);
                // También las primeras tras el cierre, que son las que sirven al volver a arrancar.
                if (daily && (now - persisted >= CANDLES_PERSIST_MS || persisted < lastUsClose(ZonedDateTime.now(NEW_YORK)).toInstant().toEpochMilli())) {
                    cache.save(kind, symbol, candles);
                    candlesPersistedAt.put(symbol, now);
                }
                return new CandlesResult(candles, false);
            }
            withoutCandles.put(key, true);
        } catch (RuntimeException e) {
            onProviderError(e, "Sin velas de " + symbol);
            // Un símbolo que ninguna fuente conoce. Un 429 o una caída no cuentan: cada fuente lleva ya su pausa.
            if (!MarketSourceException.isRateLimit(e) && !MarketSourceException.isOutage(e)) withoutCandles.put(key, true);
        }
        Entry<List<Candle>> stored = hit != null ? hit : daily ? load(kind, symbol, CANDLES) : null;
        // Con su hora de entonces: caducadas, pero sin volver a leerlas de la base de datos en la siguiente vuelta.
        if (hit == null && stored != null && stored.value() != null) mem.put(key, stored);
        return new CandlesResult(stored != null && stored.value() != null ? stored.value() : List.of(), true);
    }

    /**
     * Velas diarias de toda la historia del valor, para cuando el gráfico se aleja más allá de los cinco años. Lo
     * antiguo no cambia: caché de seis horas y, sin conexión, lo último guardado.
     */
    public CandlesResult getAllCandles(String symbol) {
        return once(allCandlesPending, symbol, () -> loadAllCandles(symbol));
    }

    private CandlesResult loadAllCandles(String symbol) {
        String kind = "candles-max";
        String key = kind + ":" + symbol;
        Entry<List<Candle>> hit = memGet(key);
        if (hit != null && System.currentTimeMillis() - hit.fetchedAt() < ALL_CANDLES_TTL_MS) {
            return new CandlesResult(hit.value(), false);
        }
        try {
            List<Candle> candles = provider.getCandles(symbol, LocalDate.of(1970, 1, 1));
            if (candles != null && !candles.isEmpty()) {
                mem.put(key, new Entry<>(candles, System.currentTimeMillis()));
                cache.save(kind, symbol, candles);
                return new CandlesResult(candles, false);
            }
        } catch (RuntimeException e) {
            onProviderError(e, "Sin histórico completo de " + symbol);
        }
        Entry<List<Candle>> stored = hit != null ? hit : load(kind, symbol, CANDLES);
        return new CandlesResult(stored != null && stored.value() != null ? stored.value() : List.of(), true);
    }

    /**
     * Todas las velas intradía que guarda la fuente, para cuando el gráfico se aleja hasta el principio de las
     * recientes. Lo antiguo no cambia (lo nuevo llega con las recientes): media hora de caché; si la fuente falla,
     * lo último que se tuvo o, sin nada, las recientes.
     */
    public CandlesResult getAllIntradayCandles(String symbol, IntradayInterval interval) {
        String id = interval.name() + ":" + symbol;
        String key = "candles-intraday-max:" + id;
        return once(allIntradayPending, id, () -> {
            Entry<List<Candle>> hit = memGet(key);
            if (hit != null && System.currentTimeMillis() - hit.fetchedAt() < ALL_INTRADAY_TTL_MS) {
                return new CandlesResult(hit.value(), false);
            }
            try {
                List<Candle> candles = provider.getAllIntradayCandles(symbol, interval);
                if (candles != null && !candles.isEmpty()) {
                    mem.put(key, new Entry<>(candles, System.currentTimeMillis()));
                    return new CandlesResult(candles, false);
                }
            } catch (RuntimeException e) {
                onProviderError(e, "Sin historia intradía de " + symbol);
            }
            if (hit != null) return new CandlesResult(hit.value(), true);
            return new CandlesResult(getCandles(symbol, interval).candles(), true);
        });
    }

    /**
     * Velas intradía con horario ampliado, para el interruptor de preapertura y después del cierre del gráfico. Si la
     * fuente no las tiene (bolsas sin horario ampliado, fondos) o falla, las de la sesión normal. Caché como las
     * normales: lo reciente, unos segundos; toda la historia, media hora.
     */
    public CandlesResult getExtendedCandles(String symbol, IntradayInterval interval, boolean all) {
        String key = "candles-ext" + (all ? "-max" : "") + ":" + interval.name() + ":" + symbol;
        return once(all ? allIntradayPending : candlesPending, key, () -> {
            Entry<List<Candle>> hit = memGet(key);
            long ttl = all ? ALL_INTRADAY_EXT_TTL_MS : Math.max(quoteTtlMs, 30_000);
            if (hit != null && System.currentTimeMillis() - hit.fetchedAt() < ttl) return new CandlesResult(hit.value(), false);
            try {
                List<Candle> candles = provider.getExtendedIntradayCandles(symbol, interval, all);
                if (candles != null && !candles.isEmpty()) {
                    mem.put(key, new Entry<>(candles, System.currentTimeMillis()));
                    return new CandlesResult(candles, false);
                }
            } catch (RuntimeException e) {
                log.debug("Sin velas con horario ampliado de {}: {}", symbol, e.getMessage());
            }
            if (hit != null) return new CandlesResult(hit.value(), true);
            return all ? getAllIntradayCandles(symbol, interval) : getCandles(symbol, interval);
        });
    }

    /**
     * Dividendos de toda la historia, para ajustar las velas del gráfico. Cambian pocas veces al año: caché de doce
     * horas y, sin conexión, lo último guardado. Lista vacía si la fuente no los tiene.
     */
    public DividendsResult getDividends(String symbol) {
        return once(dividendsPending, symbol, () -> loadDividends(symbol));
    }

    /** Años de splits que se piden de una vez: valen para la cartera (90 días) y para las órdenes antiguas. */
    private static final int SPLIT_YEARS = 2;

    /**
     * Splits publicados desde {@code from} (dos años como mucho), con caché de doce horas; vacía si la fuente no los
     * tiene o no contesta.
     */
    public List<Split> getSplits(String symbol, LocalDate from) {
        return publishedSplits(symbol).stream().filter(s -> !LocalDate.parse(s.date()).isBefore(from)).toList();
    }

    /**
     * ¿Ha habido un split publicado después de {@code day} que baja el precio ({@code down}: uno por varias) o que lo sube
     * (contrasplit)? Los de poca monta (un scrip) no cuentan: mueven el precio como un día cualquiera.
     */
    public boolean splitAfter(String symbol, LocalDate day, LocalDate today, boolean down) {
        return publishedSplits(symbol).stream().filter(s -> down ? s.ratio() >= JUMP : s.ratio() <= 1 / JUMP)
                .map(s -> LocalDate.parse(s.date())).anyMatch(d -> d.isAfter(day) && !d.isAfter(today));
    }

    private List<Split> publishedSplits(String symbol) {
        String key = "splits:" + symbol;
        Entry<List<Split>> hit = memGet(key);
        if (hit != null && System.currentTimeMillis() - hit.fetchedAt() < DIVIDENDS_TTL_MS) return hit.value();
        try {
            List<Split> found = provider.getSplits(symbol, LocalDate.now(ZoneOffset.UTC).minusYears(SPLIT_YEARS));
            List<Split> value = found != null ? found : List.of();
            mem.put(key, new Entry<>(value, System.currentTimeMillis()));
            return value;
        } catch (RuntimeException e) {
            onProviderError(e, "Sin splits de " + symbol);
            return hit != null ? hit.value() : List.of();
        }
    }

    private DividendsResult loadDividends(String symbol) {
        String kind = "dividends";
        String key = kind + ":" + symbol;
        Entry<List<Dividend>> hit = memGet(key);
        if (hit != null && System.currentTimeMillis() - hit.fetchedAt() < DIVIDENDS_TTL_MS) {
            return new DividendsResult(hit.value(), false);
        }
        try {
            List<Dividend> dividends = provider.getDividends(symbol);
            List<Dividend> value = dividends != null ? dividends : List.of();
            mem.put(key, new Entry<>(value, System.currentTimeMillis()));
            if (!value.isEmpty()) cache.save(kind, symbol, value);
            return new DividendsResult(value, false);
        } catch (RuntimeException e) {
            onProviderError(e, "Sin dividendos de " + symbol);
        }
        Entry<List<Dividend>> stored = hit != null ? hit : load(kind, symbol, DIVIDENDS);
        return new DividendsResult(stored != null && stored.value() != null ? stored.value() : List.of(), true);
    }

    // ---------------------------------------------------------------- ficha

    /** Ficha de la empresa (sector y nombre). Cambia poco: se guarda 30 días. null si no hay. */
    public CompanyProfile getProfile(String symbol) {
        Entry<CompanyProfile> stored = load("profile", symbol, CompanyProfile.class);
        if (stored != null && System.currentTimeMillis() - stored.fetchedAt() < PROFILE_TTL_MS) return stored.value();
        try {
            CompanyProfile profile = provider.getProfile(symbol);
            cache.save("profile", symbol, profile);
            return profile;
        } catch (RuntimeException e) {
            onProviderError(e, "Sin ficha de " + symbol);
            return stored != null ? stored.value() : null;
        }
    }

    // ---------------------------------------------------------------- utilidades

    @SuppressWarnings("unchecked")
    private <T> Entry<T> memGet(String key) {
        return (Entry<T>) mem.getIfPresent(key);
    }

    /** Lo guardado en la base de datos de los símbolos que no están en memoria, en una sola consulta. */
    private <T> Map<String, Entry<T>> loadAll(String kind, List<String> symbols, java.util.function.Function<JsonNode, T> parse) {
        List<String> missing = symbols.stream().filter(sym -> mem.getIfPresent(kind + ":" + sym) == null).toList();
        Map<String, Entry<T>> out = new HashMap<>();
        if (missing.isEmpty()) return out;
        cache.findAll(kind, missing).forEach((symbol, row) -> {
            try {
                JsonNode data = row.data();
                out.put(symbol, new Entry<>(data == null || data.isNull() ? null : parse.apply(data), row.fetchedAtMillis()));
            } catch (RuntimeException e) {
                log.warn("Dato guardado ilegible ({} de {}): {}", kind, symbol, e.getMessage());
            }
        });
        return out;
    }

    private <T> Entry<T> load(String kind, String symbol, Class<T> type) {
        MarketCacheRepository.Row row = cache.find(kind, symbol);
        if (row == null) return null;
        try {
            JsonNode data = row.data();
            return new Entry<>(data == null || data.isNull() ? null : stored.treeToValue(data, type), row.fetchedAtMillis());
        } catch (RuntimeException e) {
            log.warn("Dato guardado ilegible ({} de {}): {}", kind, symbol, e.getMessage());
            return null;
        }
    }

    private <T> Entry<T> load(String kind, String symbol, TypeReference<T> type) {
        MarketCacheRepository.Row row = cache.find(kind, symbol);
        if (row == null) return null;
        try {
            JsonNode data = row.data();
            return new Entry<>(data == null || data.isNull() ? null : stored.convertValue(data, type), row.fetchedAtMillis());
        } catch (RuntimeException e) {
            log.warn("Dato guardado ilegible ({} de {}): {}", kind, symbol, e.getMessage());
            return null;
        }
    }

    /**
     * Una sola carga por clave aunque la pidan a la vez varias peticiones: las demás esperan su resultado, como mucho
     * {@link #waitMs}.
     */
    private <T> T once(Map<String, CompletableFuture<T>> pending, String key, Supplier<T> load) {
        CompletableFuture<T> mine = new CompletableFuture<>();
        CompletableFuture<T> existing = pending.putIfAbsent(key, mine);
        if (existing != null) return join(existing);
        try {
            T value = load.get();
            mine.complete(value);
            return value;
        } catch (RuntimeException e) {
            mine.completeExceptionally(e);
            throw e;
        } finally {
            pending.remove(key, mine);
        }
    }

    /** Espera un resultado que trae otro hilo, con tope: pasado {@link #waitMs} falla en vez de seguir esperando. */
    private <T> T join(CompletableFuture<T> f) {
        try {
            return f.get(waitMs, TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            throw new MarketSourceException("La consulta en curso no ha terminado a tiempo");
        } catch (ExecutionException e) {
            if (e.getCause() instanceof RuntimeException re) throw re;
            throw new CompletionException(e.getCause());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new MarketSourceException("Consulta interrumpida", e);
        }
    }

    /**
     * Recorre {@code items} con, como mucho, {@code limit} a la vez (el hilo que llama es uno de ellos). Aquí solo
     * debe llegar lo que sale a una fuente: lo que está en caché se resuelve antes, sin hilos.
     */
    private void forEach(List<String> items, int limit, Consumer<String> fn) {
        AppThreads.forEach("mercado", items, limit, fn);
    }

    private static String isoNow() {
        return YahooProvider.ISO_MS.format(Instant.now());
    }
}

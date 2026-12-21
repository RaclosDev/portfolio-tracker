package com.cartera.service.market;

import com.cartera.util.AppThreads;
import com.cartera.dto.market.Candle;
import com.cartera.dto.market.IntradayInterval;
import com.cartera.dto.market.Quote;
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Function;
import java.util.stream.Stream;

/**
 * Cotizaciones reales para la portada y la demo, que se ven sin sesión: solo una lista cerrada de valores conocidos y
 * nada de ningún usuario. Se guarda unos minutos para que las visitas no lleguen a las fuentes.
 */
@Service
@RequiredArgsConstructor
public class PublicMarketService {

    /** Los de la portada (el mapa de precios). */
    public static final List<String> LANDING = List.of("IBE.MC", "MSFT", "VWCE.DE");
    /** Los de la demo: el mismo catálogo que frontend/src/demo/backend.ts. */
    public static final List<String> DEMO = List.of(
            "IBE.MC", "SAN.MC", "ITX.MC", "BBVA.MC", "REP.MC", "TEF.MC", "AENA.MC", "CABK.MC", "FER.MC", "AMS.MC",
            "AAPL", "MSFT", "NVDA", "GOOGL", "AMZN", "META", "BRK-B", "JPM", "LLY", "AVGO", "V", "KO",
            "VWCE.DE", "SXR8.DE");
    /**
     * Cambio euro-dólar (dólares por euro) con el que la demo valora en euros sus valores en dólares: el mismo par que
     * usa {@link MarketService#getFxRates} con las carteras reales. Va en la copia de la demo con su cotización y sus
     * velas, pero no es un valor del catálogo.
     */
    public static final String DEMO_FX = "EURUSD=X";
    /** Lo que se pide para la copia de la demo: su catálogo y el cambio. */
    static final List<String> DEMO_SNAPSHOT = Stream.concat(DEMO.stream(), Stream.of(DEMO_FX)).toList();
    private static final long TTL_MS = 5 * 60_000;
    /** Las velas intradía de la demo se renuevan cada minuto: la última vela está viva. */
    private static final long INTRADAY_TTL_MS = 60_000;

    public record Snapshot(Map<String, Quote> quotes, Map<String, List<Candle>> candles, long fetchedAt) {}

    private final MarketService market;
    private volatile Snapshot landing;
    private volatile Snapshot demo;
    /**
     * Tope de las velas intradía de la demo en memoria: unas 60.000 velas (una ocupa unos 150 bytes: 9 MB), que son
     * unos treinta gráficos. Era un mapa sin tope ni caducidad: con los 24 valores y los 6 intervalos (144 peticiones
     * sin sesión) retenía para siempre unos 100 MB en un proceso de 512 MB.
     */
    static final long INTRADAY_MAX_POINTS = 60_000;
    private final Cache<String, List<Candle>> intraday = Caffeine.newBuilder()
            .maximumWeight(INTRADAY_MAX_POINTS).weigher((String key, List<Candle> candles) -> 1 + candles.size())
            .expireAfterWrite(Duration.ofMillis(INTRADAY_TTL_MS)).build();
    /*
     * ReentrantLock: viene de cuando las peticiones iban en hilos virtuales, que con un solo procesador (Render)
     * dejaban la app colgada (ver AppThreads). Con hilos de plataforma vale igual.
     */
    private final ReentrantLock landingLock = new ReentrantLock();
    private final ReentrantLock demoLock = new ReentrantLock();
    private final AtomicBoolean refreshing = new AtomicBoolean();

    /** Cotización y velas de 5 minutos de las últimas sesiones. */
    public Snapshot landing() {
        landingLock.lock();
        try {
            if (fresh(landing)) return landing;
            landing = build(LANDING, s -> market.getCandles(s, IntradayInterval.M5).candles());
            return landing;
        } finally {
            landingLock.unlock();
        }
    }

    /**
     * Cotización y velas diarias de cinco años, más el cambio euro-dólar ({@link #DEMO_FX}). Si la copia guardada ha caducado se devuelve igualmente y se renueva
     * por detrás: la visita no espera a las fuentes (unos segundos con 24 valores). Solo espera la primera de todas.
     */
    public Snapshot demo() {
        Snapshot current = demo;
        if (current != null && !current.quotes().isEmpty()) {
            if (!fresh(current) && refreshing.compareAndSet(false, true)) {
                AppThreads.start("demo-refresh", () -> {
                    try {
                        rebuildDemo();
                    } finally {
                        refreshing.set(false);
                    }
                });
            }
            return current;
        }
        return rebuildDemo();
    }

    private Snapshot rebuildDemo() {
        demoLock.lock();
        try {
            if (fresh(demo)) return demo;
            Snapshot built = build(DEMO_SNAPSHOT, s -> market.getCandles(s, null).candles());
            // Una renovación fallida (sin cotizaciones) no tapa la copia anterior.
            if (!built.quotes().isEmpty() || demo == null) demo = built;
            return demo;
        } finally {
            demoLock.unlock();
        }
    }

    /** Velas intradía reales de un valor del catálogo de la demo; vacío si no es de la lista o no hay datos. */
    public List<Candle> demoIntraday(String symbol, IntradayInterval interval) {
        if (!DEMO.contains(symbol)) return List.of();
        String key = symbol + "|" + interval.id();
        List<Candle> cached = intraday.getIfPresent(key);
        if (cached != null) return cached;
        List<Candle> candles = market.getCandles(symbol, interval).candles();
        List<Candle> list = candles == null ? List.of() : List.copyOf(candles);
        // Un fallo de la fuente no se guarda: la siguiente visita lo vuelve a intentar.
        if (!list.isEmpty()) intraday.put(key, list);
        return list;
    }

    /** Velas intradía de la demo que hay ahora en memoria, ya aplicado el tope. */
    long intradayPoints() {
        intraday.cleanUp();
        return intraday.policy().eviction().orElseThrow().weightedSize().orElse(0);
    }

    private static boolean fresh(Snapshot s) {
        return s != null && !s.quotes().isEmpty() && System.currentTimeMillis() - s.fetchedAt() < TTL_MS;
    }

    private Snapshot build(List<String> symbols, Function<String, List<Candle>> candlesOf) {
        Map<String, Quote> quotes = new LinkedHashMap<>(market.getQuotes(symbols));
        Map<String, List<Candle>> candles = new LinkedHashMap<>();
        try (ExecutorService pool = AppThreads.perTask("demo-velas")) {
            Map<String, Future<List<Candle>>> pending = new LinkedHashMap<>();
            for (String s : symbols) pending.put(s, pool.submit(() -> candlesOf.apply(s)));
            for (var e : pending.entrySet()) {
                try {
                    List<Candle> list = e.getValue().get();
                    if (list != null && !list.isEmpty()) candles.put(e.getKey(), list);
                } catch (Exception ignored) {
                    // Sin velas de ese valor: la demo usa las suyas.
                    if (Thread.currentThread().isInterrupted()) break;
                }
            }
        }
        quotes.values().removeIf(q -> q == null || q.price() == null);
        return new Snapshot(Map.copyOf(quotes), Map.copyOf(candles), System.currentTimeMillis());
    }
}

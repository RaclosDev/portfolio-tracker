package com.cartera.service.portfolio;

import com.cartera.util.AppThreads;
import com.cartera.dto.market.AnalystTargets;
import com.cartera.dto.market.CompanyProfile;
import com.cartera.event.UserDataChangedEvent;
import com.cartera.event.UserDeletedEvent;
import com.cartera.dto.market.DailyHistoryResult;
import com.cartera.dto.market.DividendsResult;
import com.cartera.dto.market.FundComposition;
import com.cartera.dto.market.PricePoint;
import com.cartera.dto.market.Quote;
import com.cartera.dto.portfolio.InstrumentResponse;
import com.cartera.dto.portfolio.OperationResponse;
import com.cartera.dto.portfolio.PortfolioDtos.AvailableHistory;
import com.cartera.dto.portfolio.PortfolioDtos.CarteraView;
import com.cartera.dto.portfolio.PortfolioDtos.ExcludedInstrument;
import com.cartera.dto.portfolio.PortfolioDtos.HistoryPoint;
import com.cartera.dto.portfolio.PortfolioDtos.HoldingDividends;
import com.cartera.dto.portfolio.PortfolioDtos.PortfolioHistory;
import com.cartera.dto.portfolio.PortfolioDtos.PortfolioQuotes;
import com.cartera.dto.portfolio.PortfolioDtos.WidgetSummary;
import com.cartera.exception.ApiException;
import com.cartera.model.Instrument;
import com.cartera.model.Operation;
import com.cartera.model.OperationType;
import com.cartera.repository.InstrumentRepository;
import com.cartera.repository.OperationRepository;
import com.cartera.service.market.MarketService;
import com.cartera.service.market.MarketService.MinorUnit;
import com.cartera.service.market.YahooProvider;
import com.cartera.service.market.composition.CompositionService;
import com.cartera.service.market.composition.CompositionSource;
import com.cartera.util.MarketSymbols;
import com.github.benmanes.caffeine.cache.Cache;
import org.springframework.context.event.EventListener;
import com.github.benmanes.caffeine.cache.Caffeine;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.UnaryOperator;
import java.util.stream.Stream;

/**
 * Cartera real: el registro de operaciones y los precios de hoy. Los cálculos (FIFO, plusvalías, Renta) los hace el
 * cliente; el servidor da los datos, el histórico de valor y valida que el registro siga cuadrando antes de guardar.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class PortfolioService {

    /** Fichas pedidas a Yahoo en cada carga como mucho (el resto, en las siguientes). */
    private static final int PROFILES_PER_VIEW = 8;
    /** Un valor sin sector o nombre en Yahoo se vuelve a pedir como pronto al día siguiente. */
    private static final long PROFILE_RETRY_MS = 24 * 3_600_000L;
    private static final int MAX_PROFILE_MEMORY = 5000;
    /** Peticiones de históricos a la vez: una cartera importada puede tener cientos de valores. */
    private static final int HISTORY_CONCURRENCY = 2;
    /** Meses de dividendos que recibe la web: el último año y el anterior, para saber cada cuánto paga el valor. */
    private static final int DIVIDENDS_MONTHS = 25;
    private static final ZoneId MADRID = ZoneId.of("Europe/Madrid");

    private final OperationRepository operations;
    private final InstrumentRepository instruments;
    private final MarketService market;
    private final CompositionService compositions;

    private final Set<UUID> profilesRunning = ConcurrentHashMap.newKeySet();
    /** Cuándo se pidió la ficha de cada valor: los que Yahoo no completa no bloquean a los siguientes. */
    /** Fichas ya pedidas (usuario:ticker): no se vuelven a pedir hasta pasado un día. */
    private final Cache<String, Boolean> profileTried = Caffeine.newBuilder()
            .expireAfterWrite(Duration.ofMillis(PROFILE_RETRY_MS)).maximumSize(MAX_PROFILE_MEMORY).build();
    /**
     * Valores que cada usuario tiene en cartera. El sondeo de precios (cada dos segundos con la cartera en pantalla)
     * los toma de aquí en vez de leer todas las operaciones y recalcular el registro cada vez. Se descarta en cuanto
     * el usuario cambia algo ({@link UserDataChangedEvent}); la caducidad corta cubre lo que no pase por ahí.
     */
    private final Cache<UUID, List<Instrument>> heldCache = Caffeine.newBuilder()
            .expireAfterWrite(Duration.ofSeconds(60)).maximumSize(2_000).build();

    @EventListener
    public void onUserDataChanged(UserDataChangedEvent event) {
        heldCache.invalidate(event.userId());
    }

    @EventListener
    public void onUserDeleted(UserDeletedEvent event) {
        heldCache.invalidate(event.userId());
    }

    /** Antigüedad máxima normal de los precios de la cartera. */
    public long defaultMaxAgeMs() {
        return market.quoteTtlMs();
    }

    /** {@code maxAgeMs}: antigüedad máxima de los precios (más corta con la cartera en pantalla). */
    public CarteraView view(UUID userId, boolean force, long maxAgeMs) {
        return view(userId, force, maxAgeMs, null);
    }

    /** La primera carga: sale con los últimos precios conocidos, sin esperar a la fuente ({@code CarteraView.renew}). */
    public CarteraView firstView(UUID userId, long maxAgeMs) {
        return view(userId, false, maxAgeMs, new AtomicBoolean());
    }

    private CarteraView view(UUID userId, boolean force, long maxAgeMs, AtomicBoolean renew) {
        List<Operation> ops = operations.findAllOrdered(userId);
        List<Instrument> all = instruments.findByUserIdOrderByTicker(userId);
        Set<String> open = openTickers(Ledger.compute(ops, all));
        List<Instrument> held = all.stream().filter(i -> open.contains(i.getTicker())).toList();
        heldCache.put(userId, held);
        PortfolioQuotes p = prices(held, force, maxAgeMs, renew);
        fillKinds(userId, held, p.quotes(), ops);

        List<Instrument> profileOrder = new ArrayList<>(held);
        all.stream().filter(i -> !open.contains(i.getTicker())).forEach(profileOrder::add);
        fillProfilesInBackground(userId, profileOrder);

        return new CarteraView(all.stream().map(InstrumentResponse::of).toList(),
                ops.stream().map(OperationResponse::of).toList(), p.quotes(), p.fx(), p.fxStale(), p.generatedAt(),
                p.throttledUntil(), renew != null && renew.get() ? true : null);
    }

    /** Solo los precios y divisas de la cartera: lo que cambia cada dos segundos con ella en pantalla. */
    public PortfolioQuotes quotes(UUID userId, long maxAgeMs) {
        return prices(heldCache.get(userId, this::loadHeld), false, maxAgeMs, null);
    }

    private List<Instrument> loadHeld(UUID userId) {
        List<Operation> ops = operations.findAllOrdered(userId);
        List<Instrument> all = instruments.findByUserIdOrderByTicker(userId);
        Set<String> open = openTickers(Ledger.compute(ops, all));
        return all.stream().filter(i -> open.contains(i.getTicker())).toList();
    }

    /** Precio solo de lo que sigue en cartera; de una posición con varios tickers (mismo ISIN), todos ellos. */
    private PortfolioQuotes prices(List<Instrument> held, boolean force, long maxAgeMs, AtomicBoolean renew) {
        List<String> symbols = held.stream().map(Instrument::getSymbol).filter(Objects::nonNull).distinct().toList();
        Map<String, Quote> quotes = renew != null ? market.getLastQuotes(symbols, maxAgeMs, renew)
                : market.getQuotes(symbols, force, maxAgeMs);
        // La cartera va siempre en euros (costes, Renta): no depende de la divisa base de la lista.
        Set<String> fxStale = new LinkedHashSet<>();
        List<String> currencies = Stream.concat(quotes.values().stream().map(Quote::currency),
                held.stream().map(Instrument::getCurrency)).filter(Objects::nonNull).distinct().toList();
        Map<String, Double> fx = renew != null ? market.getLastFxRates("EUR", currencies, fxStale, renew)
                : market.getFxRates("EUR", currencies, null, fxStale);
        return new PortfolioQuotes(new LinkedHashMap<>(quotes), fx, List.copyOf(fxStale),
                YahooProvider.ISO_MS.format(Instant.now()), market.throttledUntilIso());
    }

    /** {@code only}: solo esos tickers (la cartera filtrada en pantalla); null, todos. */
    public PortfolioHistory history(UUID userId, LocalDate from, LocalDate to, Set<String> only) {
        if (from.isBefore(LocalDate.of(1900, 1, 1))) throw ApiException.badRequest("La fecha debe ser posterior a 1900");
        if (from.isAfter(to)) throw ApiException.badRequest("La fecha inicial debe ser anterior a la final");
        if (from.plusDays(100 * 366).isBefore(to)) throw ApiException.badRequest("El periodo máximo es de 100 años");
        if (to.isAfter(LocalDate.now(MADRID))) {
            throw ApiException.badRequest("El histórico no admite fechas futuras");
        }

        List<Operation> every = operations.findAllOrdered(userId);
        List<Operation> ops = only == null ? every : every.stream().filter(o -> only.contains(o.getTicker())).toList();
        List<Instrument> all = instruments.findByUserIdOrderByTicker(userId).stream()
                .filter(i -> only == null || only.contains(i.getTicker())).toList();
        Set<String> crossing = only == null ? Set.of() : crossingTransfers(every, only);
        Set<String> relevant = historyTickers(ops, all, from, to);
        List<Instrument> selected = all.stream().filter(i -> relevant.contains(i.getTicker())).toList();

        Map<String, DailyHistoryResult> prices = new ConcurrentHashMap<>();
        List<String> symbols = selected.stream().map(Instrument::getSymbol).filter(Objects::nonNull).distinct().toList();
        LocalDate start = from.minusDays(1);
        // Como mucho HISTORY_CONCURRENCY a la vez, y en cuanto acaba una empieza la siguiente (sin esperar al lote).
        // Antes se creaba un hilo por valor (parados en un semáforo los que sobraban); ahora, los del tope.
        AppThreads.forEach("cartera", symbols, HISTORY_CONCURRENCY, s -> prices.put(s, market.getDailyHistorySaved(s, start)));
        boolean stale = prices.values().stream().anyMatch(DailyHistoryResult::stale);

        Map<String, List<PricePoint>> fx = new LinkedHashMap<>();
        List<String> currencies = selected.stream().map(i -> currencyOf(i, prices)).distinct().toList();
        for (String currency : currencies) {
            if ("EUR".equals(currency)) continue;
            MinorUnit unit = MarketService.MINOR_UNITS.getOrDefault(currency, new MinorUnit(currency, 1));
            DailyHistoryResult h = market.getDailyHistorySaved("EUR" + unit.major() + "=X", start);
            fx.put(currency, h.points().stream().map(p -> new PricePoint(p.t(), p.c() * unit.factor())).toList());
            stale |= h.stale();
        }

        List<HistoryPoint> points = PortfolioHistoryCalculator.compute(ops, all, prices, fx, from, to, crossing);

        // Con todos los días completos no hay nada que apartar.
        AvailableHistory available = points.stream().allMatch(p -> p.missing().isEmpty()) ? null
                : available(ops, all, selected, prices, fx, from, to, crossing);
        List<String> missing = points.stream().flatMap(p -> p.missing().stream()).distinct().toList();
        return new PortfolioHistory(from.toString(), to.toString(), points, stale, missing, available);
    }

    /**
     * El histórico sin los valores que no tienen precios; null si no se aparta ninguno o si no queda nada. Se aparta la
     * posición entera: los tickers con el mismo ISIN se valoran con la cotización del canónico, así que ni sobra la
     * falta de precios de otra bolsa ni valen unas compras sin las demás.
     */
    private static AvailableHistory available(List<Operation> ops, List<Instrument> all, List<Instrument> selected,
                                              Map<String, DailyHistoryResult> prices, Map<String, List<PricePoint>> fx,
                                              LocalDate from, LocalDate to, Set<String> crossing) {
        Map<String, String> canonical = Ledger.canonicalTickers(all);
        UnaryOperator<String> position = ticker -> canonical.getOrDefault(ticker, ticker);
        List<Instrument> positions = selected.stream().filter(i -> position.apply(i.getTicker()).equals(i.getTicker())).toList();
        LocalDate earliest = from.minusDays(8);
        Set<String> excluded = new HashSet<>();
        for (Instrument i : positions) {
            DailyHistoryResult h = i.getSymbol() == null ? null : prices.get(i.getSymbol());
            String currency = currencyOf(i, prices);
            if (!hasPrices(h == null ? null : h.points(), earliest, to)
                    || (!"EUR".equals(currency) && !hasPrices(fx.get(currency), earliest, to))) {
                excluded.add(i.getTicker());
            }
        }
        // Un histórico parcial debe excluir toda la cadena de fondos enlazados por traspasos.
        boolean changed = true;
        while (changed) {
            changed = false;
            Set<String> refs = new HashSet<>();
            ops.stream().filter(o -> excluded.contains(position.apply(o.getTicker())) && o.getTransferRef() != null)
                    .forEach(o -> refs.add(o.getTransferRef()));
            for (Operation o : ops) {
                if (o.getTransferRef() != null && refs.contains(o.getTransferRef()) && excluded.add(position.apply(o.getTicker()))) {
                    changed = true;
                }
            }
        }
        List<Instrument> out = positions.stream().filter(i -> excluded.contains(i.getTicker())).toList();
        if (out.isEmpty() || out.size() == positions.size()) return null;
        List<HistoryPoint> partial = PortfolioHistoryCalculator.compute(
                ops.stream().filter(o -> !excluded.contains(position.apply(o.getTicker()))).toList(),
                all.stream().filter(i -> !excluded.contains(position.apply(i.getTicker()))).toList(), prices, fx, from, to, crossing);
        return new AvailableHistory(partial, positions.size() - out.size(),
                out.stream().map(i -> new ExcludedInstrument(i.getTicker(),
                        i.getName() == null || i.getName().isEmpty() ? i.getTicker() : i.getName())).toList());
    }

    /** Traspasos con un lado dentro de {@code only} y el otro fuera: para esa parte de la cartera, dinero que entra o sale. */
    static Set<String> crossingTransfers(List<Operation> ops, Set<String> only) {
        Set<String> inside = new HashSet<>();
        Set<String> outside = new HashSet<>();
        for (Operation o : ops) {
            if (o.getTransferRef() != null) (only.contains(o.getTicker()) ? inside : outside).add(o.getTransferRef());
        }
        inside.retainAll(outside);
        return inside;
    }

    /**
     * Tickers cuyo precio hace falta para el histórico del periodo: lo que había en cartera al empezar y lo que entra
     * durante el periodo. De cada uno, también su ticker canónico: el histórico valora cada posición con la cotización
     * del canónico de su ISIN ({@link PortfolioHistoryCalculator}), y si solo se pedía la del ticker comprado (otro del
     * mismo ISIN), el canónico se quedaba sin precio y el histórico, en blanco.
     */
    static Set<String> historyTickers(List<Operation> ops, List<Instrument> all, LocalDate from, LocalDate to) {
        Map<String, String> canonical = Ledger.canonicalTickers(all);
        List<Operation> before = ops.stream().filter(o -> o.getDate().isBefore(from)).toList();
        Set<String> relevant = new HashSet<>();
        Ledger.compute(before, all).positions().stream().filter(p -> p.shares() > 1e-6)
                .forEach(p -> {
                    relevant.add(p.ticker());
                    relevant.addAll(p.members());
                });
        for (Operation o : ops) {
            boolean inRange = !o.getDate().isBefore(from) && !o.getDate().isAfter(to);
            if (inRange && (o.getType() == OperationType.BUY || o.getType() == OperationType.SCRIP
                    || o.getType() == OperationType.TRANSFER_IN)) {
                relevant.add(o.getTicker());
                relevant.add(canonical.getOrDefault(o.getTicker(), o.getTicker()));
            }
        }
        return relevant;
    }

    /** Lanza un error 400 si el registro no cuadra (se vende más de lo que hay…). */
    public static void assertValid(List<Operation> operations, List<Instrument> instruments) {
        List<Ledger.Issue> issues = Ledger.compute(operations, instruments).issues();
        if (!issues.isEmpty()) {
            throw ApiException.badRequest(String.join(" ", issues.stream().map(Ledger.Issue::message).toList()));
        }
    }

    /** Composición de cada fondo o ETF que sigue en cartera, por ticker (null: ninguna fuente la tiene). */
    public Map<String, FundComposition> composition(UUID userId) {
        List<Operation> ops = operations.findAllOrdered(userId);
        List<Instrument> all = instruments.findByUserIdOrderByTicker(userId);
        Set<String> open = new HashSet<>();
        Ledger.compute(ops, all).positions().stream().filter(Ledger.Position::open).forEach(p -> open.add(p.ticker()));
        List<Instrument> held = all.stream().filter(i -> open.contains(i.getTicker())).toList();
        Map<String, Quote> quotes = market.getQuotes(held.stream().map(Instrument::getSymbol).filter(Objects::nonNull).toList());
        record Fund(String ticker, CompositionSource.Ref ref) {
        }
        List<Fund> funds = new ArrayList<>();
        for (Instrument i : held) {
            Quote quote = i.getSymbol() != null ? quotes.get(i.getSymbol()) : null;
            String isin = i.getIsin() != null ? i.getIsin() : quote != null && quote.isin() != null ? quote.isin()
                    : MarketSymbols.isinInSymbol(i.getSymbol());
            boolean candidate = quote != null && quote.quoteType() != null ? MarketSymbols.isFundType(quote.quoteType()) : isin != null;
            if (candidate) {
                if (quote != null) compositions.rememberIsin(i.getSymbol(), quote.isin());
                funds.add(new Fund(i.getTicker(), new CompositionSource.Ref(
                        isin != null ? isin.toUpperCase(java.util.Locale.ROOT) : null, i.getSymbol())));
            }
        }
        Map<String, FundComposition> out = new ConcurrentHashMap<>();
        Map<String, Boolean> none = new ConcurrentHashMap<>();
        // De tres en tres: la primera vez cada fondo puede recorrer varias fuentes.
        try (var pool = AppThreads.perTask("cartera")) {
            for (int i = 0; i < funds.size(); i += 3) {
                funds.subList(i, Math.min(i + 3, funds.size())).stream().map(f -> pool.submit(() -> {
                    FundComposition c = compositions.getComposition(f.ref());
                    if (c != null) out.put(f.ticker(), c);
                    else none.put(f.ticker(), true);
                })).toList().forEach(PortfolioService::await);
            }
        }
        // El orden de la cartera y los fondos sin composición como null (el cliente distingue «no tiene» de «no es fondo»).
        Map<String, FundComposition> ordered = new LinkedHashMap<>();
        for (Fund f : funds) if (out.containsKey(f.ticker()) || none.containsKey(f.ticker())) ordered.put(f.ticker(), out.get(f.ticker()));
        return ordered;
    }

    /**
     * Dividendos por acción de lo que sigue en cartera, por ticker, desde hace {@link #DIVIDENDS_MONTHS} meses: con ellos
     * la web calcula lo que se espera cobrar. Solo lo que tiene símbolo; el valor sin dividendos sale con la lista vacía.
     */
    public Map<String, HoldingDividends> dividends(UUID userId) {
        List<Operation> ops = operations.findAllOrdered(userId);
        List<Instrument> all = instruments.findByUserIdOrderByTicker(userId);
        Set<String> open = openTickers(Ledger.compute(ops, all));
        List<Instrument> held = all.stream().filter(i -> i.getSymbol() != null && open.contains(i.getTicker())).toList();
        Map<String, AnalystTargets> targets = market.getTargets(
                // Los fondos y ETF no tienen ficha de analistas: preguntar por ellos es gastar consultas.
                held.stream().filter(i -> !"ETF".equals(i.getKind()) && !"FUND".equals(i.getKind())).map(Instrument::getSymbol).distinct().toList(), false);
        String from = LocalDate.now(MADRID).minusMonths(DIVIDENDS_MONTHS).toString();
        Map<String, HoldingDividends> found = new ConcurrentHashMap<>();
        // De tres en tres, como la composición: sin nada guardado, cada valor es una consulta a la fuente.
        try (var pool = AppThreads.perTask("cartera")) {
            for (int i = 0; i < held.size(); i += 3) {
                held.subList(i, Math.min(i + 3, held.size())).stream().map(h -> pool.submit(() -> {
                    DividendsResult r = market.getDividends(h.getSymbol());
                    AnalystTargets t = targets.get(h.getSymbol());
                    found.put(h.getTicker(), new HoldingDividends(
                            r.dividends().stream().filter(d -> d.date().compareTo(from) >= 0).toList(),
                            t == null ? null : t.exDividend(), r.stale()));
                })).toList().forEach(PortfolioService::await);
            }
        }
        Map<String, HoldingDividends> ordered = new LinkedHashMap<>();
        for (Instrument h : held) if (found.containsKey(h.getTicker())) ordered.put(h.getTicker(), found.get(h.getTicker()));
        return ordered;
    }

    /** Valor de la cartera y su variación, para el widget de Android. */
    public WidgetSummary widget(UUID userId) {
        List<Operation> ops = operations.findAllOrdered(userId);
        List<Instrument> all = instruments.findByUserIdOrderByTicker(userId);
        List<Ledger.Position> open = Ledger.compute(ops, all).positions().stream().filter(Ledger.Position::open).toList();
        Set<String> members = new HashSet<>();
        open.forEach(p -> {
            members.add(p.ticker());
            members.addAll(p.members());
        });
        List<Instrument> held = all.stream().filter(i -> members.contains(i.getTicker())).toList();
        PortfolioQuotes p = prices(held, false, defaultMaxAgeMs(), null);
        return WidgetCalculator.compute(open, ops, held, p.quotes(), p.fx(), LocalDate.now(MADRID), p.generatedAt());
    }

    static Set<String> openTickers(Ledger ledger) {
        Set<String> open = new HashSet<>();
        ledger.positions().stream().filter(Ledger.Position::open).forEach(p -> {
            open.add(p.ticker());
            open.addAll(p.members());
        });
        return open;
    }

    private static String currencyOf(Instrument i, Map<String, DailyHistoryResult> prices) {
        DailyHistoryResult h = i.getSymbol() == null ? null : prices.get(i.getSymbol());
        return h != null && h.currency() != null ? h.currency() : i.getCurrency();
    }

    private static boolean hasPrices(List<PricePoint> series, LocalDate from, LocalDate to) {
        if (series == null) return false;
        String lo = from.toString();
        String hi = to.toString();
        return series.stream().anyMatch(p -> {
            String d = p.t().substring(0, 10);
            return Double.isFinite(p.c()) && p.c() > 0 && d.compareTo(lo) >= 0 && d.compareTo(hi) <= 0;
        });
    }

    /** Sector y nombre desde Yahoo para los valores que no los tienen (en segundo plano, poco a poco). */
    private void fillProfilesInBackground(UUID userId, List<Instrument> candidates) {
        List<Instrument> pending = candidates.stream()
                .filter(i -> i.getSymbol() != null && (isBlank(i.getSector()) || isBlank(i.getName())))
                .filter(i -> profileTried.getIfPresent(userId + ":" + i.getTicker()) == null)
                .limit(PROFILES_PER_VIEW)
                .toList();
        if (pending.isEmpty() || !profilesRunning.add(userId)) return;
        AppThreads.start("fichas-" + userId, () -> {
            try {
                for (Instrument i : pending) {
                    profileTried.put(userId + ":" + i.getTicker(), Boolean.TRUE);
                    CompanyProfile p = market.getProfile(i.getSymbol());
                    if (p != null) instruments.fillProfile(userId, i.getTicker(), p.sector(), p.name(), Instant.now());
                }
            } catch (RuntimeException e) {
                // Sin ficha no pasa nada: se intentará en otra carga.
                log.debug("Fichas de la cartera sin completar: {}", e.getMessage());
            } finally {
                profilesRunning.remove(userId);
            }
        });
    }

    /**
     * Guarda el tipo de los valores que aún no lo tienen con el de su cotización (acción, ETF o fondo). Es el mismo dato
     * con el que el navegador ya decidía; guardado, la Renta deja de depender de que la fuente responda (lo vendido no
     * tiene cotización). Nunca pisa un tipo ya guardado (lo puede haber elegido el usuario). No se rellena:
     * <ul>
     *   <li>un símbolo de Stuttgart ({@code .SG}): Yahoo marca allí como fondo casi todo (ver {@code MarketService.sameKind});</li>
     *   <li>un tipo que no sea fondo en un valor con traspasos: el servidor empezaría a rechazar un registro que ya
     *   tiene (y el usuario no podría ni borrar el traspaso); el navegador ya lo marca con la cotización.</li>
     * </ul>
     * Un fallo de la base no tumba la cartera: se registra y se intentará en la siguiente carga.
     */
    void fillKinds(UUID userId, List<Instrument> held, Map<String, Quote> quotes, List<Operation> ops) {
        Set<String> transferred = new HashSet<>();
        ops.stream().filter(o -> o.getTransferRef() != null).forEach(o -> transferred.add(o.getTicker()));
        for (Instrument i : held) {
            String kind = kindFromQuote(i, quotes, transferred);
            if (kind == null) continue;
            try {
                instruments.fillKind(userId, i.getTicker(), kind, Instant.now());
                i.setKind(kind);
            } catch (RuntimeException e) {
                log.warn("No se pudo guardar el tipo de {}: {}", i.getTicker(), e.getMessage());
                return;
            }
        }
    }

    static String kindFromQuote(Instrument i, Map<String, Quote> quotes, Set<String> transferred) {
        if (i.getKind() != null || i.getSymbol() == null || i.getSymbol().toUpperCase(java.util.Locale.ROOT).endsWith(".SG")) return null;
        Quote quote = quotes.get(i.getSymbol());
        String kind = quote == null ? null : Instrument.kindOfQuoteType(quote.quoteType());
        if (kind == null || (!Instrument.FUND.equals(kind) && transferred.contains(i.getTicker()))) return null;
        return kind;
    }

    private static boolean isBlank(String s) {
        return s == null || s.isEmpty();
    }

    private static void await(java.util.concurrent.Future<?> f) {
        try {
            f.get();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        } catch (java.util.concurrent.ExecutionException e) {
            if (e.getCause() instanceof RuntimeException re) throw re;
            throw new IllegalStateException(e.getCause());
        }
    }
}

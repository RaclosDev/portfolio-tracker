package com.cartera.service.portfolio;

import com.cartera.dto.market.PriceJump;
import com.cartera.dto.market.Split;
import com.cartera.dto.portfolio.PortfolioDtos.PendingSplit;
import com.cartera.model.Instrument;
import com.cartera.model.Operation;
import com.cartera.model.OperationType;
import com.cartera.repository.InstrumentRepository;
import com.cartera.repository.OperationRepository;
import com.cartera.repository.WatchItemRepository;
import com.cartera.service.market.FinancialHubProvider;
import com.cartera.service.market.MarketService;
import com.cartera.util.AppThreads;
import com.cartera.util.Isin;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/** Splits y contrasplits de lo que hay en cartera que aún no están en el registro, y el ISIN nuevo que dejan. */
@Slf4j
@Service
@RequiredArgsConstructor
public class SplitService {

    /** Días hacia atrás en los que se buscan. */
    static final int LOOK_BACK_DAYS = 90;
    private static final int CONCURRENCY = 2;
    private static final ZoneId MADRID = ZoneId.of("Europe/Madrid");

    private final OperationRepository operations;
    private final InstrumentRepository instruments;
    private final WatchItemRepository watchItems;
    private final MarketService market;
    private final FinancialHubProvider financialHub;
    private final TransactionTemplate tx;

    /** Los que faltan por apuntar, para que el usuario los aplique: nunca se añade una operación sin que él lo diga. */
    public List<PendingSplit> pending(UUID userId) {
        List<Operation> ops = operations.findAllOrdered(userId);
        List<Instrument> all = instruments.findByUserIdOrderByTicker(userId);
        Map<String, String> canonical = Ledger.canonicalTickers(all);
        Map<String, Instrument> byTicker = new ConcurrentHashMap<>();
        all.forEach(i -> byTicker.put(i.getTicker(), i));
        LocalDate since = LocalDate.now(MADRID).minusDays(LOOK_BACK_DAYS);
        LocalDate start = historyStart(ops);
        Map<String, PendingSplit> found = new ConcurrentHashMap<>();
        List<Instrument> held = Ledger.compute(ops, all).positions().stream().filter(Ledger.Position::open)
                .map(p -> byTicker.get(p.ticker()))
                .filter(i -> i != null && i.getSymbol() != null && !Instrument.FUND.equals(i.getKind())).toList();
        AppThreads.forEach("splits", held, CONCURRENCY, i -> {
            List<LocalDate> applied = ops.stream()
                    .filter(o -> o.getType() == OperationType.SPLIT && !o.getDate().isBefore(since.minusDays(SplitDetector.NEAR_DAYS))
                            && canonical.getOrDefault(o.getTicker(), o.getTicker()).equals(i.getTicker()))
                    .map(Operation::getDate).toList();
            if (!applied.isEmpty()) renewIsin(userId, i, all);
            Split split = find(i.getSymbol(), since, start);
            if (split == null) return;
            LocalDate date = LocalDate.parse(split.date());
            if (applied.stream().anyMatch(d -> SplitDetector.near(d, date))) return;
            // Lo comprado después del split ya está en acciones nuevas: solo cuenta lo que había antes.
            boolean before = Ledger.compute(ops.stream().filter(o -> o.getDate().isBefore(date)).toList(), all)
                    .positions().stream().anyMatch(p -> p.open() && p.ticker().equals(i.getTicker()));
            if (before) found.put(i.getTicker(), new PendingSplit(i.getTicker(), split.date(), split.ratio()));
        });
        return found.values().stream().sorted(Comparator.comparing(PendingSplit::ticker)).toList();
    }

    /**
     * El mismo arranque que pide la gráfica de Evolución al entrar (un año, o la primera operación, y su víspera): los cierres se guardan por año
     * de inicio, y con «hace 90 días» se descargaba y guardaba otra vez lo mismo de cada valor.
     */
    static LocalDate historyStart(List<Operation> ops) {
        LocalDate year = LocalDate.now(MADRID).minusYears(1);
        LocalDate first = ops.stream().map(Operation::getDate).min(Comparator.naturalOrder()).orElse(year);
        return (first.isAfter(year) ? first : year).minusDays(1);
    }

    /** El último split: el que publica la fuente y, si no publica ninguno, el contrasplit que se ve en los cierres. */
    private Split find(String symbol, LocalDate since, LocalDate start) {
        Split published = market.getSplits(symbol, since).stream().filter(s -> SplitDetector.relevant(s.ratio()))
                .filter(s -> !LocalDate.parse(s.date()).isAfter(LocalDate.now(MADRID)))
                .max(Comparator.comparing(Split::date)).orElse(null);
        if (published != null) return published;
        // Los guardados, como la gráfica: se renuevan por detrás y, con un salto de precio reciente, se piden antes.
        Split seen = SplitDetector.reverseSplitInCloses(market.getDailyHistorySaved(symbol, start).points(), since);
        // La fuente puede haber corregido ya unos días: si se vio saltar el precio en directo, esa es la fecha buena.
        PriceJump jump = seen == null ? null : market.recentJump(symbol);
        if (jump == null || Math.abs(Math.log(jump.after() / jump.before() * seen.ratio())) > Math.log(1.25)) return seen;
        return new Split(jump.at().atZone(MADRID).toLocalDate().toString(), seen.ratio());
    }

    /**
     * Un split suele estrenar ISIN. Sin ponerlo al día, el Excel del bróker con el nuevo no se podía importar. Solo
     * cambia si es del mismo país y ningún otro valor lo tiene ya.
     */
    private void renewIsin(UUID userId, Instrument i, List<Instrument> all) {
        String old = i.getIsin();
        if (old == null || !Isin.isIsin(old)) return;
        String now;
        try {
            now = financialHub.isinOf(i.getSymbol());
        } catch (RuntimeException e) {
            return; // la fuente no contesta: en la siguiente consulta
        }
        if (now == null || now.equals(old) || !Isin.hasValidCheckDigit(now) || !now.startsWith(old.substring(0, 2))
                || all.stream().anyMatch(o -> now.equals(o.getIsin()))) return;
        try {
            tx.executeWithoutResult(s -> {
                instruments.renewIsin(userId, old, now, Instant.now());
                watchItems.renewIsin(userId, i.getSymbol(), old, now);
            });
        } catch (RuntimeException e) {
            // Se vuelve a intentar en la siguiente consulta.
            log.warn("No se pudo poner al día el ISIN de {}: {}", i.getTicker(), e.getMessage());
        }
    }
}

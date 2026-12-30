package com.cartera.service.backup;

import com.cartera.util.AppThreads;
import com.cartera.dto.ItemRequest;
import com.cartera.dto.ItemResponse;
import com.cartera.dto.ListResponse;
import com.cartera.dto.Settings;
import com.cartera.dto.backup.BackupDtos.Backup;
import com.cartera.dto.backup.BackupDtos.BackupList;
import com.cartera.dto.backup.BackupDtos.BackupPortfolio;
import com.cartera.dto.backup.BackupDtos.RestoreResponse;
import com.cartera.dto.backup.BackupDtos.SnapshotInfo;
import com.cartera.dto.portfolio.InstrumentRequest;
import com.cartera.dto.portfolio.InstrumentResponse;
import com.cartera.dto.portfolio.OperationRequest;
import com.cartera.dto.portfolio.OperationResponse;
import com.cartera.exception.ApiException;
import com.cartera.exception.InvalidDataException;
import com.cartera.model.ChartDrawings;
import com.cartera.model.Instrument;
import com.cartera.model.Operation;
import com.cartera.model.Snapshot;
import com.cartera.model.WatchItem;
import com.cartera.repository.ChartDrawingsRepository;
import com.cartera.repository.InstrumentRepository;
import com.cartera.repository.OperationRepository;
import com.cartera.repository.SnapshotRepository;
import com.cartera.repository.WatchItemRepository;
import com.cartera.repository.WatchListRepository;
import com.cartera.service.ChartDrawingsService;
import com.cartera.service.PrefsService;
import com.cartera.service.Quotas;
import com.cartera.service.SettingsService;
import com.cartera.service.portfolio.OperationService;
import com.cartera.service.portfolio.PortfolioMapper;
import com.cartera.service.portfolio.PortfolioService;
import com.cartera.service.watchlist.WatchItemService;
import com.cartera.service.watchlist.WatchListService;
import com.cartera.util.JsonPatches;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Predicate;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Copias de seguridad: exportar e importar todos los datos de un usuario (listas, ajustes, cartera, preferencias y
 * dibujos del gráfico) y las copias que se guardan en la base de datos cada día y antes de cada importación.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class BackupService {

    /** Copias guardadas en la base de datos que se conservan (las más recientes). */
    private static final int KEEP_SNAPSHOTS = 40;
    /** Formato de las copias que se escriben. Al restaurar se aceptan este y el 1 (sin preferencias ni dibujos). */
    static final int FORMAT = 2;
    private static final int MAX_SYMBOL_LENGTH = 32;
    /** El largo de la columna, que es también lo que admite el alta de una lista (ListRequest). */
    private static final int MAX_LIST_NAME = 60;
    private static final Pattern FIELD_ISSUE = Pattern.compile("(\\w+)[\\w.\\[\\]<> ]*: (.*)", Pattern.DOTALL);
    /** Lo que dice la validación cuando enseña un patrón, una lista de códigos o que falla la petición (aquí es un archivo). */
    private static final Pattern CODED = Pattern.compile("^debe coincidir con|«always»|EQUITY|^La petición");
    private static final Map<String, String> FIELD_NAMES = Map.ofEntries(
            Map.entry("symbol", "símbolo"), Map.entry("ticker", "ticker"), Map.entry("isin", "ISIN"), Map.entry("name", "nombre"),
            Map.entry("notes", "notas"), Map.entry("buyPrices", "precios de compra"), Map.entry("sellPrices", "precios de venta"),
            Map.entry("brokerTarget", "objetivo"), Map.entry("brokerName", "bróker"), Map.entry("broker", "bróker"),
            Map.entry("investAmount", "importe a invertir"), Map.entry("sharesOverride", "acciones fijadas"),
            Map.entry("orderPrice", "precio de la orden"), Map.entry("orderUntil", "fecha de la orden"),
            Map.entry("sellOrderPrice", "precio de la orden de venta"), Map.entry("sellOrderUntil", "fecha de la orden de venta"),
            Map.entry("date", "fecha"), Map.entry("type", "tipo"), Map.entry("shares", "acciones"), Map.entry("price", "precio"),
            Map.entry("fees", "comisiones"), Map.entry("fxRate", "cambio"), Map.entry("amountEur", "importe"), Map.entry("currency", "divisa"),
            Map.entry("orderActive", "orden de compra"), Map.entry("sellOrderActive", "orden de venta"), Map.entry("mutedUntil", "silenciado hasta"),
            Map.entry("withholdingEs", "retención en España"), Map.entry("withholdingForeign", "retención en origen"),
            Map.entry("splitRatio", "ratio del split"), Map.entry("transferRef", "referencia del traspaso"), Map.entry("dayOrder", "orden del día"),
            Map.entry("sector", "sector"), Map.entry("kind", "tipo de valor"), Map.entry("baseCurrency", "divisa base"),
            Map.entry("defaultInvest", "importe por defecto"), Map.entry("bands", "tramos"), Map.entry("statusNames", "nombres de los estados"),
            Map.entry("tagNames", "nombres de las etiquetas"), Map.entry("refreshSeconds", "segundos entre cotizaciones"), Map.entry("colors", "colores"),
            Map.entry("theme", "tema"), Map.entry("density", "densidad"), Map.entry("fontSize", "tamaño de letra"),
            Map.entry("hiddenColumns", "columnas"), Map.entry("extraColumns", "columnas"), Map.entry("notifications", "notificaciones"),
            Map.entry("priceAlerts", "avisos de precio"));
    private static final String DEFAULT_LIST = "Vigilar nuevas";
    private static final DateTimeFormatter SAVED_AT = DateTimeFormatter.ofPattern("d/M/yyyy, H:mm:ss")
            .withZone(ZoneId.of("Europe/Madrid"));

    private final SnapshotRepository snapshots;
    private final WatchListRepository lists;
    private final WatchItemRepository items;
    private final WatchListService listService;
    private final WatchItemService itemService;
    private final OperationRepository operations;
    private final InstrumentRepository instruments;
    private final SettingsService settings;
    private final PrefsService prefs;
    private final ChartDrawingsRepository drawings;
    private final ChartDrawingsService drawingsService;
    private final JsonPatches patches;
    private final EntityManager em;

    @Transactional(readOnly = true)
    public Backup export(UUID userId) {
        List<BackupList> out = new ArrayList<>();
        Map<Long, List<WatchItem>> byList = items.findAllByUser(userId).stream()
                .collect(Collectors.groupingBy(i -> i.getList().getId()));
        for (ListResponse l : lists.summaries(userId)) {
            List<ObjectNode> rows = new ArrayList<>();
            for (WatchItem item : byList.getOrDefault(l.id(), List.of())) {
                ObjectNode row = patches.tree(ItemResponse.of(item));
                row.remove(List.of("id", "listId", "createdAt", "updatedAt"));
                rows.add(row);
            }
            out.add(new BackupList(l.id(), l.name(), rows));
        }
        BackupPortfolio portfolio = new BackupPortfolio(
                instruments.findByUserIdOrderByTicker(userId).stream().map(InstrumentResponse::of).toList(),
                operations.findAllOrdered(userId).stream().map(this::row).toList());
        Map<String, JsonNode> drawn = new LinkedHashMap<>();
        for (ChartDrawings d : drawings.findByUserIdOrderBySymbol(userId)) drawn.put(d.getSymbol(), patches.readTree(d.getDrawings()));
        return new Backup(FORMAT, Instant.now().toString(), patches.tree(settings.get(userId)), out, portfolio,
                prefs.get(userId), drawn);
    }

    private ObjectNode row(Operation o) {
        return patches.tree(OperationResponse.of(o).toRequest()).put("id", o.getId());
    }

    /**
     * Reemplaza todas las listas y valores por el contenido de la copia (y la cartera, las preferencias y los dibujos,
     * si la copia los trae: las copias antiguas no los tienen y no deben borrarlos; sus «positions» del formato viejo
     * se ignoran). Antes guarda lo que había como copia.
     * <p>Todo va en una transacción y la copia se valida entera antes de tocar nada: o se restaura todo o no cambia nada.
     * <p>Los valores restaurados tienen ids nuevos: la memoria de avisos de los anteriores deja de valer, así que
     * puede repetirse algún aviso ya enviado, y las órdenes tocadas se borran con sus valores.
     */
    @Transactional
    public RestoreResponse restore(UUID userId, JsonNode raw) {
        Parsed data = parse(raw);
        checkRange(userId, data.portfolio());
        return restore(userId, data);
    }

    /**
     * Fechas e importes fuera de lo razonable en una copia subida. No se miran las operaciones que la cuenta ya tiene:
     * son de antes de que hubiera límites, y su copia tiene que poder restaurarse. Las copias guardadas en la base de
     * datos ({@link #restoreSnapshot}) no pasan por aquí por lo mismo.
     */
    private void checkRange(UUID userId, ParsedPortfolio portfolio) {
        if (portfolio == null) return;
        List<String> issues = new ArrayList<>();
        Set<String> known = null;
        int i = 0;
        for (OperationRequest o : portfolio.operations()) {
            String where = operationName(i++, o.ticker());
            List<String> wrong = o.outOfRange();
            if (wrong.isEmpty()) continue;
            if (known == null) {
                known = operations.findAllOrdered(userId).stream()
                        .map(op -> OperationService.fingerprint(OperationResponse.of(op).toRequest())).collect(Collectors.toSet());
            }
            if (!known.contains(OperationService.fingerprint(o))) wrong.forEach(w -> issues.add("La copia no vale por " + spoken(where, w)));
        }
        if (!issues.isEmpty()) throw new InvalidDataException(issues);
    }

    private RestoreResponse restore(UUID userId, Parsed data) {
        // Nada se cuela entre la copia previa y el reemplazo (altas de operaciones, valores o listas a la vez).
        operations.lockPortfolio(userId);
        lists.lockAllByUser(userId);
        Snapshot saved = save(userId, "antes de importar", this::untouched, false);
        Before before = before(userId, data);
        // La copia previa ha cargado la cuenta entera (valores, operaciones, dibujos…). Si se quedara en el contexto
        // de persistencia, cada flush de después repasaría todas esas entidades buscando cambios: con una cuenta
        // grande, restaurar tardaba minutos. Se vuelca lo pendiente y se vacía; la transacción sigue siendo la misma.
        em.flush();
        em.clear();

        lists.deleteByUser(userId);
        lists.flush();
        if (data.settings() != null) {
            checked("los ajustes", () -> settings.restore(userId, data.settings()));
        }
        if (data.drawings() != null) restoreDrawings(userId, data.drawings());
        int count = 0;
        List<ItemResponse> created = new ArrayList<>();
        Map<Long, Long> listIds = new HashMap<>();
        for (ParsedList l : data.lists()) {
            ListResponse list = listService.create(userId, l.name());
            Long oldId = before.list(l);
            if (oldId != null) listIds.put(oldId, list.id());
            List<ItemRequest> requests = new ArrayList<>(l.items().size());
            for (ObjectNode row : l.items()) {
                row.put("listId", list.id());
                requests.add(patches.convert(row, ItemRequest.class, null));
            }
            // Sin buscar ISIN aquí: serían cientos de peticiones a la red con la transacción y los bloqueos abiertos.
            created.addAll(itemService.insertAll(userId, list.id(), requests));
            count += requests.size();
        }
        fillIsinsAfterCommit(created);
        if (data.lists().isEmpty()) listService.create(userId, DEFAULT_LIST);

        List<CopiedIds.Restored> restored = null;
        if (data.portfolio() != null) {
            restored = new ArrayList<>();
            operations.deleteByUser(userId);
            instruments.deleteByUser(userId);
            Set<String> tickers = new HashSet<>();
            for (InstrumentRequest i : data.portfolio().instruments()) {
                Instrument row = new Instrument(userId, i.ticker());
                PortfolioMapper.apply(row, i);
                instruments.save(row);
                tickers.add(i.ticker());
            }
            int index = 0;
            for (OperationRequest o : data.portfolio().operations()) {
                // Toda operación es de un valor de la cartera (lo exige la base de datos desde V12). Una copia antigua
                // o retocada a mano puede traer operaciones de un valor que no está en su lista: se crea con lo de
                // serie, como hace el alta de una operación.
                if (tickers.add(o.ticker())) instruments.save(new Instrument(userId, o.ticker()));
                Operation row = operations.save(toOperation(userId, o));
                restored.add(new CopiedIds.Restored(before.operation(o, data.portfolio().ids().get(index++)), row.getId(), o.date()));
            }
            Quotas.check(tickers.size(), Quotas.MAX_INSTRUMENTS, "valores de la cartera");
            PortfolioService.assertValid(operations.findAllOrdered(userId), instruments.findByUserIdOrderByTicker(userId));
        }
        // Al final: hay preferencias que nombran listas y operaciones por su número, y ahora tienen otro.
        ObjectNode wanted = data.prefs() != null ? data.prefs() : prefs.get(userId);
        wanted = CopiedIds.translate(wanted, listIds, restored);
        restorePrefs(userId, wanted);
        return new RestoreResponse(data.lists().size(), count,
                data.portfolio() == null ? 0 : data.portfolio().operations().size(),
                saved == null ? null : "la copia del " + SAVED_AT.format(saved.getCreatedAt()));
    }

    /**
     * Los números que tenían las listas y las operaciones de la copia. Los dice ella misma; los de una copia antigua (o
     * si las preferencias que quedan son las de la cuenta, no las suyas) salen de lo que hay ahora en la cuenta: la lista
     * del mismo nombre y la operación igual.
     */
    private record Before(boolean trustCopy, Map<String, Long> lists, Map<String, Deque<Long>> operations) {

        Long list(ParsedList l) {
            return trustCopy && l.id() != null ? l.id() : lists.get(l.name());
        }

        Long operation(OperationRequest o, Long inCopy) {
            if (trustCopy && inCopy != null) return inCopy;
            Deque<Long> same = operations.get(OperationService.fingerprint(o));
            return same == null ? null : same.poll();
        }
    }

    private Before before(UUID userId, Parsed data) {
        Map<String, Long> byName = new HashMap<>();
        for (ListResponse l : lists.summaries(userId)) byName.put(l.name(), l.id());
        Map<String, Deque<Long>> same = new HashMap<>();
        boolean trustCopy = data.prefs() != null;
        // La huella solo se calcula si hace falta: con 20.000 operaciones se nota.
        if (data.portfolio() != null && (!trustCopy || data.portfolio().ids().contains(null))) {
            for (Operation o : operations.findAllOrdered(userId)) {
                same.computeIfAbsent(OperationService.fingerprint(OperationResponse.of(o).toRequest()), k -> new ArrayDeque<>()).add(o.getId());
            }
        }
        return new Before(trustCopy, byName, same);
    }

    /** Guarda una copia completa en la base de datos y borra las más antiguas. Devuelve su id (o null si no hizo falta). */
    @Transactional
    public Long snapshot(UUID userId, String reason, boolean skipIfEmpty) {
        Snapshot s = save(userId, reason, skipIfEmpty ? BackupService::empty : b -> false, false);
        return s == null ? null : s.getId();
    }

    /**
     * La copia de cada día. No se guarda si la cuenta está vacía ni si no ha cambiado nada desde la última copia: una
     * cuenta que no se toca llenaba las 40 copias de repeticiones y acababa expulsando la de «antes de importar», que
     * es la que de verdad permite deshacer algo.
     */
    @Transactional
    public Long dailySnapshot(UUID userId) {
        Snapshot s = save(userId, "diaria", BackupService::empty, true);
        return s == null ? null : s.getId();
    }

    @Transactional(readOnly = true)
    public List<SnapshotInfo> listSnapshots(UUID userId) {
        return snapshots.summaries(userId).stream()
                .map(s -> new SnapshotInfo(s.getId(), s.getCreatedAt(), s.getReason(), s.getItems(), s.getOperations()))
                .toList();
    }

    @Transactional(readOnly = true)
    public JsonNode getSnapshot(UUID userId, Long id) {
        return snapshots.findByIdAndUserId(id, userId).map(s -> patches.readTree(s.getData()))
                .orElseThrow(() -> ApiException.notFound("Copia no encontrada."));
    }

    @Transactional
    public RestoreResponse restoreSnapshot(UUID userId, Long id) {
        return restore(userId, parse(getSnapshot(userId, id)));
    }

    // ------------------------------------------------------------------------------------------------------------

    /** Los ISIN que falten tras restaurar se buscan en segundo plano, una vez guardada la copia. */
    private void fillIsinsAfterCommit(List<ItemResponse> created) {
        List<ItemResponse> missing = created.stream().filter(i -> i.isin() == null).toList();
        if (missing.isEmpty() || !TransactionSynchronizationManager.isSynchronizationActive()) return;
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                AppThreads.start("isin-restaurar", () -> {
                    for (ItemResponse item : missing) {
                        try {
                            itemService.fillIsin(item);
                        } catch (RuntimeException e) {
                            log.debug("Sin ISIN de {} tras restaurar: {}", item.symbol(), e.getMessage());
                        }
                    }
                });
            }
        });
    }

    /** Las preferencias quedan como en la copia: las claves que no trae se borran y las demás se sustituyen. */
    private void restorePrefs(UUID userId, ObjectNode wanted) {
        ObjectNode patch = wanted.deepCopy();
        for (String key : prefs.get(userId).propertyNames()) {
            if (!wanted.has(key)) patch.putNull(key);
        }
        // Valida nombres y tamaño como cualquier cambio de preferencias; si no caben, la restauración entera se deshace.
        prefs.update(userId, patch);
    }

    /**
     * Los dibujos quedan como en la copia: fuera los de los valores que no trae y sustituidos los demás. Los que ya
     * existían suben de versión, así que una pestaña abierta con los dibujos de antes no puede pisar los restaurados.
     */
    private void restoreDrawings(UUID userId, Map<String, String> wanted) {
        if (wanted.isEmpty()) drawings.deleteByUser(userId);
        else drawings.deleteByUserExcept(userId, wanted.keySet());
        Map<String, ChartDrawings> current = new HashMap<>();
        for (ChartDrawings d : drawings.findByUserIdOrderBySymbol(userId)) current.put(d.getSymbol(), d);
        for (Map.Entry<String, String> e : wanted.entrySet()) {
            ChartDrawings row = current.get(e.getKey());
            if (row == null) {
                row = new ChartDrawings();
                row.setUserId(userId);
                row.setSymbol(e.getKey());
            }
            row.setDrawings(drawingsService.withoutNewImpossibleDates(e.getValue(), row.getDrawings()));
            drawings.save(row);
        }
        drawingsService.checkRestoredQuotas(userId);
    }

    /** Sin valores vigilados ni operaciones. */
    private static boolean empty(Backup b) {
        return b.portfolio().operations().isEmpty() && b.lists().stream().allMatch(l -> l.items().isEmpty());
    }

    /** Como recién creada: restaurar encima no se lleva nada (los ajustes, los avisos de precio y los dibujos también cuentan). */
    private boolean untouched(Backup b) {
        return empty(b) && b.portfolio().instruments().isEmpty() && b.prefs().isEmpty() && b.drawings().isEmpty()
                && b.lists().stream().allMatch(l -> l.name().equals(DEFAULT_LIST))
                && b.settings().equals(patches.tree(Settings.DEFAULTS));
    }

    private Snapshot save(UUID userId, String reason, Predicate<Backup> skip, boolean skipIfUnchanged) {
        Backup data = export(userId);
        if (skip.test(data)) return null;
        String text = patches.write(data);
        if (skipIfUnchanged && Boolean.TRUE.equals(snapshots.latestEquals(userId, text))) return null;
        Snapshot s = snapshots.saveAndFlush(new Snapshot(userId, reason, text));
        snapshots.prune(userId, KEEP_SNAPSHOTS);
        snapshots.pruneBySize(userId, Quotas.MAX_SNAPSHOT_BYTES);
        return s;
    }

    /** {@code id}: el que tenía la lista, o null (copias antiguas). */
    private record ParsedList(Long id, String name, List<ObjectNode> items) {
    }

    /** {@code ids}: el número que tenía cada operación, en el mismo orden; null si la copia no lo dice. */
    private record ParsedPortfolio(List<InstrumentRequest> instruments, List<OperationRequest> operations, List<Long> ids) {
    }

    /** {@code prefs} y {@code drawings}: null si la copia no los trae (formato 1), y entonces no se tocan. */
    private record Parsed(JsonNode settings, List<ParsedList> lists, ParsedPortfolio portfolio, ObjectNode prefs,
                          Map<String, String> drawings) {
    }

    /** Valida la copia entera antes de borrar nada: una copia a medias no deja los datos a medias. */
    private Parsed parse(JsonNode raw) {
        if (raw == null || !raw.isObject()) throw ApiException.badRequest("La copia no es válida.");
        int version = raw.path("version").asInt(0);
        if (version < 1 || version > FORMAT) {
            throw ApiException.badRequest(version > FORMAT ? "La copia es de una versión más nueva de Portfolio Tracker."
                    : "El fichero no es una copia de Portfolio Tracker.");
        }
        JsonNode rawLists = raw.get("lists");
        if (rawLists == null || !rawLists.isArray()) throw damaged("faltan las listas");
        List<ParsedList> parsedLists = new ArrayList<>();
        Set<String> names = new HashSet<>();
        int li = 0;
        for (JsonNode l : rawLists) {
            li++;
            String name = l.path("name").asString("").trim();
            if (name.isEmpty()) throw damaged("la lista " + li + " no tiene nombre");
            // Sin comprobarlo aquí fallaba al guardar, con «Ya tienes una lista con ese nombre».
            if (name.codePointCount(0, name.length()) > MAX_LIST_NAME) {
                throw ApiException.badRequest("El nombre de la lista «" + name.substring(0, name.offsetByCodePoints(0, 20))
                        + "…» es demasiado largo: como mucho " + MAX_LIST_NAME + " caracteres.");
            }
            if (!names.add(name)) throw ApiException.badRequest("La copia tiene dos listas con el mismo nombre: «" + name + "».");
            List<ObjectNode> rows = new ArrayList<>();
            int ii = 0;
            for (JsonNode it : array(l, "items", "los valores de la lista «" + name + "»")) {
                ii++;
                String where = it.path("symbol").asString("").trim();
                where = (where.isEmpty() ? "el valor " + ii : where) + " de la lista «" + name + "»";
                if (!it.isObject()) throw damaged("hay un error en " + where);
                ObjectNode row = ((ObjectNode) it).deepCopy();
                row.remove("listId");
                // Se valida ya con una lista cualquiera; al restaurar se pone la nueva.
                ObjectNode probe = row.deepCopy();
                probe.put("listId", 1);
                checked(where, () -> WatchItemService.mutedUntil(patches.convert(probe, ItemRequest.class, null)));
                rows.add(row);
            }
            parsedLists.add(new ParsedList(id(l), name, rows));
        }
        // Una copia que no cabe en los topes de la cuenta se rechaza entera antes de tocar nada.
        Quotas.check(parsedLists.size(), Quotas.MAX_LISTS, "listas");
        Quotas.check(parsedLists.stream().mapToInt(l -> l.items().size()).sum(), Quotas.MAX_WATCH_ITEMS, "valores vigilados");
        JsonNode settingsNode = object(raw, "settings", "los ajustes");
        ParsedPortfolio portfolio = null;
        ObjectNode p = object(raw, "portfolio", "la cartera");
        if (p != null) {
            List<InstrumentRequest> ins = new ArrayList<>();
            int i = 0;
            Set<String> tickers = new HashSet<>();
            for (JsonNode n : array(p, "instruments", "los valores de la cartera")) {
                InstrumentRequest instrument = read(n, InstrumentRequest.class,
                        "el valor " + n.path("ticker").asString(String.valueOf(++i)) + " de la cartera");
                // Sin comprobarlo aquí fallaba al guardar, con «Otra petición ha cambiado estos datos».
                if (!tickers.add(instrument.ticker())) {
                    throw ApiException.badRequest("La copia tiene dos veces el valor «" + instrument.ticker() + "» en la cartera.");
                }
                ins.add(instrument);
            }
            List<OperationRequest> ops = new ArrayList<>();
            List<Long> ids = new ArrayList<>();
            i = 0;
            for (JsonNode n : array(p, "operations", "las operaciones")) {
                ops.add(read(n, OperationRequest.class, operationName(i++, n.path("ticker").asString(""))));
                ids.add(id(n));
            }
            Quotas.check(ins.size(), Quotas.MAX_INSTRUMENTS, "valores de la cartera");
            Quotas.check(ops.size(), Quotas.MAX_OPERATIONS, "operaciones");
            portfolio = new ParsedPortfolio(ins, ops, ids);
        }
        return new Parsed(settingsNode, parsedLists, portfolio, object(raw, "prefs", "las preferencias"), parseDrawings(raw.get("drawings")));
    }

    private static ApiException damaged(String why) {
        return ApiException.badRequest("La copia está dañada: " + why + ".");
    }

    /** {@code index}: desde 0. */
    private static String operationName(int index, String ticker) {
        return "la operación " + (index + 1) + (ticker.isBlank() ? "" : " (" + ticker.trim() + ")");
    }

    /** Convierte y valida una fila; si no vale, dice cuál es en vez de su sitio en el fichero («lists.0.items.3»). */
    private <T> T read(JsonNode node, Class<T> type, String where) {
        return checked(where, () -> patches.convert(node, type, null));
    }

    private static <T> T checked(String where, Supplier<T> reads) {
        try {
            return reads.get();
        } catch (InvalidDataException e) {
            throw ApiException.badRequest("La copia no vale por " + spoken(where, e.getIssues().getFirst()));
        } catch (ApiException e) {
            throw ApiException.badRequest("La copia no vale por " + spoken(where, e.getMessage()));
        }
    }

    /**
     * «buyPrices[0]: debe ser mayor que 0» → «SAN (precios de compra): debe ser mayor que 0». Un campo sin nombre para la
     * gente se calla, y también los valores que solo entiende el programa («manual|excel»).
     */
    private static String spoken(String where, String issue) {
        Matcher m = FIELD_ISSUE.matcher(issue);
        String field = m.matches() ? FIELD_NAMES.get(m.group(1)) : null;
        String why = m.matches() ? m.group(2) : issue;
        if (CODED.matcher(why).find()) why = "tiene un valor que no es válido";
        return where + (field == null ? "" : " (" + field + ")") + ": " + why;
    }

    private static Long id(JsonNode node) {
        JsonNode id = node.path("id");
        return id.isIntegralNumber() && id.canConvertToLong() ? id.asLong() : null;
    }

    /** El bloque {@code field}: null si la copia no lo trae. Con otra forma se rechaza: se quedaba sin restaurar sin decirlo. */
    private static ObjectNode object(JsonNode raw, String field, String what) {
        JsonNode node = raw.get(field);
        if (node == null || node.isNull()) return null;
        if (node instanceof ObjectNode o) return o;
        throw damaged("hay un error en " + what);
    }

    /**
     * La lista {@code field}: si falta, vacía (como siempre); si llega y no es una lista, la copia no vale. Sin esto se
     * leía como vacía y restaurarla borraba lo que había.
     */
    private static JsonNode array(JsonNode parent, String field, String what) {
        JsonNode node = parent.get(field);
        if (node != null && !node.isArray()) throw damaged("hay un error en " + what);
        return parent.path(field);
    }

    /** Dibujos por símbolo, ya comprobados y listos para guardar (ver {@link ChartDrawingsService#restorable}). */
    private Map<String, String> parseDrawings(JsonNode node) {
        if (node == null || node.isNull()) return null;
        if (!node.isObject()) throw damaged("hay un error en los dibujos");
        Map<String, String> out = new LinkedHashMap<>();
        for (Map.Entry<String, JsonNode> e : node.properties()) {
            String symbol = e.getKey().trim().toUpperCase(Locale.ROOT);
            if (symbol.isEmpty() || symbol.length() > MAX_SYMBOL_LENGTH) {
                throw damaged("hay dibujos de un símbolo que no es válido");
            }
            out.put(symbol, drawingsService.restorable(symbol, e.getValue()));
        }
        return out;
    }

    private static Operation toOperation(UUID userId, OperationRequest r) {
        Operation o = new Operation();
        o.setUserId(userId);
        PortfolioMapper.apply(o, r);
        return o;
    }
}

package com.cartera.service.alerts;

import com.cartera.dto.market.Quote;
import com.cartera.dto.ItemResponse;
import com.cartera.dto.Settings;
import com.cartera.dto.WatchlistView;
import com.cartera.dto.WatchlistView.Row;
import com.cartera.dto.alerts.AlertDtos.Alert;
import com.cartera.dto.alerts.AlertDtos.AlertEntry;
import com.cartera.dto.alerts.AlertDtos.AlertKind;
import com.cartera.dto.alerts.AlertDtos.PushPayload;
import com.cartera.dto.alerts.AlertDtos.SendResult;
import com.cartera.dto.alerts.AlertDtos.TouchedOrderResponse;
import com.cartera.event.UserDataChangedEvent;
import com.cartera.model.AlertRecord;
import com.cartera.model.AlertState;
import com.cartera.model.TouchedOrder;
import com.cartera.model.WatchItem;
import com.cartera.repository.AlertRecordRepository;
import com.cartera.repository.AlertStateRepository;
import com.cartera.repository.TouchedOrderRepository;
import com.cartera.repository.WatchItemRepository;
import com.cartera.service.backup.BackupService;
import com.cartera.service.watchlist.WatchlistViewService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.event.EventListener;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Limit;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

import java.time.DayOfWeek;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Vigilancia de precios: en cada comprobación calcula el estado de todos los valores de las listas del usuario,
 * decide qué avisar, lo guarda en el historial y lo envía a sus dispositivos. También apunta las órdenes que ha
 * tocado el precio, manda el resumen diario y hace la copia diaria.
 *
 * <p>Una comprobación sin novedades no toca la base de datos: las listas y los ajustes salen de {@link AlertWorkset}, y
 * el estado de avisos y las órdenes ya apuntadas se guardan en memoria. Solo se escribe cuando algo cambia (un aviso,
 * una orden tocada, un valor que cambia de tramo, el resumen o la copia del día).
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class AlertService {

    static final ZoneId MADRID = ZoneId.of("Europe/Madrid");
    private static final int HISTORY_KEEP = 500;
    private static final int HISTORY_LIMIT = 200;
    /** Cada cuánto se repasan los precios de quien no puede recibir avisos ahora (avisos apagados o bolsas cerradas). */
    static final Duration SLOW_INTERVAL = Duration.ofMinutes(5);
    /** Intentos del resumen diario si todos los dispositivos fallan (p. ej. 403 tras cambiar las claves VAPID). */
    static final int MAX_SUMMARY_ATTEMPTS = 3;
    static final Duration SUMMARY_RETRY = Duration.ofMinutes(15);
    static final Duration BACKUP_RETRY = Duration.ofMinutes(30);
    /** Intentos de un aviso que no llega a ningún dispositivo, contando el primero, y la espera entre ellos. */
    static final int MAX_PUSH_ATTEMPTS = 3;
    static final Duration PUSH_RETRY = Duration.ofMinutes(1);
    /** Avisos pendientes de reintento que se guardan por usuario, como mucho. */
    private static final int MAX_PENDING_PUSHES = 50;

    private final AlertRecordRepository history;
    private final AlertStateRepository states;
    private final TouchedOrderRepository touched;
    private final WatchItemRepository items;
    private final WatchlistViewService watchlist;
    private final BackupService backup;
    private final WebPushService push;
    private final JsonMapper json;
    private final TransactionTemplate tx;
    private final AlertWorkset workset;
    private final com.cartera.service.market.MarketService market;
    private final AlertLease lease;

    /** Usuarios con una comprobación en marcha: no se solapan dos del mismo. */
    private final Set<UUID> running = ConcurrentHashMap.newKeySet();
    /** Estado de avisos de cada usuario: se lee una vez y se escribe solo cuando cambia. */
    private final Map<UUID, AlertState> stateCache = new ConcurrentHashMap<>();
    /** Órdenes ya apuntadas de cada usuario ({@link #touchedKey}): se leen una vez. */
    private final Map<UUID, Set<String>> touchedCache = new ConcurrentHashMap<>();
    /**
     * Lo que ve la app (órdenes pendientes e historial), que se consulta cada pocos segundos: se sirve de memoria y
     * solo se vuelve a leer si algo cambia. Así la base de datos puede dormirse mientras la app está abierta.
     */
    private final Map<UUID, List<TouchedOrderResponse>> pendingCache = new ConcurrentHashMap<>();
    private final Map<UUID, List<AlertEntry>> historyCache = new ConcurrentHashMap<>();
    /** Hasta cuándo no se piden precios de un usuario que ahora no puede recibir avisos. */
    private final Map<UUID, Instant> slowUntil = new ConcurrentHashMap<>();
    /** Intentos del resumen del día que no llegaron a ningún dispositivo. */
    private final Map<UUID, SummaryTries> summaryTries = new ConcurrentHashMap<>();
    /** Cuándo se puede volver a intentar la copia diaria de un usuario cuya copia ha fallado. */
    private final Map<UUID, Instant> backupRetryAt = new ConcurrentHashMap<>();
    /** Usuarios cuyo estado de avisos no se pudo guardar: se conserva el de memoria y se reintenta el guardado. */
    private final Set<UUID> unsaved = ConcurrentHashMap.newKeySet();
    /** En horas de silencio o fin de semana: hasta cuándo no se vuelven a mirar las órdenes de un usuario. */
    private final Map<UUID, Instant> silentUntil = new ConcurrentHashMap<>();
    /** Avisos ya decididos que no llegaron a ningún dispositivo: se reintentan unas pocas veces. */
    private final Map<UUID, List<PendingPush>> pendingPush = new ConcurrentHashMap<>();
    /** Usuarios cuya comprobación en curso ha visto que el vigilante lo lleva ya otra instancia. */
    private final Set<UUID> relieved = ConcurrentHashMap.newKeySet();

    private record SummaryTries(LocalDate day, int attempts, Instant next) {
    }

    /** {@code attempts}: envíos ya hechos. {@code next}: cuándo toca el siguiente. */
    private record PendingPush(PushPayload payload, int attempts, Instant next) {
    }

    /** El usuario ha cambiado algo (ha podido descartar órdenes o borrar la cuenta): se vuelve a leer. */
    @EventListener
    public void onUserDataChanged(UserDataChangedEvent event) {
        forget(event.userId());
    }

    private void forget(UUID userId) {
        // Si el último estado no llegó a la base de datos, el de memoria es el bueno: releerlo repetiría avisos.
        if (!unsaved.contains(userId)) stateCache.remove(userId);
        slowUntil.remove(userId); // ha cambiado algo: la siguiente vuelta mira los precios sin esperar
        silentUntil.remove(userId);
        touchedCache.remove(userId);
        pendingCache.remove(userId);
        historyCache.remove(userId);
    }

    /**
     * Una comprobación completa. {@code force}: ignora fines de semana, horas de silencio y el interruptor de
     * avisos (botón «Comprobar ahora»). {@code maxAgeMs}: antigüedad máxima de los precios (null: la normal).
     */
    public List<Alert> tick(UUID userId, Instant now, boolean force, Long maxAgeMs) {
        if (!running.add(userId)) return List.of();
        try {
            AlertWorkset.UserData data = workset.get(userId);
            if (data == null) {
                unsaved.remove(userId);
                summaryTries.remove(userId);
                backupRetryAt.remove(userId);
                pendingPush.remove(userId);
                forget(userId);
                return List.of();
            }
            ZonedDateTime local = now.atZone(MADRID);
            LocalDate today = local.toLocalDate();
            AlertState state = stateCache.computeIfAbsent(userId,
                    id -> states.findById(id).orElseGet(() -> new AlertState(id)));
            String memoryBefore = state.getMemory();
            LocalDate summaryBefore = state.getLastSummaryOn();
            LocalDate backupBefore = state.getLastBackupOn();
            try {
                return check(userId, data, now, local, today, state, force, maxAgeMs);
            } finally {
                // Si el vigilante lo lleva ya otra instancia (un despliegue), lo que esta tiene en memoria deja de ser
                // lo último: no se guarda, para no pisar el estado de la otra, y se olvida para releerlo si vuelve a
                // tocarle.
                boolean handedOver = relieved.remove(userId);
                if (handedOver && !unsaved.contains(userId)) stateCache.remove(userId);
                boolean changed = !handedOver && (state.getLastCheckedAt() == null
                        || !Objects.equals(state.getMemory(), memoryBefore)
                        || !Objects.equals(state.getLastSummaryOn(), summaryBefore)
                        || !Objects.equals(state.getLastBackupOn(), backupBefore)
                        || unsaved.contains(userId));
                if (changed) {
                    state.setLastCheckedAt(now);
                    try {
                        stateCache.put(userId, states.save(state));
                        unsaved.remove(userId);
                    } catch (RuntimeException e) {
                        // Se sigue con el estado de memoria (no se repiten avisos mientras corra) y se reintenta el
                        // guardado en la siguiente vuelta; sin esto, tras un reinicio se volverían a mandar.
                        stateCache.put(userId, state);
                        unsaved.add(userId);
                        log.warn("No se pudo guardar el estado de avisos de un usuario; se reintentará: {}", e.toString());
                    }
                }
            }
        } finally {
            running.remove(userId);
        }
    }

    private List<Alert> check(UUID userId, AlertWorkset.UserData data, Instant now, ZonedDateTime local,
                              LocalDate today, AlertState state, boolean force, Long maxAgeMs) {
        dailySnapshot(userId, today, state, now);
        Settings s = data.settings();
        Settings.Notifications n = s.notifications();
        String hhmm = AlertRules.hhmm(local.toLocalTime());
        if (!force) {
            DayOfWeek day = local.getDayOfWeek();
            boolean silenced = (n.skipWeekends() && (day == DayOfWeek.SATURDAY || day == DayOfWeek.SUNDAY))
                    || (n.quietHours() && AlertRules.inTimeRange(hhmm, n.quietFrom(), n.quietTo()));
            if (silenced) {
                recordTouchedInSilence(userId, data, now, maxAgeMs);
                return List.of();
            }
            retryPending(userId, now);
            // Sin avisos que dar o con las bolsas cerradas, pedir precios cada vuelta no sirve de nada.
            Instant until = slowUntil.get(userId);
            if (until != null && now.isBefore(until)) return List.of();
        }

        List<Row> rows = rows(data, maxAgeMs, false);
        List<Settings.PriceAlert> priceAlerts = s.priceAlerts() == null ? List.of() : s.priceAlerts();
        Map<String, Quote> priceQuotes = priceAlerts.isEmpty() ? Map.of()
                : watchlist.quotes(priceAlerts.stream().map(Settings.PriceAlert::symbol).distinct().toList(), maxAgeMs);
        boolean priceOpen = priceQuotes.values().stream()
                .anyMatch(q -> q != null && !"CLOSED".equalsIgnoreCase(q.marketState()));
        if (!force && (!n.enabled() || (allClosed(rows) && !priceOpen))) slowUntil.put(userId, now.plus(SLOW_INTERVAL));
        else slowUntil.remove(userId);
        // Las órdenes tocadas se apuntan siempre, también con los avisos apagados (y en horas de silencio, ver
        // recordTouchedInSilence): quedan para revisarlas en la app.
        recordTouched(userId, rows, now);
        if (!force && !n.enabled()) return List.of();

        List<Row> watched = rows.stream().filter(r -> !AlertRules.isMuted(r.item().mutedUntil(), today)).toList();
        AlertRules.Memory before = memory(state);
        // Si han cambiado los tramos, el primer repaso solo recoloca los estados: mover un umbral no es que el precio
        // se haya acercado, así que no se avisa de «muy cerca», ni de compra ni de venta (sí de «en zona»).
        String bands = AlertRules.num(s.bands().veryNear()) + "/" + AlertRules.num(s.bands().near()) + "/"
                + AlertRules.num(s.bands().far());
        boolean rebase = !bands.equals(before.bands());
        AlertRules.Evaluation result = AlertRules.evaluate(watched,
                before, new AlertRules.Prefs(n.reached(), n.near(), n.orders(),
                n.sellReachedOn(), n.sellNearOn(), n.sellOrdersOn()), now);
        List<Alert> alerts = new ArrayList<>(result.alerts().stream().filter(a -> !(rebase && (a.kind() == AlertKind.near || a.kind() == AlertKind.sellNear))).toList());
        AlertRules.Evaluation priced = AlertRules.evaluatePrice(priceAlerts, priceQuotes, measure(priceAlerts, priceQuotes, now),
                result.memory(), now);
        alerts.addAll(priced.alerts());
        AlertRules.Memory memory = priced.memory().withBands(bands);
        // Resumen del día: una vez, a partir de la hora elegida.
        boolean summaryNow = n.dailySummary() && hhmm.compareTo(n.dailySummaryAt()) >= 0
                && !today.equals(state.getLastSummaryOn()) && summaryDue(userId, today, now);
        // Hay algo que avisar o que guardar: antes se confirma que el vigilante sigue siendo de esta instancia (durante
        // un despliegue conviven dos). Una vuelta sin novedades no pregunta nada y no toca la base de datos.
        boolean news = !memory.equals(before) || !alerts.isEmpty() || summaryNow;
        if (!force && news && !lease.confirm()) {
            relieved.add(userId);
            return List.of();
        }
        if (!memory.equals(before)) state.setMemory(json.writeValueAsString(memory));

        if (!alerts.isEmpty()) {
            try {
                saveHistory(userId, alerts, now);
            } catch (RuntimeException e) {
                // El historial es un extra: si no se guarda, el aviso se manda igual (si no, se perdería para siempre).
                log.warn("No se pudo guardar el historial de avisos: {}", e.toString());
            }
            for (Alert a : alerts) {
                String tag = a.kind() == AlertKind.price ? "precio-" + a.symbol() : a.kind() + "-" + a.itemId();
                PushPayload payload = new PushPayload(a.title(), a.body(), tag, urlOf(a, rows));
                // El aviso ya está decidido y apuntado (no se vuelve a calcular). Si no llega a ningún dispositivo
                // se reintenta el envío unas pocas veces; antes se daba por enviado y se perdía.
                if (!deliver(userId, payload)) queue(userId, new PendingPush(payload, 1, now.plus(PUSH_RETRY)));
            }
            log.info("{} aviso(s): {}", alerts.size(), alerts.stream().map(Alert::title).collect(Collectors.joining(" | ")));
        }

        if (summaryNow) {
            AlertRules.Summary summary = AlertRules.dailySummary(rows, today, s.statusNames());
            SendResult res = summary == null ? null
                    : push.sendAll(userId, new PushPayload(summary.title(), summary.body(), "resumen", "/"));
            // Se da por enviado si llegó a algún dispositivo (o no había a quién). Si fallan todos se reintenta unas
            // pocas veces y se deja: con las claves VAPID cambiadas todos dan 403 y reintentar cada 10 s no tiene fin.
            if (res == null || res.sent() > 0 || res.failed() == 0) {
                state.setLastSummaryOn(today);
                summaryTries.remove(userId);
            } else {
                SummaryTries prev = summaryTries.get(userId);
                int attempts = prev != null && prev.day().equals(today) ? prev.attempts() + 1 : 1;
                if (attempts >= MAX_SUMMARY_ATTEMPTS) {
                    log.warn("El resumen diario no llegó a ningún dispositivo tras {} intentos; se deja por hoy.", attempts);
                    state.setLastSummaryOn(today);
                    summaryTries.remove(userId);
                } else {
                    summaryTries.put(userId, new SummaryTries(today, attempts, now.plus(SUMMARY_RETRY)));
                }
            }
        }
        return alerts;
    }

    /**
     * Dirección que abre el aviso al pulsarlo: la lista del valor ({@code /lista/:id}, ruta de la web). Un aviso de
     * precio no cuelga de ninguna lista: si el valor está en alguna se abre esa y, si no, la última pantalla ({@code /}).
     */
    static String urlOf(Alert alert, List<Row> rows) {
        for (Row row : rows) {
            ItemResponse item = row.item();
            boolean same = alert.kind() == AlertKind.price ? item.symbol().equals(alert.symbol())
                    : item.id() != null && item.id() == alert.itemId();
            if (same && item.listId() != null && item.listId() > 0) return "/lista/" + item.listId();
        }
        return "/";
    }

    /** ¿Ha llegado a algún dispositivo, o no había a quién mandarlo? Un fallo al enviar cuenta como no entregado. */
    private boolean deliver(UUID userId, PushPayload payload) {
        try {
            SendResult res = push.sendAll(userId, payload);
            return res == null || res.sent() > 0 || res.failed() == 0;
        } catch (RuntimeException e) {
            log.warn("No se pudo enviar un aviso; se reintentará: {}", e.toString());
            return false;
        }
    }

    private void queue(UUID userId, PendingPush pending) {
        List<PendingPush> queue = pendingPush.computeIfAbsent(userId, id -> new ArrayList<>());
        if (queue.size() >= MAX_PENDING_PUSHES) queue.removeFirst();
        queue.add(pending);
    }

    /**
     * Reintenta los avisos que no llegaron a ningún dispositivo. Pocas veces y espaciadas: con una suscripción caducada
     * o las claves VAPID cambiadas todos los envíos fallan siempre, y reintentar cada 10 s no tendría fin.
     */
    private void retryPending(UUID userId, Instant now) {
        List<PendingPush> queue = pendingPush.get(userId);
        if (queue == null) return;
        if (queue.stream().noneMatch(p -> !now.isBefore(p.next()))) return;
        if (!lease.confirm()) {
            pendingPush.remove(userId); // el vigilante lo lleva otra instancia: estos avisos ya no son de esta
            return;
        }
        List<PendingPush> left = new ArrayList<>();
        for (PendingPush p : queue) {
            if (now.isBefore(p.next())) {
                left.add(p);
            } else if (!deliver(userId, p.payload())) {
                if (p.attempts() + 1 >= MAX_PUSH_ATTEMPTS) {
                    log.warn("Un aviso no llegó a ningún dispositivo tras {} intentos; se deja.", MAX_PUSH_ATTEMPTS);
                } else {
                    left.add(new PendingPush(p.payload(), p.attempts() + 1, now.plus(PUSH_RETRY)));
                }
            }
        }
        if (left.isEmpty()) pendingPush.remove(userId);
        else pendingPush.put(userId, left);
    }

    /**
     * En horas de silencio y en fin de semana no se avisa, pero las órdenes tocadas se apuntan igual: quedan para
     * revisarlas en la app. Antes no se miraba nada, y una orden tocada a las 09:10 con silencio hasta las 09:30 no
     * dejaba rastro si el precio se había dado la vuelta para entonces.
     *
     * <p>Solo se piden los precios de los valores con una orden activa, y con sus bolsas cerradas (la noche, el fin de
     * semana) o sin órdenes se vuelve a mirar cada {@link #SLOW_INTERVAL}, no cada vuelta: el silencio no pedía
     * precios a propósito, y así sigue sin pedirlos casi nunca.
     */
    private void recordTouchedInSilence(UUID userId, AlertWorkset.UserData data, Instant now, Long maxAgeMs) {
        pendingPush.remove(userId); // un aviso que no llegó antes del silencio ya no se manda
        Instant next = silentUntil.get(userId);
        if (next != null && now.isBefore(next)) return;
        List<Row> orders = rows(data, maxAgeMs, true);
        recordTouched(userId, orders, now);
        if (allClosed(orders)) silentUntil.put(userId, now.plus(SLOW_INTERVAL));
        else silentUntil.remove(userId);
    }

    /** ¿Tiene una orden activa con precio (de compra o de venta)? Son las únicas que pueden quedar tocadas. */
    private static boolean hasOrder(ItemResponse item) {
        return hasBuyOrder(item) || hasSellOrder(item);
    }

    private static boolean hasBuyOrder(ItemResponse item) {
        return item.orderActive() && item.orderPrice() != null && item.orderPrice() != 0;
    }

    private static boolean hasSellOrder(ItemResponse item) {
        return item.sellOrderActive() && item.sellOrderPrice() != null && item.sellOrderPrice() != 0;
    }

    /** ¿Toca intentar el resumen? Tras un intento fallido se espera un rato antes del siguiente. */
    private boolean summaryDue(UUID userId, LocalDate today, Instant now) {
        SummaryTries tries = summaryTries.get(userId);
        return tries == null || !tries.day().equals(today) || !now.isBefore(tries.next());
    }

    /** Todos los valores con precio tienen su bolsa cerrada (o no hay valores): los precios no van a cambiar. */
    static boolean allClosed(List<Row> rows) {
        return rows.stream().allMatch(r -> r.quote() == null
                || "CLOSED".equalsIgnoreCase(r.quote().marketState()));
    }

    /**
     * Todas las filas de todas las listas, con los datos en memoria y los precios de la caché de mercado. Un valor
     * puede estar en varias listas con niveles distintos.
     */
    /**
     * Lo que comparan los avisos de línea de tendencia e indicador: el precio y la línea en este momento, o el indicador
     * (con la sesión de hoy al precio en directo) y su nivel. Un valor sin velas o con un fallo no avisa esta vez.
     */
    Map<String, double[]> measure(List<Settings.PriceAlert> alerts, Map<String, Quote> quotes, Instant now) {
        Map<String, double[]> out = new java.util.HashMap<>();
        Map<String, double[]> closes = new java.util.HashMap<>();
        for (Settings.PriceAlert pa : alerts) {
            Quote q = quotes.get(pa.symbol());
            if (q == null || q.price() == null || q.stale()) continue;
            double price = q.price();
            try {
                if ("line".equals(pa.kindOrPrice()) && pa.line() != null) {
                    Double at = AlertRules.lineAt(pa.line(), now);
                    if (at != null) out.put(pa.id(), new double[] {price, at});
                } else if ("indicator".equals(pa.kindOrPrice()) && pa.ind() != null) {
                    double[] c = closes.computeIfAbsent(pa.symbol(), sym -> dailyCloses(sym, price, "REGULAR".equalsIgnoreCase(q.marketState()), now));
                    Double v = IndicatorMath.last(pa.ind().kind(), pa.ind().params(), pa.ind().line(), c);
                    if (v == null) continue;
                    if ("line".equals(pa.ind().target())) {
                        var o = pa.ind().other();
                        Double w = o == null ? null : IndicatorMath.last(o.kind(), o.params(), o.line(), c);
                        if (w != null) out.put(pa.id(), new double[] {v, w});
                    } else {
                        out.put(pa.id(), "price".equals(pa.ind().target()) ? new double[] {price, v} : new double[] {v, pa.price()});
                    }
                }
            } catch (RuntimeException e) {
                log.debug("Aviso {} sin medir: {}", pa.id(), e.toString());
            }
        }
        return out;
    }

    /**
     * Cierres diarios con la última sesión al precio en directo: con la bolsa abierta y sin la vela de hoy, se añade;
     * si no, el precio de ahora es el de la última vela.
     */
    private double[] dailyCloses(String symbol, double live, boolean open, Instant now) {
        var res = market.getCandles(symbol, null);
        List<com.cartera.dto.market.Candle> cs = res == null || res.candles() == null ? List.of() : res.candles();
        if (cs.isEmpty()) return new double[0];
        String today = now.atZone(MADRID).toLocalDate().toString();
        boolean hasToday = !open || cs.get(cs.size() - 1).t().startsWith(today);
        double[] out = new double[cs.size() + (hasToday ? 0 : 1)];
        for (int i = 0; i < cs.size(); i++) out[i] = cs.get(i).c();
        out[out.length - 1] = live;
        return out;
    }

    /** {@code onlyOrders}: solo los valores con una orden activa (lo único que se mira en horas de silencio). */
    private List<Row> rows(AlertWorkset.UserData data, Long maxAgeMs, boolean onlyOrders) {
        List<Row> rows = new ArrayList<>();
        for (AlertWorkset.ListData l : data.lists()) {
            List<ItemResponse> listed = onlyOrders ? l.items().stream().filter(AlertService::hasOrder).toList() : l.items();
            if (listed.isEmpty()) continue;
            WatchlistView view = watchlist.build(l.list(), listed, data.settings(), false, maxAgeMs);
            rows.addAll(view.rows());
        }
        return rows;
    }

    /**
     * Apunta las órdenes activas cuyo precio ya ha tocado la cotización (una vez por orden, lado y precio): la de
     * compra cuando baja hasta ella, la de venta cuando sube.
     */
    public void recordTouched(UUID userId, List<Row> rows, Instant now) {
        for (Row row : rows) {
            ItemResponse item = row.item();
            Double price = row.quote() == null || row.quote().stale() ? null : row.quote().price();
            if (price == null) continue;
            if (hasBuyOrder(item) && price <= item.orderPrice()) recordTouched(userId, row, "buy", item.orderPrice(), price, now);
            if (hasSellOrder(item) && price >= item.sellOrderPrice()) {
                recordTouched(userId, row, "sell", item.sellOrderPrice(), price, now);
            }
        }
    }

    private void recordTouched(UUID userId, Row row, String side, double orderPrice, double price, Instant now) {
        ItemResponse item = row.item();
        Set<String> known = touchedCache.get(userId);
        if (known == null) {
            known = touched.findByUserIdOrderByTouchedAtAscIdAsc(userId).stream()
                    .map(t -> touchedKey(t.getItemId(), t.getSide(), t.getOrderPrice()))
                    .collect(Collectors.toCollection(ConcurrentHashMap::newKeySet));
            touchedCache.put(userId, known);
        }
        // Un valor puede estar en varias listas: el add evita apuntarlo dos veces en la misma vuelta.
        if (!known.add(touchedKey(item.id(), side, orderPrice))) return;
        TouchedOrder t = new TouchedOrder();
        t.setUserId(userId);
        t.setItemId(item.id());
        t.setSide(side);
        t.setOrderPrice(orderPrice);
        t.setPrice(price);
        if (row.quote().currency() != null) t.setCurrency(row.quote().currency());
        // Acciones previstas solo en la compra; la venta las propone la cartera con lo que tienes.
        Integer shares = side.equals("sell") ? null
                : item.sharesOverride() != null ? item.sharesOverride() : row.metrics().shares();
        t.setShares(shares == null ? null : shares.doubleValue());
        t.setTouchedAt(now);
        try {
            touched.saveAndFlush(t);
            pendingCache.remove(userId);
        } catch (DataIntegrityViolationException e) {
            // Otra comprobación la apuntó a la vez.
        }
    }

    private static String touchedKey(Long itemId, String side, double orderPrice) {
        return itemId + "@" + side + "@" + Double.doubleToLongBits(orderPrice);
    }

    /** Órdenes tocadas pendientes de revisar. Se olvidan solas si la orden se quita o cambia de precio. */
    public List<TouchedOrderResponse> touchedOrders(UUID userId) {
        List<TouchedOrderResponse> cached = pendingCache.get(userId);
        if (cached != null) return cached;
        List<TouchedOrderResponse> pending = tx.execute(status -> loadTouchedOrders(userId));
        pendingCache.put(userId, pending);
        return pending;
    }

    private List<TouchedOrderResponse> loadTouchedOrders(UUID userId) {
        // Si se olvida alguna, la lista en memoria ya no vale.
        if (touched.forgetStale(userId) > 0) touchedCache.remove(userId);
        List<TouchedOrder> pending = touched.findByUserIdOrderByTouchedAtAscIdAsc(userId).stream()
                .filter(t -> !t.isDismissed()).toList();
        Map<Long, WatchItem> byId = items.findAllById(pending.stream().map(TouchedOrder::getItemId).toList()).stream()
                .collect(Collectors.toMap(WatchItem::getId, Function.identity()));
        return pending.stream().filter(t -> byId.containsKey(t.getItemId())).map(t -> {
            WatchItem i = byId.get(t.getItemId());
            return new TouchedOrderResponse(t.getItemId(), i.getList().getId(), i.getSymbol(), i.getTicker(),
                    i.getIsin(), i.getName(), t.getCurrency(), t.getOrderPrice(), t.getPrice(), t.getShares(),
                    i.getBrokerName(), AlertRules.iso(t.getTouchedAt()), t.getSide());
        }).toList();
    }

    /** Comprueba ahora las órdenes de todas las listas y devuelve las pendientes. */
    public List<TouchedOrderResponse> checkTouched(UUID userId) {
        AlertWorkset.UserData data = workset.get(userId);
        if (data != null) recordTouched(userId, rows(data, null, false), Instant.now());
        return touchedOrders(userId);
    }

    /**
     * Descarta una orden tocada (ya apuntada en la cartera o no se ejecutó). Se recuerda como descartada mientras la
     * orden siga activa a ese precio, para que no vuelva a salir en la siguiente vuelta.
     */
    @Transactional
    public void dismissTouched(UUID userId, Long itemId, String side) {
        touched.dismiss(userId, itemId, side);
        pendingCache.remove(userId);
    }

    public List<AlertEntry> history(UUID userId) {
        return historyCache.computeIfAbsent(userId, id ->
                history.findByUserIdOrderByIdDesc(id, Limit.of(HISTORY_LIMIT)).stream()
                        .map(r -> new AlertEntry(AlertRules.iso(r.getAt()), r.getKind(), r.getItemId(), r.getSymbol(),
                                r.getTitle(), r.getBody(), "servidor"))
                        .toList());
    }

    private void saveHistory(UUID userId, List<Alert> alerts, Instant now) {
        tx.executeWithoutResult(status -> {
            for (Alert a : alerts) {
                AlertRecord r = new AlertRecord();
                r.setUserId(userId);
                r.setAt(now);
                r.setKind(a.kind().name());
                r.setItemId(a.itemId());
                r.setSymbol(a.symbol());
                r.setTitle(a.title());
                r.setBody(a.body());
                history.save(r);
            }
            history.flush();
            history.trim(userId, HISTORY_KEEP);
        });
        historyCache.remove(userId);
    }

    /** Una copia completa al día dentro de la base de datos (se guardan las últimas). */
    private void dailySnapshot(UUID userId, LocalDate today, AlertState state, Instant now) {
        if (today.equals(state.getLastBackupOn())) return;
        Instant retryAt = backupRetryAt.get(userId);
        if (retryAt != null && now.isBefore(retryAt)) return;
        // Primero la copia y luego la marca. Si la copia falla no se pierde nada más: los avisos siguen y la copia se
        // reintenta pasado un rato (no en cada vuelta).
        try {
            backup.dailySnapshot(userId);
            state.setLastBackupOn(today);
            backupRetryAt.remove(userId);
        } catch (RuntimeException e) {
            backupRetryAt.put(userId, now.plus(BACKUP_RETRY));
            log.warn("No se pudo hacer la copia diaria de un usuario; se reintentará: {}", e.toString());
        }
    }

    private AlertRules.Memory memory(AlertState state) {
        try {
            return json.readValue(state.getMemory(), AlertRules.Memory.class);
        } catch (RuntimeException e) {
            log.warn("Memoria de avisos ilegible; se empieza de cero: {}", e.toString());
            return new AlertRules.Memory(null, null, null);
        }
    }
}

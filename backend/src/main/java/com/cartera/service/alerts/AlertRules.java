package com.cartera.service.alerts;

import com.cartera.dto.ItemRequest;
import com.cartera.dto.ItemResponse;
import com.cartera.dto.WatchlistView.LevelStatus;
import com.cartera.dto.WatchlistView.LevelView;
import com.cartera.dto.WatchlistView.Row;
import com.cartera.dto.alerts.AlertDtos.Alert;
import com.cartera.dto.alerts.AlertDtos.AlertKind;
import com.cartera.service.watchlist.Metrics;
import com.fasterxml.jackson.annotation.JsonInclude;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Reglas de los avisos: qué avisar en cada comprobación y el texto del resumen diario. Sin estado. */
public final class AlertRules {

    /** No se repite el mismo aviso antes de este tiempo aunque el precio oscile en el límite. */
    static final Duration COOLDOWN = Duration.ofHours(12);

    private static final Locale ES = Locale.forLanguageTag("es-ES");
    private static final DateTimeFormatter ISO =
            DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC);

    private AlertRules() {
    }

    /**
     * Lo que se recuerda entre comprobaciones: el último estado visto de cada nivel, cuándo se avisó de cada cosa
     * y con qué tramos se calcularon los estados.
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Memory(Map<String, String> levels, Map<String, String> notified, String bands) {
        public Memory {
            levels = levels == null ? new LinkedHashMap<>() : new LinkedHashMap<>(levels);
            notified = notified == null ? new LinkedHashMap<>() : new LinkedHashMap<>(notified);
        }

        Memory withBands(String bands) {
            return new Memory(levels, notified, bands);
        }
    }

    /** Qué avisar, por separado en la compra y en la venta. */
    public record Prefs(boolean reached, boolean near, boolean orders,
                        boolean sellReached, boolean sellNear, boolean sellOrders) {
    }

    public record Evaluation(List<Alert> alerts, Memory memory) {
    }

    public record Summary(String title, String body) {
    }

    /** ¿Están silenciados los avisos de este valor hoy? ({@code mutedUntil} incluido) */
    public static boolean isMuted(String mutedUntil, LocalDate today) {
        if (mutedUntil == null) return false;
        return mutedUntil.equals(ItemRequest.MUTED_FOREVER) || mutedUntil.compareTo(today.toString()) >= 0;
    }

    /** ¿Está la hora dentro del tramo [from, to)? Admite tramos que cruzan la medianoche. */
    public static boolean inTimeRange(String hhmm, String from, String to) {
        if (from.equals(to)) return false;
        return from.compareTo(to) < 0
                ? hhmm.compareTo(from) >= 0 && hhmm.compareTo(to) < 0
                : hhmm.compareTo(from) >= 0 || hhmm.compareTo(to) < 0;
    }

    public static String hhmm(LocalTime t) {
        return "%02d:%02d".formatted(t.getHour(), t.getMinute());
    }

    public static String iso(Instant at) {
        return ISO.format(at);
    }

    /**
     * Compara el estado actual con el recordado y devuelve los avisos nuevos.
     * Solo avisa cuando algo se acerca a la compra o a la venta (lejos → cerca → en zona), una vez.
     */
    public static Evaluation evaluate(List<Row> rows, Memory memory, Prefs prefs, Instant now) {
        Map<String, String> levels = levelsByPrice(memory.levels());
        Map<String, String> notified = notifiedByPrice(memory.notified());
        List<Alert> alerts = new ArrayList<>();
        Map<Long, String> symbols = new HashMap<>();
        rows.forEach(r -> symbols.putIfAbsent(r.item().id(), r.item().symbol()));
        String nowIso = iso(now);
        LocalDate today = now.atZone(AlertService.MADRID).toLocalDate();
        Function<String, Boolean> recently = key -> {
            String at = notified.get(key);
            return at != null && Duration.between(Instant.parse(at), now).compareTo(COOLDOWN) < 0;
        };
        java.util.function.Consumer<Pending> push = p -> {
            // Quitado de la lista y recuperado («Deshacer»), o pasado a otra: es otra fila con lo mismo ya avisado.
            String told = toldKey(p, symbols.getOrDefault(p.itemId(), ""));
            String at = memory.notified().get(told);
            if (at != null && Duration.between(Instant.parse(at), now).compareTo(COOLDOWN) < 0) {
                notified.put(p.key(), at);
                return;
            }
            notified.put(told, nowIso);
            notified.put(p.key(), nowIso);
            alerts.add(new Alert(p.kind(), p.itemId(), symbols.getOrDefault(p.itemId(), ""), p.title(), p.body()));
        };

        for (Row row : rows) {
            ItemResponse item = row.item();
            Double price = row.quote() == null ? null : row.quote().price();
            String name = displayName(row);
            if (price == null || row.quote().stale()) {
                // Sin dato fresco no se avisa de nada que dependa del precio; una orden caduca igual.
                expiring(row, name, prefs, notified.keySet(), push);
                continue;
            }
            String cur = row.quote().currency();

            // Niveles de compra
            List<LevelView> lv = row.metrics().levels();
            for (int i = 0; i < lv.size(); i++) {
                LevelView level = lv.get(i);
                if (level.status() == LevelStatus.unknown) continue;
                String key = levelKey(item.id(), level.price());
                LevelStatus prev = status(levels.get(key));
                levels.put(key, level.status().name());
                // Primera vez que se ve este nivel (valor nuevo o nivel editado): avisa si ya está cerca o en zona.
                boolean worsened = prev == null
                        ? level.status() == LevelStatus.reached || level.status() == LevelStatus.veryNear
                        : level.status().rank > prev.rank;
                if (!worsened) continue;
                String noteKey = key + ":" + level.status().name();
                if (recently.apply(noteKey)) continue;
                if (level.status() == LevelStatus.reached && prefs.reached()) {
                    push.accept(new Pending(noteKey, AlertKind.reached, item.id(), name + ": en zona de compra",
                            "Cotiza a %s, por debajo de tu compra %d (%s).".formatted(money(price, cur), i + 1,
                                    money(level.price(), cur))));
                } else if (level.status() == LevelStatus.veryNear && prefs.near() && level.distancePct() != null) {
                    push.accept(new Pending(noteKey, AlertKind.near, item.id(), name + ": muy cerca de tu compra " + (i + 1),
                            "Cotiza a %s; le falta caer un %s hasta %s.".formatted(money(price, cur),
                                    pct(level.distancePct()), money(level.price(), cur))));
                }
            }

            // Niveles de venta: en zona cuando sube hasta ellos.
            List<LevelView> sv = row.metrics().sellLevels();
            for (int i = 0; i < sv.size(); i++) {
                LevelView level = sv.get(i);
                if (level.status() == LevelStatus.unknown) continue;
                String key = "s:" + levelKey(item.id(), level.price());
                LevelStatus prev = status(levels.get(key));
                levels.put(key, level.status().name());
                boolean closer = prev == null
                        ? level.status() == LevelStatus.reached || level.status() == LevelStatus.veryNear
                        : level.status().rank > prev.rank;
                if (!closer) continue;
                String noteKey = key + ":" + level.status().name();
                if (recently.apply(noteKey)) continue;
                if (level.status() == LevelStatus.reached && prefs.sellReached()) {
                    push.accept(new Pending(noteKey, AlertKind.sellReached, item.id(), name + ": en zona de venta",
                            "Cotiza a %s, por encima de tu venta %d (%s).".formatted(money(price, cur), i + 1,
                                    money(level.price(), cur))));
                } else if (level.status() == LevelStatus.veryNear && prefs.sellNear() && level.distancePct() != null) {
                    push.accept(new Pending(noteKey, AlertKind.sellNear, item.id(), name + ": muy cerca de tu venta " + (i + 1),
                            "Cotiza a %s; le falta subir un %s hasta %s.".formatted(money(price, cur),
                                    pct(level.distancePct()), money(level.price(), cur))));
                }
            }

            // Precio en la orden de venta: la cotización sube hasta ella.
            if (prefs.sellOrders() && item.sellOrderLive(today) && item.sellOrderPrice() != null && item.sellOrderPrice() != 0) {
                String key = "sorder:" + item.id() + ":" + num(item.sellOrderPrice());
                String st = price >= item.sellOrderPrice() ? "reached" : "far";
                String prev = levels.put(key, st);
                if (st.equals("reached") && !"reached".equals(prev) && !recently.apply(key + ":reached")) {
                    push.accept(new Pending(key + ":reached", AlertKind.sellOrderTouched, item.id(),
                            name + ": precio en tu orden de venta",
                            "Cotiza a %s, en tu orden de venta de %s. Comprueba en el banco si se ha ejecutado."
                                    .formatted(money(price, cur), money(item.sellOrderPrice(), cur))));
                }
            }

            // Precio en la orden puesta en el banco
            if (prefs.orders() && item.buyOrderLive(today) && item.orderPrice() != null && item.orderPrice() != 0) {
                String key = "order:" + item.id() + ":" + num(item.orderPrice());
                String st = price <= item.orderPrice() ? "reached" : "far";
                String prev = levels.put(key, st);
                if (st.equals("reached") && !"reached".equals(prev) && !recently.apply(key + ":reached")) {
                    push.accept(new Pending(key + ":reached", AlertKind.orderTouched, item.id(),
                            name + ": precio en tu orden de compra",
                            "Cotiza a %s, en tu orden de compra de %s. Comprueba en el banco si se ha ejecutado."
                                    .formatted(money(price, cur), money(item.orderPrice(), cur))));
                }
            }

            expiring(row, name, prefs, notified.keySet(), push);
        }

        // Olvidar los niveles que ya no existen (valor quitado, nivel u orden editados): si no, la memoria crece
        // con cada cambio de precio.
        Set<String> current = new HashSet<>();
        Map<String, String> orderUntil = new HashMap<>();
        Map<String, String> sellOrderUntil = new HashMap<>();
        for (Row row : rows) {
            ItemResponse item = row.item();
            List<LevelView> lv = row.metrics().levels();
            for (LevelView level : lv) current.add(levelKey(item.id(), level.price()));
            if (item.orderPrice() != null && item.orderPrice() != 0) current.add("order:" + item.id() + ":" + num(item.orderPrice()));
            orderUntil.put(String.valueOf(item.id()), item.orderUntil() == null ? null : item.orderUntil().toString());
            List<LevelView> sv = row.metrics().sellLevels();
            for (LevelView level : sv) current.add("s:" + levelKey(item.id(), level.price()));
            if (item.sellOrderPrice() != null && item.sellOrderPrice() != 0) {
                current.add("sorder:" + item.id() + ":" + num(item.sellOrderPrice()));
            }
            sellOrderUntil.put(String.valueOf(item.id()), item.sellOrderUntil() == null ? null : item.sellOrderUntil().toString());
        }
        // Los estados de los avisos de precio («p:») los lleva evaluatePrice.
        levels.keySet().removeIf(k -> !k.startsWith("p:") && !current.contains(k));
        // Los avisos ya enviados solo sirven mientras dura la espera entre avisos; los de caducidad, mientras la
        // orden siga con la misma fecha.
        notified.entrySet().removeIf(e -> {
            if (e.getKey().startsWith("expira:")) {
                String[] p = e.getKey().split(":");
                return !p[2].equals(orderUntil.get(p[1]));
            }
            if (e.getKey().startsWith("sexpira:")) {
                String[] p = e.getKey().split(":");
                return !p[2].equals(sellOrderUntil.get(p[1]));
            }
            return Duration.between(Instant.parse(e.getValue()), now).compareTo(COOLDOWN) >= 0;
        });
        return new Evaluation(alerts, new Memory(levels, notified, memory.bands()));
    }

    /** La clave de un aviso con el símbolo en vez del número de la fila: {@code v:SAN.MC:12:reached}. */
    private static String toldKey(Pending p, String symbol) {
        return "v:" + symbol + ":" + p.key().replaceFirst("(^|:)" + p.itemId() + ":", "$1");
    }

    /** Un aviso decidido, con la clave con la que se recuerda. */
    private record Pending(String key, AlertKind kind, long itemId, String title, String body) {
    }

    /**
     * Órdenes de compra y de venta a punto de caducar o caducadas (un aviso por día restante). No depende del precio:
     * antes, un valor sin precio reciente se saltaba entero y su orden caducaba en silencio.
     */
    private static void expiring(Row row, String name, Prefs prefs, Set<String> notified,
                                 java.util.function.Consumer<Pending> push) {
        ItemResponse item = row.item();
        if (prefs.sellOrders() && item.sellOrderActive()) {
            expiring("sexpira:", item.id(), item.sellOrderUntil(), row.metrics().sellOrderDaysLeft(),
                    AlertKind.sellOrderExpiring, name + ": la orden de venta ", notified, push);
        }
        if (prefs.orders() && item.orderActive()) {
            expiring("expira:", item.id(), item.orderUntil(), row.metrics().orderDaysLeft(),
                    AlertKind.orderExpiring, name + ": la orden de compra ", notified, push);
        }
    }

    private static void expiring(String prefix, long itemId, LocalDate until, Long days, AlertKind kind, String title,
                                 Set<String> notified, java.util.function.Consumer<Pending> push) {
        if (until == null || days == null || days > 2) return;
        String key = prefix + itemId + ":" + until + ":" + Math.max(days, -1);
        if (notified.contains(key)) return;
        String when = days < 0 ? "ha caducado" : days == 0 ? "caduca hoy" : days == 1 ? "caduca mañana"
                : "caduca en " + days + " días";
        push.accept(new Pending(key, kind, itemId, title + when,
                days < 0 ? "Renuévala en el banco o quítala de la app." : "Renuévala en el banco si quieres mantenerla."));
    }

    /**
     * Clave de un nivel en la memoria: el valor y el precio. Antes llevaba también su posición ({@code 1:0:12}), así
     * que al quitar un nivel los siguientes cambiaban de clave y se volvía a avisar de lo ya avisado.
     */
    private static String levelKey(long itemId, double price) {
        return itemId + ":" + num(price);
    }

    /** Una clave antigua: [s:]valor:posición:precio, con el estado detrás si es de un aviso ya enviado. */
    private static final Pattern POSITIONED = Pattern.compile("^((?:s:)?\\d+):\\d+:(\\d+(?:\\.\\d+)?)(:[a-zA-Z]+)?$");

    /** La clave sin la posición si es de las antiguas; si no, tal cual. */
    private static String withoutPosition(String key) {
        Matcher m = POSITIONED.matcher(key);
        return m.matches() ? m.group(1) + ":" + m.group(2) + (m.group(3) == null ? "" : m.group(3)) : key;
    }

    /**
     * Los estados guardados, con las claves antiguas pasadas a las nuevas: sin esto, al desplegar se repetirían todos
     * los avisos de lo que ya estaba en zona. Si dos coinciden (el mismo precio dos veces) vale el más cercano.
     */
    private static Map<String, String> levelsByPrice(Map<String, String> saved) {
        Map<String, String> out = new LinkedHashMap<>();
        saved.forEach((key, value) -> out.merge(withoutPosition(key), value, (a, b) -> {
            LevelStatus x = status(a);
            LevelStatus y = status(b);
            return x == null || (y != null && y.rank > x.rank) ? b : a;
        }));
        return out;
    }

    /** Igual con lo ya avisado; si dos coinciden vale el aviso más reciente. */
    private static Map<String, String> notifiedByPrice(Map<String, String> saved) {
        Map<String, String> out = new LinkedHashMap<>();
        saved.forEach((key, at) -> out.merge(withoutPosition(key), at, (a, b) -> a.compareTo(b) >= 0 ? a : b));
        return out;
    }

    /** Texto del resumen diario (una sola notificación con lo importante), o null sin valores. */
    public static Summary dailySummary(List<Row> rows, LocalDate today, Map<String, String> names) {
        if (rows.isEmpty()) return null;
        List<String> parts = new ArrayList<>();
        List<Row> reached = rows.stream().filter(r -> r.metrics().status() == LevelStatus.reached).toList();
        List<Row> near = rows.stream().filter(r -> r.metrics().status() == LevelStatus.veryNear).toList();
        List<Row> sellReached = rows.stream().filter(r -> r.metrics().sellStatus() == LevelStatus.reached).toList();
        List<Row> sellNear = rows.stream().filter(r -> r.metrics().sellStatus() == LevelStatus.veryNear).toList();
        List<String> expiring = new ArrayList<>();
        for (Row r : rows) {
            Long d = r.metrics().orderDaysLeft();
            if (r.item().orderActive() && d != null && d <= 3) expiring.add(displayName(r) + " (" + (d < 0 ? "caducada" : d + " d") + ")");
            Long s = r.metrics().sellOrderDaysLeft();
            if (r.item().sellOrderActive() && s != null && s <= 3) {
                expiring.add(displayName(r) + " (venta, " + (s < 0 ? "caducada" : s + " d") + ")");
            }
        }
        if (!reached.isEmpty()) parts.add(names.get("reached") + ": " + named(reached) + ".");
        if (!near.isEmpty()) parts.add(names.get("veryNear") + ": " + named(near) + ".");
        if (!sellReached.isEmpty()) parts.add("En zona de venta: " + named(sellReached) + ".");
        if (!sellNear.isEmpty()) parts.add("Cerca de tu precio de venta: " + named(sellNear) + ".");
        if (!expiring.isEmpty()) parts.add("Órdenes por caducar: " + String.join(", ", expiring) + ".");
        if (parts.isEmpty()) {
            Row nearest = rows.stream().filter(r -> gap(r) != null)
                    .min(Comparator.comparingDouble(AlertRules::gap)).orElse(null);
            parts.add(nearest == null ? "Nada en zona ni cerca."
                    : "Nada en zona ni cerca. Lo más próximo: %s, a un %s.".formatted(displayName(nearest), pct(gap(nearest))));
        }
        // Resultados hoy o mañana: suele haber movimientos fuertes de precio.
        List<String> earnings = new ArrayList<>();
        for (Row r : rows) {
            String next = r.targets() == null ? null : r.targets().nextEarnings();
            if (next == null || next.length() < 10) continue;
            try {
                long days = ChronoUnit.DAYS.between(today, LocalDate.parse(next.substring(0, 10)));
                if (days == 0 || days == 1) earnings.add(displayName(r) + " (" + (days == 0 ? "hoy" : "mañana") + ")");
            } catch (RuntimeException ignored) {
                // Fecha ilegible: se omite.
            }
        }
        if (!earnings.isEmpty()) parts.add("Resultados: " + String.join(", ", earnings) + ".");
        return new Summary("Watchlist: resumen de hoy", String.join(" ", parts));
    }

    /** Lo que falta hasta el precio más cercano, de compra o de venta (en positivo), o null sin ninguno. */
    private static Double gap(Row r) {
        Double buy = r.metrics().nearestDistancePct();
        Double sell = r.metrics().sellNearestDistancePct();
        if (buy == null && sell == null) return null;
        double toBuy = buy == null ? Double.MAX_VALUE : Math.abs(buy);
        double toSell = sell == null ? Double.MAX_VALUE : Math.abs(sell);
        return Math.min(toBuy, toSell);
    }

    /**
     * Avisos libres. Avisa al cruzar el precio (por encima o por debajo), una vez; si vuelve atrás y lo cruza otra
     * vez, avisa de nuevo pasada la espera entre avisos. Sin precio fresco no se avisa.
     */
    public static Evaluation evaluatePrice(List<com.cartera.dto.Settings.PriceAlert> priceAlerts,
                                           Map<String, com.cartera.dto.market.Quote> quotes, Memory memory, Instant now) {
        return evaluatePrice(priceAlerts, quotes, Map.of(), memory, now);
    }

    /**
     * Igual, con los avisos de línea de tendencia y de indicador: {@code measured} trae, para cada uno de ellos, lo
     * que se compara ({@code [valor, objetivo]}: el precio y la línea, o el indicador y su nivel). Los que no lo
     * traen (sin velas bastantes) no avisan esta vez.
     */
    public static Evaluation evaluatePrice(List<com.cartera.dto.Settings.PriceAlert> priceAlerts,
                                           Map<String, com.cartera.dto.market.Quote> quotes, Map<String, double[]> measured,
                                           Memory memory, Instant now) {
        Map<String, String> levels = new LinkedHashMap<>(memory.levels());
        Map<String, String> notified = new LinkedHashMap<>(memory.notified());
        List<Alert> alerts = new ArrayList<>();
        Set<String> current = new HashSet<>();
        for (com.cartera.dto.Settings.PriceAlert pa : priceAlerts) {
            String key = "p:" + pa.id() + ":" + pa.op() + ":" + num(pa.price()) + definition(pa);
            current.add(key);
            com.cartera.dto.market.Quote q = quotes.get(pa.symbol());
            if (q == null || q.price() == null || q.stale()) continue;
            double price = q.price();
            String kind = pa.kindOrPrice();
            double value;
            double target;
            if ("price".equals(kind)) {
                value = price;
                target = pa.price();
            } else {
                double[] m = measured.get(pa.id());
                if (m == null || m.length < 2 || !Double.isFinite(m[0]) || !Double.isFinite(m[1])) continue;
                value = m[0];
                target = m[1];
            }
            boolean up = "above".equals(pa.op());
            boolean on = up ? value >= target : value <= target;
            String prev = levels.put(key, on ? "on" : "off");
            // Sin estado anterior (aviso recién creado) no se avisa de lo que ya pasaba: solo de los cruces.
            if (!on || "on".equals(prev) || (prev == null && !"price".equals(kind))) continue;
            String at = notified.get(key);
            if (at != null && Duration.between(Instant.parse(at), now).compareTo(COOLDOWN) < 0) continue;
            notified.put(key, iso(now));
            String name = pa.name() != null && !pa.name().isBlank() ? pa.name() : pa.symbol();
            String cur = q.currency();
            String note = pa.note() != null && !pa.note().isBlank() ? " " + pa.note() : "";
            String title;
            String body;
            if ("line".equals(kind)) {
                title = name + (up ? ": ha roto al alza la línea de tendencia" : ": ha roto a la baja la línea de tendencia");
                body = "Cotiza a %s; la línea está en %s.%s".formatted(money(price, cur), average(target, cur), note);
            } else if ("indicator".equals(kind)) {
                String label = pa.ind().label() != null && !pa.ind().label().isBlank() ? pa.ind().label() : pa.ind().kind().toUpperCase(ES);
                if ("line".equals(pa.ind().target()) && pa.ind().other() != null) {
                    var o = pa.ind().other();
                    String other = o.label() != null && !o.label().isBlank() ? o.label() : o.kind().toUpperCase(ES);
                    title = name + ": " + label + (up ? " ha cruzado al alza " : " ha cruzado a la baja ") + other;
                    body = "%s está en %s y %s en %s. Cotiza a %s.%s".formatted(label, plain(value), other, plain(target), money(price, cur), note);
                } else if ("price".equals(pa.ind().target())) {
                    title = name + (up ? ": ha cruzado al alza " : ": ha cruzado a la baja ") + label;
                    body = "Cotiza a %s; %s está en %s.%s".formatted(money(price, cur), label, average(target, cur), note);
                } else {
                    title = name + ": " + label + (up ? " ha subido de " : " ha bajado de ") + plain(target);
                    body = "%s está en %s. Cotiza a %s.%s".formatted(label, plain(value), money(price, cur), note);
                }
            } else {
                title = name + (up ? ": ha subido de " : ": ha bajado de ") + money(pa.price(), cur);
                body = "Cotiza a %s.%s".formatted(money(price, cur), note);
            }
            alerts.add(new Alert(AlertKind.price, 0, pa.symbol(), title, body));
        }
        levels.keySet().removeIf(k -> k.startsWith("p:") && !current.contains(k));
        return new Evaluation(alerts, new Memory(levels, notified, memory.bands()));
    }

    /** Lo que define un aviso de línea o de indicador: si cambia (se mueve la línea), empieza de cero. */
    private static String definition(com.cartera.dto.Settings.PriceAlert pa) {
        if (pa.line() != null && "line".equals(pa.kindOrPrice())) {
            var l = pa.line();
            return ":l:" + l.t1() + "/" + num(l.p1()) + "/" + l.t2() + "/" + num(l.p2());
        }
        if (pa.ind() != null && "indicator".equals(pa.kindOrPrice())) {
            var i = pa.ind();
            var o = i.other();
            return ":i:" + i.kind() + "/" + i.line() + "/" + i.target() + "/" + (i.params() == null ? "" : new java.util.TreeMap<>(i.params()))
                    + (o == null ? "" : ":o:" + o.kind() + "/" + o.line() + "/" + (o.params() == null ? "" : new java.util.TreeMap<>(o.params())));
        }
        return "";
    }

    /**
     * Valor de una línea de tendencia en el instante {@code at}, prolongándola como el gráfico: el tiempo corre por velas
     * (ver {@link TrendTime}).
     */
    public static Double lineAt(String symbol, com.cartera.dto.Settings.Line l, Instant at) {
        TrendTime time = TrendTime.of(symbol, l);
        return lineAt(time, l, time.at(at));
    }

    /**
     * Valor de la línea en el momento del precio (sin precio nuevo no avanza); si la fuente solo da el día, en su
     * sesión; si no da nada, ahora. La misma regla que {@code priceMoment} en la web ({@code trendLine.ts}).
     */
    static Double lineAt(String symbol, com.cartera.dto.Settings.Line l, com.cartera.dto.market.Quote q, Instant now) {
        TrendTime time = TrendTime.of(symbol, l);
        return lineAt(time, l, momentOf(time, q, now));
    }

    /** Día de la sesión del precio en su bolsa; sin hora ni fecha, hoy con la bolsa abierta y null si está cerrada. */
    static String priceDay(String symbol, com.cartera.dto.market.Quote q, Instant now) {
        ZoneId zone = TrendTime.zoneOf(symbol);
        try {
            if (q.priceTime() != null) return Instant.parse(q.priceTime()).atZone(zone).toLocalDate().toString();
        } catch (java.time.DateTimeException e) {
            // Una hora ilegible es como no tenerla.
        }
        try {
            if (q.asOf() != null && q.asOf().length() >= 10) return LocalDate.parse(q.asOf().substring(0, 10)).toString();
        } catch (java.time.DateTimeException e) {
            // Igual con la fecha.
        }
        return "REGULAR".equalsIgnoreCase(q.marketState()) ? now.atZone(zone).toLocalDate().toString() : null;
    }

    private static double momentOf(TrendTime time, com.cartera.dto.market.Quote q, Instant now) {
        try {
            if (q.priceTime() != null) return time.at(Instant.parse(q.priceTime()));
        } catch (java.time.DateTimeException e) {
            // Una hora ilegible es como no tenerla.
        }
        try {
            if (q.asOf() != null && q.asOf().length() >= 10) return time.at(LocalDate.parse(q.asOf().substring(0, 10)));
        } catch (java.time.DateTimeException e) {
            // Igual con la fecha.
        }
        return time.at(now);
    }

    private static Double lineAt(TrendTime time, com.cartera.dto.Settings.Line l, double at) {
        double a = time.at(l.t1());
        double b = time.at(l.t2());
        if (a == b) return null;
        double f = (at - a) / (b - a);
        // Dibujada con escala logarítmica, la línea es recta en logaritmos.
        if (Boolean.TRUE.equals(l.log()) && l.p1() > 0 && l.p2() > 0) return l.p1() * Math.pow(l.p2() / l.p1(), f);
        return l.p1() + (l.p2() - l.p1()) * f;
    }

    /** Cifra de un indicador, sin divisa: {@code 70}, {@code 0,52}. */
    static String plain(double v) {
        DecimalFormat f = new DecimalFormat("0.##", DecimalFormatSymbols.getInstance(ES));
        return f.format(v);
    }

    static String displayName(Row r) {
        if (r.item().name() != null) return r.item().name();
        if (r.quote() != null && r.quote().name() != null) return r.quote().name();
        return r.item().symbol();
    }

    /** Un mismo valor puede estar en varias listas: se nombra una sola vez. */
    private static String named(List<Row> rows) {
        Set<String> names = new LinkedHashSet<>();
        rows.forEach(r -> names.add(displayName(r)));
        return String.join(", ", names);
    }

    private static LevelStatus status(String name) {
        if (name == null) return null;
        try {
            return LevelStatus.valueOf(name);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    /** Aviso que sustituye al de un valor que ha hecho un split: no ha caído (ni subido), han cambiado las acciones. */
    static Alert splitAlert(Alert instead, String name, com.cartera.dto.market.PriceJump jump, String currency) {
        boolean more = jump.split() > 1;
        return new Alert(instead.kind(), instead.itemId(), instead.symbol(), name + ": revisa tus precios, ha habido un split",
                "La empresa ha %s sus acciones: el precio pasa de %s a %s por eso, no por una %s. Tus precios de compra y de venta y tus órdenes son los de antes."
                        .formatted(more ? "dividido" : "agrupado", money(jump.before(), currency), money(jump.after(), currency),
                                more ? "caída" : "subida"));
    }

    /** Lo que se añade a un aviso si el precio ha saltado de golpe y no se sabe si es por un split. */
    static String jumpNote(com.cartera.dto.market.PriceJump jump) {
        return " Ha %s un %s de golpe: si la empresa ha hecho un split, revisa tus precios."
                .formatted(jump.after() < jump.before() ? "bajado" : "subido", pct(jump.after() / jump.before() - 1));
    }

    /** El número como lo escribe JavaScript ({@code 64}, {@code 64.2}): forma parte de las claves guardadas. */
    static String num(double v) {
        return BigDecimal.valueOf(v).stripTrailingZeros().toPlainString();
    }

    /** Símbolo corto de cada divisa, el que pone el navegador; las demás salen con su código. */
    private static final Map<String, String> SYMBOLS = Map.ofEntries(Map.entry("EUR", "€"), Map.entry("USD", "$"),
            Map.entry("GBP", "£"), Map.entry("JPY", "¥"), Map.entry("CNY", "¥"), Map.entry("HKD", "$"), Map.entry("AUD", "$"),
            Map.entry("CAD", "$"), Map.entry("NZD", "$"), Map.entry("SGD", "$"), Map.entry("MXN", "$"), Map.entry("ARS", "$"),
            Map.entry("CLP", "$"), Map.entry("COP", "$"), Map.entry("TWD", "NT$"), Map.entry("BRL", "R$"), Map.entry("INR", "₹"),
            Map.entry("KRW", "₩"), Map.entry("ILS", "₪"), Map.entry("TRY", "₺"), Map.entry("DKK", "kr"), Map.entry("SEK", "kr"),
            Map.entry("NOK", "kr"), Map.entry("ISK", "kr"), Map.entry("CZK", "Kč"), Map.entry("HUF", "Ft"), Map.entry("PLN", "zł"),
            Map.entry("THB", "฿"), Map.entry("ZAR", "R"), Map.entry("PHP", "₱"), Map.entry("IDR", "Rp"), Map.entry("MYR", "RM"),
            Map.entry("VND", "₫"), Map.entry("RUB", "₽"), Map.entry("RON", "L"), Map.entry("UAH", "₴"), Map.entry("KZT", "₸"),
            Map.entry("NGN", "₦"), Map.entry("PKR", "Rs"), Map.entry("LKR", "Rs"));

    /**
     * Precio con su divisa, igual que en la ficha ({@code price} de {@code format.ts}; los casos de las dos, en
     * {@code precios.json}): con todos sus decimales, dos como poco ({@code 64,20 €}, {@code 14,255 €}).
     */
    static String money(double v, String currency) {
        double abs = Math.abs(v);
        // Siete cifras, las que da la fuente: 22.790000915527344 es 22,79. En precios ínfimos, los que den tres cifras.
        int max = abs > 0 && abs < 0.001 ? Math.min(12, 2 - (int) Math.floor(Math.log10(abs))) : 6;
        double seven = new BigDecimal(v).round(new MathContext(7, RoundingMode.HALF_UP)).doubleValue();
        int decimals = new BigDecimal(seven).setScale(max, RoundingMode.HALF_UP).stripTrailingZeros().scale();
        int digits = Math.max(abs < 10 ? 3 : 2, decimals);
        DecimalFormat f = new DecimalFormat("#,##0.00", DecimalFormatSymbols.getInstance(ES));
        f.setMaximumFractionDigits(digits);
        String n = f.format(BigDecimal.valueOf(v).setScale(digits, RoundingMode.HALF_UP));
        if (currency == null || currency.isEmpty()) return n;
        String code = currency.toUpperCase(Locale.ROOT);
        return n + "\u00a0" + (currency.equals("GBp") ? "p" : SYMBOLS.getOrDefault(code, code)); // espacio duro, como Intl
    }

    /** Precio calculado (el de una línea o una media), redondeado como una cotización: {@code avgPrice} de {@code format.ts}. */
    static String average(double v, String currency) {
        double abs = Math.abs(v);
        BigDecimal exact = new BigDecimal(v);
        return money((abs < 0.01 ? exact.round(new MathContext(3, RoundingMode.HALF_UP))
                : exact.setScale(abs < 10 ? 3 : 2, RoundingMode.HALF_UP)).doubleValue(), currency);
    }

    /** Porcentaje (de una fracción) en positivo con un decimal como mucho: {@code 3,5 %}. */
    static String pct(double v) {
        double shown = Metrics.shownPct(Math.abs(v));
        DecimalFormat f = new DecimalFormat("0.#", DecimalFormatSymbols.getInstance(ES));
        if (shown >= 1000) {
            f.setGroupingUsed(true);
            f.setGroupingSize(3);
        }
        return f.format(Math.abs(v * 100)) + " %";
    }
}

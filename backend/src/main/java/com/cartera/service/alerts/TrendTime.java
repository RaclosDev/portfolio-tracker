package com.cartera.service.alerts;

import com.cartera.dto.Settings.Line;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.regex.Pattern;

/**
 * El tiempo de una línea de tendencia, contado como el gráfico: por velas y no por reloj. En diario, un día por sesión;
 * en intradía, las velas que el valor tiene en cada sesión (o las de su horario, sin ellas). Las criptomonedas cotizan también el fin de semana. Sin velas (no
 * se piden para vigilar una línea): lo único que no sabe son los festivos. Igual en la web ({@code trendLine.ts}, con
 * los horarios de {@code marketHours.ts}).
 *
 * @param open  minuto del día en que abre la bolsa, en su zona
 * @param close minuto en que cierra
 * @param step  minutos de cada vela; null, horas seguidas
 * @param ext   con horario ampliado, velas de fuera de la sesión que pasan entre una y la siguiente
 * @param slots las velas de cada sesión en su gráfico; null, las del horario
 * @param start en velas de varias sesiones, la posición en que empieza una de ellas
 * @param every sesiones de cada una de esas velas; 0, el resto
 */
record TrendTime(ZoneId zone, int open, int close, boolean everyDay, boolean daily, Integer step, int ext, Slots slots,
                 double start, int every) {

    /**
     * @param runs  tramos de velas seguidas: minuto en que empieza cada uno y cuántas son
     * @param first la primera vela en la que se mira el precio y {@code end}, la última: con horario ampliado, las de la sesión
     * @param opens minuto en que empieza la primera
     * @param cut   minuto del viernes en que se para la semana; el domingo por la noche sigue esa sesión. 0, no
     */
    private record Slots(List<Integer> runs, int count, int first, int end, int opens, int cut) {
    }

    /** Las velas que han empezado hasta un minuto del día. */
    private static int started(List<Integer> runs, int step, int minute) {
        int n = 0;
        for (int i = 0; i < runs.size() && runs.get(i) <= minute; i += 2) n += Math.min((minute - runs.get(i)) / step + 1, runs.get(i + 1));
        return n;
    }

    private static final ZoneId NEW_YORK = ZoneId.of("America/New_York");

    private record Hours(Pattern symbol, String zone, int open, int close) {
        Hours(String symbol, String zone, int open, int close) {
            this(Pattern.compile(symbol), zone, open, close);
        }
    }

    private static final Pattern CRYPTO = Pattern.compile("-[A-Z]{3,}$");

    /** Horario por el sufijo del símbolo de Yahoo; sin sufijo, Estados Unidos. */
    private static final List<Hours> HOURS = List.of(
            new Hours("\\.MC$|^\\^IBEX$", "Europe/Madrid", 540, 1050),
            new Hours("\\.(F|SG|MU|HM|DU)$", "Europe/Berlin", 480, 1320), // Fráncfort y las otras bolsas regionales
            new Hours("\\.DE$|^\\^(GDAXI|MDAXI|STOXX|STOXX50E)$", "Europe/Berlin", 540, 1050),
            new Hours("\\.PA$|^\\^FCHI$", "Europe/Paris", 540, 1050),
            new Hours("\\.AS$|^\\^AEX$", "Europe/Amsterdam", 540, 1050),
            new Hours("\\.MI$", "Europe/Rome", 540, 1050),
            new Hours("\\.BR$|^\\^BFX$", "Europe/Brussels", 540, 1050),
            new Hours("\\.LS$", "Europe/Lisbon", 480, 990),
            new Hours("\\.L$|^\\^(FTSE|FTMC)$", "Europe/London", 480, 990),
            new Hours("\\.IR$", "Europe/Dublin", 480, 990),
            new Hours("\\.SW$|^\\^SSMI$", "Europe/Zurich", 540, 1050),
            new Hours("\\.VI$|^\\^ATX$", "Europe/Vienna", 540, 1050),
            new Hours("\\.CO$", "Europe/Copenhagen", 540, 1020),
            new Hours("\\.ST$|^\\^OMX$", "Europe/Stockholm", 540, 1050),
            new Hours("\\.HE$|^\\^OMXH25$", "Europe/Helsinki", 600, 1110),
            new Hours("\\.OL$", "Europe/Oslo", 540, 980),
            new Hours("\\.WA$", "Europe/Warsaw", 540, 1025),
            new Hours("\\.TO$|^\\^GSPTSE$", "America/Toronto", 570, 960),
            new Hours("\\.T$|^\\^N225$", "Asia/Tokyo", 540, 930),
            new Hours("\\.HK$|^\\^HSI$", "Asia/Hong_Kong", 570, 960),
            new Hours("\\.(NS|BO)$|^\\^(NSEI|BSESN)$", "Asia/Kolkata", 555, 930),
            new Hours("\\.AX$|^\\^AXJO$", "Australia/Sydney", 600, 970),
            new Hours("\\.NZ$|^\\^NZ50$", "Pacific/Auckland", 600, 1005),
            new Hours("^[A-Z]+(-[A-Z]{1,2})?$|^\\^(GSPC|DJI|IXIC|NDX|RUT)$", "America/New_York", 570, 960));

    static TrendTime of(String symbol, Line l) {
        boolean daily = l.t1().length() == 10 && l.t2().length() == 10;
        int ext = l.ext() == null ? 0 : l.ext();
        boolean crypto = CRYPTO.matcher(symbol).find();
        // Divisas, futuros y bolsas sin horario conocido: el día entero, de lunes a viernes.
        Hours h = crypto ? null : hours(symbol);
        ZoneId zone = h == null ? ZoneOffset.UTC : ZoneId.of(h.zone());
        int open = h == null ? 0 : h.open();
        int close = h == null ? 1440 : h.close();
        if (!daily && l.step() != null && l.grid() != null && l.grid().isUsable()) {
            zone = ZoneId.of(l.grid().tz());
            List<Integer> runs = l.grid().slots();
            int count = started(runs, l.step(), 1440);
            int first = started(runs, l.step(), open - 1);
            int end = started(runs, l.step(), close - 1) - 1;
            boolean inSession = l.ext() != null && end >= first;
            int opens = runs.getFirst();
            while (inSession && started(runs, l.step(), opens) <= first) opens++;
            Slots slots = new Slots(runs, count, inSession ? first : 0, inSession ? end : count - 1, opens,
                    h == null && !crypto && zone.equals(NEW_YORK) ? 1020 : 0);
            return new TrendTime(zone, open, close, crypto, false, l.step(), ext, slots, 0, 0);
        }
        TrendTime time = new TrendTime(zone, open, close, crypto, daily, l.step(), ext, null, 0, 0);
        return daily && l.every() != null && l.every() > 1
                ? new TrendTime(zone, open, close, crypto, true, null, 0, null, time.at(l.t2()), l.every()) : time;
    }

    /** Zona en la que se cuentan los días de un valor: la de su bolsa; sin ella (criptomonedas, divisas), UTC. */
    static ZoneId zoneOf(String symbol) {
        Hours h = CRYPTO.matcher(symbol).find() ? null : hours(symbol);
        return h == null ? ZoneOffset.UTC : ZoneId.of(h.zone());
    }

    private static Hours hours(String symbol) {
        for (Hours h : HOURS) {
            if (h.symbol().matcher(symbol).find()) return h;
        }
        return null;
    }

    double at(String t) {
        // Una fecha sin hora es, en intradía, la primera vela de ese día.
        return t.length() == 10 ? at(LocalDate.parse(t)) : at(Instant.parse(t.replace("Z", ":00Z")));
    }

    double at(LocalDate day) {
        return position(day.toEpochDay(), slots == null ? open : slots.opens());
    }

    double at(Instant t) {
        ZonedDateTime local = t.atZone(zone);
        return position(local.toLocalDate().toEpochDay(), local.getHour() * 60 + local.getMinute());
    }

    private double position(long day, int minute) {
        // El 1-1-1970 fue jueves: se cuenta desde el lunes anterior (día −3).
        long fromMonday = day + 3;
        long dow = Math.floorMod(fromMonday, 7);
        long days = everyDay ? day : Math.floorDiv(fromMonday, 7) * 5 + Math.min(dow, 5);
        boolean closed = !everyDay && dow >= 5;
        // Hasta que abre la siguiente sesión, la última vela es la de la anterior.
        if (daily) {
            double at = closed || minute < open ? days - 1 : days;
            // En velas de varias sesiones, la línea avanza al empezar cada una.
            return every == 0 ? at : Math.floor((at - start) / every) * every;
        }
        if (slots != null) {
            // Con la bolsa cerrada, la última vela que hubo.
            int i = !closed ? started(slots.runs(), step, minute) - 1
                    : slots.cut() == 0 ? slots.count() - 1
                    : started(slots.runs(), step, dow == 6 ? Math.max(minute, slots.cut()) : slots.cut()) - 1;
            long base = (closed ? days - 1 : days) * slots.count();
            if (i < slots.first()) return base - slots.count() + slots.end();
            return base + Math.min(i, slots.end());
        }
        int length = close - open;
        if (step == null) {
            return (days * length + (closed ? 0 : Math.clamp(minute - open, 0, length))) / 60.0;
        }
        // Antes de abrir y en fin de semana, la última vela es la de la sesión anterior. Con horario ampliado, entre una
        // sesión y la siguiente pasan además las {@code ext} de fuera; ahí la línea espera: el precio es el de la sesión.
        int bars = Math.ceilDiv(length, step);
        return days * (double) (bars + ext) + (closed || minute < open ? -1 - ext : Math.min((minute - open) / step, bars - 1));
    }
}

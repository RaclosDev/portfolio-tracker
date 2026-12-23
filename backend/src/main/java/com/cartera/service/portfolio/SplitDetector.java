package com.cartera.service.portfolio;

import com.cartera.dto.market.PricePoint;
import com.cartera.dto.market.Split;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * Splits y contrasplits vistos en los cierres. Las fuentes no siempre los publican: el de OHLA (10 por 1, 22 de
 * diciembre de 2026) no salía en ninguna, y Yahoo solo corrigió los cierres de la última semana.
 */
final class SplitDetector {

    /** Por debajo de esto es un scrip, una escisión o el movimiento de un día: no se propone ni se corrige. */
    static final double MIN_FACTOR = 1.5;
    /** Un contrasplit sin publicar solo se supone desde aquí: ninguna acción se triplica de un cierre al siguiente. */
    private static final double MIN_GAP = 3;
    /** Días entre la fecha del split y el salto de los cierres (la fuente corrige unos cuantos días anteriores). */
    static final long NEAR_DAYS = 20;
    private static final int[] USUAL = {3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 75, 80, 100, 150, 200, 250, 500, 1000};

    private SplitDetector() {
    }

    /** ¿Es una proporción de split de verdad (3 por 2 o más, en cualquiera de los dos sentidos)? */
    static boolean relevant(double ratio) {
        return ratio > 0 && Math.max(ratio, 1 / ratio) >= MIN_FACTOR;
    }

    static boolean near(LocalDate a, LocalDate b) {
        return Math.abs(ChronoUnit.DAYS.between(a, b)) <= NEAR_DAYS;
    }

    /** El contrasplit que explica que un cierre multiplique al anterior por tres o más, o null. */
    static Split reverseSplitInCloses(List<PricePoint> points, LocalDate since) {
        List<PricePoint> closes = sorted(points);
        for (int i = closes.size() - 1; i > 0; i--) {
            LocalDate date = date(closes.get(i));
            if (date.isBefore(since)) return null;
            double factor = closes.get(i).c() / closes.get(i - 1).c();
            // Con una semana sin precio el salto no dice nada.
            if (factor < MIN_GAP * 0.9 || ChronoUnit.DAYS.between(date(closes.get(i - 1)), date) > 7) continue;
            int usual = USUAL[0];
            for (int n : USUAL) if (Math.abs(Math.log(factor / n)) < Math.abs(Math.log(factor / usual))) usual = n;
            // Un dato suelto equivocado vuelve a su sitio al día siguiente; un contrasplit, no.
            boolean stays = closes.getLast().c() / closes.get(i - 1).c() > factor / 2;
            if (stays && Math.abs(Math.log(factor / usual)) < Math.log(1.2)) return new Split(date.toString(), 1.0 / usual);
        }
        return null;
    }

    /**
     * Los cierres en la escala de hoy. Se da por hecho que la fuente ya corrige los anteriores a un split; si junto a
     * uno apuntado en el registro siguen dando el salto de su proporción, es que no lo ha hecho y se corrigen aquí.
     */
    static List<PricePoint> adjusted(List<PricePoint> points, List<Split> splits) {
        if (splits.isEmpty()) return points;
        List<PricePoint> out = sorted(points);
        for (Split s : splits) {
            if (!relevant(s.ratio())) continue;
            LocalDate at = LocalDate.parse(s.date());
            for (int i = 1; i < out.size(); i++) {
                if (!near(date(out.get(i)), at)) continue;
                double factor = out.get(i).c() / out.get(i - 1).c();
                if (Math.abs(Math.log(factor * s.ratio())) >= Math.log(1.2)) continue;
                for (int k = 0; k < i; k++) out.set(k, new PricePoint(out.get(k).t(), out.get(k).c() / s.ratio()));
                break;
            }
        }
        return out;
    }

    private static List<PricePoint> sorted(List<PricePoint> points) {
        return new ArrayList<>(points.stream().filter(p -> Double.isFinite(p.c()) && p.c() > 0)
                .sorted(Comparator.comparing(PricePoint::t)).toList());
    }

    private static LocalDate date(PricePoint p) {
        return LocalDate.parse(p.t().substring(0, 10));
    }
}

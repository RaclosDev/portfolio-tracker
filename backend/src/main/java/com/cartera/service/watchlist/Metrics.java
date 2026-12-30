package com.cartera.service.watchlist;

import com.cartera.dto.ItemResponse;
import com.cartera.dto.Settings;
import com.cartera.dto.WatchlistView.LevelStatus;
import com.cartera.dto.WatchlistView.LevelView;
import com.cartera.dto.WatchlistView.RowMetrics;
import com.cartera.dto.market.AnalystTargets;
import com.cartera.dto.market.Quote;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;

/** Cálculos de cada fila de una lista: distancia a los niveles de compra, acciones, importes y potencial. */
public final class Metrics {

    private Metrics() {
    }

    private static double pct(double to, double from) {
        return (to - from) / from;
    }

    /**
     * Un % (de una fracción) como se enseña, con un decimal. El tramo se decide con él: dos «-5,0 %» no pueden ser «Muy
     * cerca» y «Cerca». La misma cuenta que {@code calc.ts}.
     */
    public static double shownPct(double fraction) {
        return Math.floor(fraction * 1000 + 0.5) / 10;
    }

    /** Tramo de lo que falta hasta un nivel. */
    private static LevelStatus bandOf(double missing, Settings.Bands bands) {
        double shown = shownPct(missing);
        double near = Math.max(bands.near(), bands.veryNear());
        if (shown <= bands.veryNear()) return LevelStatus.veryNear;
        if (shown <= near) return LevelStatus.near;
        return shown <= Math.max(bands.far(), near) ? LevelStatus.far : LevelStatus.veryFar;
    }

    /**
     * Estado de un nivel de compra respecto al precio actual:
     * en zona (precio ≤ nivel, sin redondear) · muy cerca (≤ veryNear %) · cerca (≤ near %) · lejos (≤ far %) · muy lejos.
     */
    public static LevelStatus levelStatus(double level, Double price, Settings.Bands bands) {
        if (price == null || price <= 0) return LevelStatus.unknown;
        return price <= level ? LevelStatus.reached : bandOf(-pct(level, price), bands);
    }

    /**
     * Estado de un nivel de venta, en espejo del de compra: en zona cuando el precio sube hasta el nivel
     * (precio ≥ nivel); cerca o lejos según el % que le falta por subir, con los mismos tramos.
     */
    public static LevelStatus sellLevelStatus(double level, Double price, Settings.Bands bands) {
        if (price == null || price <= 0) return LevelStatus.unknown;
        return price >= level ? LevelStatus.reached : bandOf(pct(level, price), bands);
    }

    /** Distancia al nivel más cercano aún no alcanzado (0 si alguno está en zona); null sin niveles o sin precio. */
    private static Double nearest(List<LevelView> levels, LevelStatus status) {
        if (status == LevelStatus.reached) return 0.0;
        Double nearest = null;
        for (LevelView l : levels) {
            if (l.distancePct() != null && l.status() != LevelStatus.reached
                    && (nearest == null || Math.abs(l.distancePct()) < Math.abs(nearest))) nearest = l.distancePct();
        }
        return nearest;
    }

    public static LevelStatus bestStatus(List<LevelStatus> statuses) {
        LevelStatus best = LevelStatus.unknown;
        for (LevelStatus s : statuses) if (s.rank > best.rank) best = s;
        return best;
    }

    /**
     * Acciones a comprar: siempre se redondea a la unidad superior (nunca por debajo del importe).
     * El margen evita que errores de coma flotante (200,0000000001) suban una acción de más.
     */
    public static int roundUpShares(double exact) {
        return (int) Math.ceil(exact - 1e-9);
    }

    /**
     * Cantidad prevista: las criptomonedas se compran en fracciones (hasta ocho decimales, sin pasarse del importe); lo
     * demás, en acciones enteras.
     */
    private static double plannedShares(double exact, String quoteType) {
        return "CRYPTOCURRENCY".equals(quoteType) ? Math.floor(exact * 1e8 + 1e-6) / 1e8 : roundUpShares(exact);
    }

    /** Un índice o un cambio de divisa se siguen, pero no se compran. */
    private static boolean buyable(String quoteType) {
        return !"INDEX".equals(quoteType) && !"CURRENCY".equals(quoteType);
    }

    /** {@code fxRate}: unidades de la divisa del valor por 1 de divisa base (1 si coinciden). */
    public static RowMetrics compute(ItemResponse item, Quote quote, AnalystTargets targets, Double fxRate,
                                     Settings settings, LocalDate today) {
        Double price = quote == null ? null : quote.price();
        boolean hasPrice = truthy(price);
        List<LevelView> levels = new ArrayList<>();
        for (double lp : item.buyPrices()) {
            levels.add(new LevelView(lp, hasPrice ? pct(lp, price) : null, levelStatus(lp, price, settings.bands())));
        }
        LevelStatus status = bestStatus(levels.stream().map(LevelView::status).toList());
        Double nearest = null;
        if (status == LevelStatus.reached) {
            nearest = 0.0;
        } else {
            for (LevelView l : levels) {
                if (l.distancePct() != null && l.status() != LevelStatus.reached
                        && (nearest == null || l.distancePct() > nearest)) nearest = l.distancePct();
            }
        }

        double investAmount = item.investAmount() != null ? item.investAmount() : settings.defaultInvest();
        Double entryPrice = item.buyOrderLive(today) && truthy(item.orderPrice()) ? item.orderPrice()
                : item.buyPrices().isEmpty() ? null : item.buyPrices().getFirst();
        boolean entry = truthy(entryPrice);
        boolean fx = truthy(fxRate);
        String type = quote == null ? null : quote.quoteType();
        Double sharesCalc = entry && fx && buyable(type) ? investAmount * fxRate / entryPrice : null;
        Double shares = item.sharesOverride() != null ? Double.valueOf(item.sharesOverride())
                : sharesCalc != null ? Double.valueOf(plannedShares(sharesCalc, type)) : null;
        Double netNative = shares != null && entry ? shares * entryPrice : null;
        Double netBase = netNative != null && fx ? netNative / fxRate : null;
        Double diffBase = shares != null && entry && hasPrice && fx ? shares * (price - entryPrice) / fxRate : null;

        Double upsideBroker = truthy(item.brokerTarget()) && hasPrice ? pct(item.brokerTarget(), price) : null;
        Double upsideConsensus = targets != null && truthy(targets.mean()) && hasPrice ? pct(targets.mean(), price) : null;

        Long orderDaysLeft = item.orderActive() && item.orderUntil() != null
                ? ChronoUnit.DAYS.between(today, item.orderUntil()) : null;

        List<LevelView> sellLevels = new ArrayList<>();
        for (double lp : item.sellPrices()) {
            sellLevels.add(new LevelView(lp, hasPrice ? pct(lp, price) : null, sellLevelStatus(lp, price, settings.bands())));
        }
        LevelStatus sellStatus = bestStatus(sellLevels.stream().map(LevelView::status).toList());
        Long sellOrderDaysLeft = item.sellOrderActive() && item.sellOrderUntil() != null
                ? ChronoUnit.DAYS.between(today, item.sellOrderUntil()) : null;

        return new RowMetrics(levels, status, nearest, fxRate, investAmount, sharesCalc, shares, entryPrice, netNative,
                netBase, diffBase, upsideBroker, upsideConsensus, orderDaysLeft, orderDaysLeft != null && orderDaysLeft < 0,
                sellLevels, sellStatus, nearest(sellLevels, sellStatus), sellOrderDaysLeft,
                sellOrderDaysLeft != null && sellOrderDaysLeft < 0);
    }

    /** Como en JavaScript: ni null, ni 0, ni NaN. */
    private static boolean truthy(Double v) {
        return v != null && v != 0 && !v.isNaN();
    }
}

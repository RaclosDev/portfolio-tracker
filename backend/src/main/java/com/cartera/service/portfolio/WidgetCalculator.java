package com.cartera.service.portfolio;

import com.cartera.dto.market.Quote;
import com.cartera.dto.portfolio.PortfolioDtos.WidgetSummary;
import com.cartera.model.Instrument;
import com.cartera.model.Operation;
import com.cartera.model.OperationType;
import com.cartera.util.Money;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * Valor de la cartera y variación de la última sesión, con las reglas de la web ({@code valueCartera} en
 * {@code frontend/src/shared/cartera/view.ts}): cada fila en céntimos, y lo comprado en la propia sesión cuenta desde lo
 * que costó, no desde el cierre anterior.
 */
final class WidgetCalculator {

    private static final ZoneId MADRID = ZoneId.of("Europe/Madrid");

    private WidgetCalculator() {
    }

    static WidgetSummary compute(List<Ledger.Position> open, List<Operation> ops, List<Instrument> held,
                                 Map<String, Quote> quotes, Map<String, Double> fx, LocalDate today, String generatedAt) {
        double value = inTransit(ops);
        double change = 0;
        double base = 0;
        // «Hoy» solo si todo lo que suma es de la sesión de hoy, como `dayLabel` en la web.
        boolean moved = false;
        boolean allToday = true;
        for (Ledger.Position p : open) {
            Quote q = held.stream().filter(i -> i.getTicker().equals(p.ticker()) || p.members().contains(i.getTicker()))
                    .map(i -> i.getSymbol() == null ? null : quotes.get(i.getSymbol()))
                    .filter(Objects::nonNull).filter(x -> x.price() != null)
                    .min(Comparator.comparing(Quote::stale).thenComparing(WidgetCalculator::time, Comparator.reverseOrder()))
                    .orElse(null);
            Double rate = q == null ? null : q.currency() == null || "EUR".equals(q.currency()) ? Double.valueOf(1) : fx.get(q.currency());
            // Sin algún precio no hay total: uno parcial parecería una caída.
            if (rate == null || rate == 0) return new WidgetSummary(null, null, null, false, generatedAt);
            double rowValue = Money.cents(p.shares() * q.price() / rate);
            value += rowValue;
            Double prev = q.previousClose() != null ? q.previousClose()
                    : q.changePct() != null ? Double.valueOf(q.price() / (1 + q.changePct())) : null;
            if (prev == null) continue;
            LocalDate session = session(q, today);
            moved = true;
            allToday &= !session.isBefore(today);
            double rowChange = Money.cents(change(p, ops, q.price(), prev, rate, session));
            change += rowChange;
            base += rowValue - rowChange;
        }
        change = Money.cents(change);
        return new WidgetSummary(Money.cents(value), change, base > 0 ? change / base : null, moved && allToday, generatedAt);
    }

    /** Las compras de la sesión van contra su coste; las posteriores al precio aún no la han vivido. */
    private static double change(Ledger.Position p, List<Operation> ops, double price, double prev, double rate, LocalDate session) {
        double recent = 0;
        double bought = 0;
        double split = 1;
        // Se vende primero lo más antiguo, así que lo que queda es lo último que se compró: se cuenta de atrás adelante.
        for (Operation o : Ledger.sorted(ops).reversed()) {
            if (o.getDate().isBefore(session)) break;
            if (!(o.getTicker().equals(p.ticker()) || p.members().contains(o.getTicker()))) continue;
            if (o.getType() == OperationType.SPLIT && o.getSplitRatio() != null) split *= o.getSplitRatio();
            if (o.getType() != OperationType.BUY || o.getShares() == null || o.getShares() <= 0) continue;
            double all = o.getShares() * split;
            double shares = Math.min(all, Math.max(0, p.shares() - recent));
            if (shares <= 0) continue;
            recent += shares;
            if (o.getDate().equals(session)) bought += shares * price / rate - o.getAmountEur() * shares / all;
        }
        return (p.shares() - recent) * (price - prev) / rate + bought;
    }

    /** Traspasos que han salido de un fondo y aún no han entrado en el otro: siguen siendo del usuario. */
    private static double inTransit(List<Operation> ops) {
        Set<String> received = new HashSet<>();
        ops.stream().filter(o -> o.getType() == OperationType.TRANSFER_IN && o.getTransferRef() != null)
                .forEach(o -> received.add(o.getTransferRef()));
        return ops.stream().filter(o -> o.getType() == OperationType.TRANSFER_OUT && o.getTransferRef() != null
                && !received.contains(o.getTransferRef())).mapToDouble(Operation::getAmountEur).sum();
    }

    private static Instant time(Quote q) {
        for (String text : new String[] {q.priceTime(), q.fetchedAt()}) {
            try {
                if (text != null) return Instant.parse(text);
            } catch (DateTimeParseException e) {
                // Otra forma de escribir la fecha: se mira la siguiente.
            }
        }
        return Instant.EPOCH;
    }

    private static LocalDate session(Quote q, LocalDate today) {
        try {
            if (q.priceTime() != null) return Instant.parse(q.priceTime()).atZone(MADRID).toLocalDate();
            if (q.asOf() != null && q.asOf().length() >= 10) return LocalDate.parse(q.asOf().substring(0, 10));
        } catch (DateTimeParseException e) {
            // Sin una fecha que se entienda se toma la de hoy, como en la web.
        }
        return today;
    }
}

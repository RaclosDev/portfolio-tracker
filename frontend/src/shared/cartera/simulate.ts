/**
 * «¿Y si vendo?»: el resultado y el impuesto de una venta que aún no se ha hecho. No tiene reglas propias: añade la venta
 * al registro (en memoria) y vuelve a pasar el mismo libro FIFO y la misma Renta, así que cuenta con todo lo que ya
 * cuentan ellos (tramos del ahorro, pérdidas pendientes, compensación con dividendos, regla de recompra).
 */
import { REPURCHASE_MONTHS_LISTED, REPURCHASE_MONTHS_UNLISTED, addMonths, computeLedger, type LedgerInstrument, type Sale } from './ledger.ts';
import { cents } from './money.ts';
import type { Operation } from './schemas.ts';
import { ES_WITHHOLDING_RATE, computeTaxYears, type TaxYear } from './tax.ts';

export interface SaleSimulation {
  sale: Sale;
  /** Lo que sube (o baja, en negativo) el impuesto del ahorro del año por esta venta. */
  taxEur: number;
  /** Lo cobrado menos ese impuesto. */
  netEur: number;
  /** Ganancia de la venta que no paga porque se compensa con pérdidas (de este año o de los cuatro anteriores). */
  offsetEur: number;
  /** Pérdida que quedaría pendiente para los cuatro años siguientes, además de la que ya hubiera. */
  pendingLossEur: number;
  /** Si se vuelve a comprar hasta este día, la pérdida no se puede restar todavía (null si no hay pérdida). */
  repurchaseUntil: string | null;
  /** Lo que retiene la gestora al reembolsar un fondo con ganancia; se descuenta después en la Renta. */
  fundWithholdingEur: number;
  sharesLeft: number;
}

/** Impuesto del año tras la doble imposición, sin las retenciones (que ya están pagadas). */
const due = (y: TaxYear | undefined) => (y ? y.taxEstimate - y.foreignDeduction : 0);
const pendingLoss = (y: TaxYear | undefined) => (y?.carriedPending ?? []).reduce((s, p) => s + (p.kind === 'rcm' ? 0 : p.amount), 0);

export function simulateSale(args: {
  operations: Operation[];
  instruments: readonly LedgerInstrument[];
  ticker: string;
  shares: number;
  /** Lo que entraría en la cuenta, en euros y ya sin comisiones. */
  proceedsEur: number;
  date: string;
}): SaleSimulation | null {
  const { operations, instruments, ticker, shares, date } = args;
  const proceedsEur = cents(args.proceedsEur);
  if (!(shares > 0) || !(proceedsEur >= 0)) return null;
  const year = +date.slice(0, 4);
  const before = computeLedger(operations, instruments);
  const position = before.byTicker.get(ticker);
  if (!position || shares > position.shares + 1e-6) return null;
  const op: Operation = {
    id: operations.reduce((m, o) => Math.max(m, o.id), 0) + 1, date, ticker, type: 'sell', shares, price: null, fees: 0,
    fxRate: 1, amountEur: proceedsEur, withholdingEs: null, withholdingForeign: null, splitRatio: null, broker: null,
    notes: null, needsReview: false, source: 'manual', sourceRef: null, lotRef: null, dayOrder: null,
  };
  const after = computeLedger([...operations, op], instruments);
  const sale = after.sales.find((s) => s.id === op.id);
  if (!sale) return null;
  const of = (ledger: typeof after) => computeTaxYears(ledger, year).find((y) => y.year === year);
  const was = of(before);
  const now = of(after);
  const taxEur = cents(due(now) - due(was));
  const months = position.kind === 'FUND' ? REPURCHASE_MONTHS_UNLISTED : REPURCHASE_MONTHS_LISTED;
  return {
    sale,
    taxEur,
    netEur: cents(proceedsEur - taxEur),
    offsetEur: cents(Math.max(0, sale.computableEur) - Math.max(0, (now?.taxBase ?? 0) - (was?.taxBase ?? 0))),
    pendingLossEur: cents(Math.max(0, pendingLoss(now) - pendingLoss(was))),
    repurchaseUntil: sale.taxGainEur < -0.005 ? addMonths(date, months) : null,
    fundWithholdingEur: position.kind === 'FUND' ? cents(Math.max(0, sale.taxGainEur) * ES_WITHHOLDING_RATE) : 0,
    sharesLeft: after.byTicker.get(ticker)?.shares ?? 0,
  };
}

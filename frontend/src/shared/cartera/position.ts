/** Cifras de la ficha de un valor, sacadas de las operaciones de su posición. */
import { localToday } from '../calc.ts';
import { shiftDate } from './history.ts';
import type { TickerLedger } from './ledger.ts';
import type { Operation } from './schemas.ts';
import { shownReturn, xirr } from './view.ts';

const DAY = 86_400_000;

/**
 * Operaciones de una posición: las de todos los tickers que la forman. Un mismo ISIN comprado en dos bolsas es una
 * sola posición con dos tickers; filtrar por uno solo dejaba fuera las compras del otro mientras el valor y los
 * cobros eran los de la posición entera.
 */
export function positionOperations(operations: readonly Operation[], t: Pick<TickerLedger, 'members'> | undefined, ticker: string): Operation[] {
  const members = new Set(t?.members.length ? t.members : [ticker]);
  return operations.filter((o) => members.has(o.ticker));
}

/**
 * Cifras del valor sacadas de sus operaciones (`ops`, las de toda la posición): compras, ventas, cobros,
 * fiscalidad y TIR. La TIR usa los importes de compras y ventas, los cobros netos y el valor de hoy; con traspasos
 * no se calcula (el dinero entra desde otro fondo y no hay una compra con la que empezar).
 * `today` es el día local, el mismo con el que se fechan las operaciones: con el de UTC, entre las 00:00 y las
 * 02:00 una compra de hoy quedaba después del valor «de hoy» y la TIR salía con el signo cambiado.
 */
export function positionStats(t: TickerLedger, ops: readonly Operation[], valueEur: number | null, today: string = localToday()) {
  const buys = ops.filter((o) => o.type === 'buy');
  const sells = ops.filter((o) => o.type === 'sell');
  const yearAgo = shiftDate(today, -365);
  const lastYear = t.income.filter((i) => i.date >= yearAgo);
  const sum = <T,>(xs: readonly T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);
  const transfers = ops.some((o) => o.type === 'transfer_in' || o.type === 'transfer_out');
  const flows = [
    ...buys.map((o) => ({ date: o.date, amount: -o.amountEur })),
    ...sells.map((o) => ({ date: o.date, amount: o.amountEur })),
    ...t.income.map((i) => ({ date: i.date, amount: i.econEur })),
    ...(t.shares > 0 && valueEur ? [{ date: today, amount: valueEur }] : []),
  ];
  const first = flows.reduce((a, f) => (f.date < a ? f.date : a), today);
  const end = t.shares > 0 ? today : t.lastDate;
  const days = Math.round((Date.parse(end) - Date.parse(first)) / DAY);
  const rate = transfers || (t.shares > 0 && !valueEur) ? null : xirr(flows);
  // Con menos de un año, la TIR anualizada exagera: se enseña lo ganado en el periodo, sin anualizar.
  const shown = shownReturn(rate, days);
  const lastIncome = t.income.reduce<(typeof t.income)[number] | null>((a, i) => (!a || i.date > a.date ? i : a), null);
  return {
    buys: buys.length,
    sells: sells.length,
    proceedsEur: sum(t.sales, (x) => x.proceedsEur),
    taxGainEur: sum(t.sales, (x) => x.taxGainEur),
    computableEur: sum(t.sales, (x) => x.computableEur),
    deferredEur: sum(t.sales, (x) => x.deferredLossEur),
    grossIncomeEur: sum(t.income, (i) => i.grossEur),
    withholdingEsEur: sum(t.income, (i) => i.withholdingEs ?? 0),
    withholdingForeignEur: sum(t.income, (i) => i.withholdingForeign ?? 0),
    incomeFeesEur: sum(t.income, (i) => i.feesEur),
    // Comisiones de compras y ventas: vienen en la divisa del valor.
    feesEur: sum([...buys, ...sells], (o) => o.fees / (o.fxRate || 1)),
    lastYearIncomeEur: sum(lastYear, (i) => i.econEur),
    lastIncome,
    tir: shown.value,
    tirAnnual: shown.annual,
  };
}
export type PositionStats = ReturnType<typeof positionStats>;

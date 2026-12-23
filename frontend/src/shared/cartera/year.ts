import { isIncome } from './operations.ts';
import type { Ledger } from './ledger.ts';
import { cents } from './money.ts';
import type { Operation } from './schemas.ts';

/** Lo ya realizado en un año: ganancia de las ventas y cobros netos (sin comisiones ni retención en origen). */
export interface YearTotals { year: number; realizedEur: number; dividendsEur: number; otherEur: number; totalEur: number }

/** Una fila por año con ventas o cobros, el último primero. */
export function yearTotals(ledger: Pick<Ledger, 'sales' | 'income'>): YearTotals[] {
  const years = new Map<number, YearTotals>();
  const get = (year: number) => {
    let y = years.get(year);
    if (!y) years.set(year, (y = { year, realizedEur: 0, dividendsEur: 0, otherEur: 0, totalEur: 0 }));
    return y;
  };
  for (const s of ledger.sales) get(s.year).realizedEur += s.gainEur;
  for (const i of ledger.income) {
    if (i.type === 'dividend' || i.type === 'attendance_premium') get(i.year).dividendsEur += i.econEur;
    else get(i.year).otherEur += i.econEur;
  }
  for (const y of years.values()) {
    for (const k of ['realizedEur', 'dividendsEur', 'otherEur'] as const) y[k] = cents(y[k]);
    y.totalEur = cents(y.realizedEur + y.dividendsEur + y.otherEur);
  }
  return [...years.values()].sort((a, b) => b.year - a.year);
}

export interface YearTicker { ticker: string; amountEur: number }
export interface YearDetail {
  boughtEur: number;
  soldEur: number;
  /** De compras, ventas y cobros. Ya están descontadas en las ganancias: no se restan otra vez. */
  feesEur: number;
  /** Retenciones apuntadas, en España y en origen; `withheldUnknown`, los cobros en que no consta. */
  withheldEur: number;
  withheldUnknown: number;
  /** Valores con ventas, los que más dieron o quitaron primero. */
  sales: YearTicker[];
  /** Valores que más pagaron. */
  payers: YearTicker[];
}

/** De qué está hecho un año. Los traspasos entre fondos no son compras ni ventas. */
export function yearDetail(ledger: Pick<Ledger, 'sales' | 'income' | 'byTicker'>, operations: Operation[], year: number): YearDetail {
  const ofYear = operations.filter((o) => Number(o.date.slice(0, 4)) === year);
  const sum = (list: number[]) => cents(list.reduce((t, v) => t + v, 0));
  const trades = ofYear.filter((o) => o.type === 'buy' || o.type === 'sell' || isIncome(o.type));
  const income = ledger.income.filter((i) => i.year === year);
  const sales = ledger.sales.filter((s) => s.year === year);
  const byTicker = (list: YearTicker[]) => {
    const m = new Map<string, number>();
    for (const x of list) {
      // El mismo valor en dos bolsas es una sola posición.
      const t = ledger.byTicker.get(x.ticker)?.ticker ?? x.ticker;
      m.set(t, (m.get(t) ?? 0) + x.amountEur);
    }
    return [...m].map(([ticker, v]) => ({ ticker, amountEur: cents(v) }))
      .filter((x) => x.amountEur !== 0)
      .sort((a, b) => Math.abs(b.amountEur) - Math.abs(a.amountEur));
  };
  return {
    boughtEur: sum(ofYear.filter((o) => o.type === 'buy').map((o) => o.amountEur)),
    soldEur: sum(sales.map((s) => s.proceedsEur)),
    // En la divisa del valor: se pasan a euros con el cambio de la operación, como en el libro.
    feesEur: sum(trades.map((o) => cents(o.fees / (o.fxRate || 1)))),
    withheldEur: sum([...sales.map((s) => s.withholdingEs), ...income.flatMap((i) => [i.withholdingEs ?? 0, i.withholdingForeign ?? 0])]),
    withheldUnknown: income.filter((i) => i.withholdingEs == null && i.withholdingForeign == null).length,
    sales: byTicker(sales.map((s) => ({ ticker: s.ticker, amountEur: s.gainEur }))),
    payers: byTicker(income.map((i) => ({ ticker: i.ticker, amountEur: i.econEur }))).filter((x) => x.amountEur > 0),
  };
}

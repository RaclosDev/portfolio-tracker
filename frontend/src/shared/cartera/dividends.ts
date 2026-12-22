/** Previsión de dividendos: lo que se espera cobrar en los próximos doce meses con las acciones que se tienen hoy. */
import { shiftDate } from './history.ts';
import { cents } from './money.ts';
import type { HoldingRow } from './view.ts';

/** Dividendos por acción de un valor, en la divisa en la que cotiza y por fecha ex. */
export interface HoldingDividends {
  dividends: { date: string; amount: number }[];
  /** Próxima fecha ex (o la última) que da la fuente. */
  exDividend?: string | null;
  stale: boolean;
}

export interface ExpectedDividend {
  ticker: string;
  name: string;
  /** Fecha ex: hay que tener las acciones el día anterior. El dinero llega unos días después. */
  date: string;
  /** Con la fecha ya anunciada; si no, es la del año pasado llevada a este. */
  confirmed: boolean;
  shares: number;
  perShare: number;
  currency: string;
  /** Bruto, al cambio de hoy; null sin cambio de divisa. */
  eur: number | null;
}

export interface DividendHolding {
  row: HoldingRow;
  /** Pagos esperados en los doce meses. */
  payments: number;
  yearEur: number;
  /** Sobre el valor de hoy y sobre lo que costaron las acciones. */
  yield: number | null;
  yieldOnCost: number | null;
  next: ExpectedDividend | null;
}

export interface DividendForecast {
  expected: ExpectedDividend[];
  /** Doce meses naturales más el actual, también los que no tienen ningún pago. */
  months: { month: string; confirmedEur: number; estimatedEur: number }[];
  holdings: DividendHolding[];
  totalEur: number;
  /** Valores que pagan pero sin cambio de divisa: no suman. */
  missingFx: string[];
}

const YEAR = 365;
/** Un mismo pago se mueve unos días de un año a otro. */
const DRIFT = 20;
/** Una fecha anunciada es la del pago previsto si no se separa más que esto (la mitad de un trimestre). */
const MATCH = 45;
const gap = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/**
 * Pagos por acción esperados en un año: los del último año, un año después. El que el año pasado cayó unos días antes
 * no se cuenta dos veces, y el que ya tocaba y aún no ha llegado se espera para ya mismo.
 */
export function expectedPayments(data: HoldingDividends, today: string): { date: string; amount: number; confirmed: boolean }[] {
  const paid = data.dividends.filter((d) => d.date <= today && d.amount > 0).sort((a, b) => a.date.localeCompare(b.date));
  const since = shiftDate(today, -YEAR - DRIFT);
  const out = paid
    .filter((d) => d.date > since)
    .filter((d) => !paid.some((p) => p.date > d.date && gap(p.date, shiftDate(d.date, YEAR)) <= DRIFT))
    .map((d) => {
      const date = shiftDate(d.date, YEAR);
      return { date: date < today ? today : date, amount: d.amount, confirmed: false };
    });
  // Los que la fuente ya da con fecha futura traen además su importe.
  const announced = data.dividends.filter((d) => d.date > today && d.amount > 0);
  const next = data.exDividend?.slice(0, 10);
  if (next && next >= today && !paid.some((d) => d.date === next) && !announced.some((d) => d.date === next)) {
    announced.push({ date: next, amount: 0 });
  }
  for (const a of announced) {
    const near = out.filter((e) => !e.confirmed).sort((x, y) => gap(x.date, a.date) - gap(y.date, a.date))[0];
    const amount = a.amount || near?.amount || paid.at(-1)?.amount || 0;
    if (near && gap(near.date, a.date) <= MATCH) out.splice(out.indexOf(near), 1);
    if (amount > 0) out.push({ date: a.date, amount, confirmed: true });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export function forecastDividends(open: readonly HoldingRow[], data: Record<string, HoldingDividends>, today: string): DividendForecast {
  const expected: ExpectedDividend[] = [];
  const holdings: DividendHolding[] = [];
  const missingFx: string[] = [];
  for (const row of open) {
    // Con el mismo valor en dos bolsas, los dividendos van en la divisa de la que se usa para valorarlo.
    const own = row.instrument ? data[row.instrument.ticker] : undefined;
    if (!own) continue;
    const payments = expectedPayments(own, today).map((p): ExpectedDividend => ({
      ticker: row.ticker, name: row.name, date: p.date, confirmed: p.confirmed, shares: row.ledger.shares, perShare: p.amount,
      currency: row.currency, eur: row.fxRate ? cents((row.ledger.shares * p.amount) / row.fxRate) : null,
    }));
    if (!payments.length) continue;
    if (!row.fxRate) missingFx.push(row.ticker);
    const yearEur = cents(payments.reduce((s, p) => s + (p.eur ?? 0), 0));
    expected.push(...payments);
    holdings.push({
      row, payments: payments.length, yearEur,
      yield: row.fxRate && row.valueEur ? yearEur / row.valueEur : null,
      yieldOnCost: row.fxRate && row.ledger.costEur > 0 ? yearEur / row.ledger.costEur : null,
      next: payments[0]!,
    });
  }
  expected.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name, 'es'));
  const months = new Map<string, { confirmedEur: number; estimatedEur: number }>();
  const [y, m] = today.split('-').map(Number) as [number, number];
  for (let i = 0; i <= 12; i++) {
    const n = m - 1 + i;
    months.set(`${y + Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`, { confirmedEur: 0, estimatedEur: 0 });
  }
  for (const e of expected) {
    const month = months.get(e.date.slice(0, 7));
    if (month) month[e.confirmed ? 'confirmedEur' : 'estimatedEur'] += e.eur ?? 0;
  }
  return {
    expected, holdings, missingFx,
    months: [...months].map(([month, v]) => ({ month, confirmedEur: cents(v.confirmedEur), estimatedEur: cents(v.estimatedEur) })),
    totalEur: cents(expected.reduce((s, e) => s + (e.eur ?? 0), 0)),
  };
}

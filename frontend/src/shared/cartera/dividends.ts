/** Previsión de dividendos: lo que se espera cobrar en los próximos doce meses con las acciones que se tienen hoy. */
import type { Quote } from '../types.ts';
import { shiftDate } from './history.ts';
import { brokerShares, MINOR_CURRENCIES, sortOperations } from './ledger.ts';
import { cents } from './money.ts';
import { isIncome, type OperationType } from './operations.ts';
import type { Operation } from './schemas.ts';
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

/** Días desde la fecha ex: antes del primero el dinero no suele haber llegado; pasado el segundo, ya no se propone. */
export const DUE_FROM_DAYS = 15;
export const DUE_TO_DAYS = 60;
/** Con un split tan reciente, el importe por acción guardado puede ser aún el de antes. */
const SPLIT_SETTLED_DAYS = 4;
/** Un pago menor que esta parte del precio, en peniques, suele venir en libras: cien veces menos. */
const MINOR_MIN_YIELD = 0.0005;

/** Un dividendo ya repartido que no está en el registro: uno por valor y bróker. */
export interface DueDividend {
  /** Identifica el aviso al ocultarlo; acaba en la fecha ex (ver `keepHidden`). */
  key: string;
  /** Ticker de la posición y el que se usa en ese bróker (con el mismo ISIN en dos bolsas pueden ser distintos). */
  ticker: string;
  opTicker: string;
  name: string;
  broker: string | null;
  /** Fecha ex, no la de cobro. */
  date: string;
  /** Las que había el día antes de la fecha ex, en acciones de hoy: el importe por acción ya viene tras los splits. */
  shares: number;
  perShare: number;
  currency: string;
  /** El importe en euros se puede calcular; si no (divisa o escala dudosas), lo escribe la persona. */
  priced: boolean;
}

/** Lo que cuenta como dividendo ya apuntado: cualquier cobro y las acciones liberadas. */
const covers = (type: OperationType) => isIncome(type) || type === 'scrip';
const brokerId = (broker: string | null | undefined) => (broker ?? '').trim().toLowerCase();

/** Acciones de cada bróker antes de `date`, en la escala de hoy. `operations`, ya en orden. */
function heldBefore(operations: readonly Operation[], date: string) {
  const shares: Record<string, number> = {};
  const last = new Map<string, Operation>();
  for (const o of operations) {
    if (o.date >= date) break;
    if (o.type === 'split') for (const b of Object.keys(shares)) shares[b]! *= o.splitRatio ?? 1;
    const sign = o.type === 'buy' || o.type === 'transfer_in' || o.type === 'scrip' ? 1 : o.type === 'sell' || o.type === 'transfer_out' ? -1 : 0;
    if (!sign) continue;
    const b = brokerId(o.broker);
    shares[b] = (shares[b] ?? 0) + sign * (o.shares ?? 0);
    last.set(b, o);
  }
  // Los splits de después no cambian lo que había, pero sí la escala en la que se cuenta.
  const scale = operations.reduce((r, o) => (o.type === 'split' && o.date >= date ? r * (o.splitRatio ?? 1) : r), 1);
  const total = Object.values(shares).reduce((s, n) => s + n, 0);
  if (!(total > 1e-6)) return [];
  return brokerShares({ shares: total, sharesByBroker: shares }).map(([id, n]) => ({ id, shares: n * scale, last: last.get(id)! }));
}

/**
 * Dividendos repartidos hace entre 15 y 60 días que no están en el registro. Cada cobro tapa un solo pago del mismo
 * bróker (o de cualquiera, si en una de las dos partes no se sabe), del más antiguo al más nuevo y empezando antes de
 * la ventana: así el cobro de un pago anterior no tapa el siguiente.
 */
export function dueDividends({ open, operations, data, quotes, today, stale = false }: {
  open: readonly HoldingRow[];
  operations: readonly Operation[];
  data: Record<string, HoldingDividends>;
  quotes: Record<string, Pick<Quote, 'currency' | 'price'> | undefined>;
  today: string;
  /** Los dividendos son los últimos que llegaron, no los de ahora. */
  stale?: boolean;
}): DueDividend[] {
  const first = shiftDate(today, -DUE_TO_DAYS);
  const last = shiftDate(today, -DUE_FROM_DAYS);
  const start = shiftDate(first, -DUE_TO_DAYS);
  const out: DueDividend[] = [];
  for (const row of open) {
    // Siempre la misma bolsa, aunque la de la valoración cambie a lo largo del día: lo ocultado va por fecha.
    const listing = row.listings.find((l) => data[l.ticker]?.dividends.length);
    const own = listing && data[listing.ticker];
    if (!own) continue;
    const payments = own.dividends.filter((d) => d.amount > 0 && d.date >= start && d.date <= last).sort((a, b) => a.date.localeCompare(b.date));
    if (!payments.some((p) => p.date >= first)) continue;
    const ops = sortOperations(operations.filter((o) => row.ledger.members.includes(o.ticker)));
    const free = new Set(ops.filter((o) => covers(o.type) && o.date >= start));
    const quote = listing.symbol ? quotes[listing.symbol] : undefined;
    const currency = quote?.currency ?? listing.currency;
    for (const p of payments) {
      const until = shiftDate(p.date, DUE_TO_DAYS);
      let holders = heldBefore(ops, p.date);
      // Primero los del mismo bróker, para que uno sin bróker quede para quien no tenga el suyo.
      for (const exact of [true, false]) {
        holders = holders.filter((h) => {
          const found = [...free].find((o) => {
            const b = brokerId(o.broker);
            return o.date >= p.date && o.date <= until && (b === h.id || (!exact && (!b || !h.id)));
          });
          if (found) free.delete(found);
          return !found;
        });
      }
      if (p.date < first) continue;
      const split = ops.findLast((o) => o.type === 'split' && o.date >= p.date);
      const scaled = !split || (!stale && !own.stale && split.date <= shiftDate(today, -SPLIT_SETTLED_DAYS));
      // Sin cotización no se sabe en qué unidad viene: el valor puede estar guardado en libras y el dividendo, en peniques.
      const unit = !!quote?.currency && !(Object.hasOwn(MINOR_CURRENCIES, currency) && !(p.amount >= (quote.price ?? Infinity) * MINOR_MIN_YIELD));
      for (const h of holders) {
        out.push({
          key: `${row.ticker}:${h.id}:${p.date}`, ticker: row.ticker, opTicker: h.last.ticker, name: row.name, broker: h.last.broker?.trim() || null,
          date: p.date, shares: h.shares, perShare: p.amount, currency, priced: scaled && unit,
        });
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name, 'es') || (a.broker ?? '').localeCompare(b.broker ?? '', 'es'));
}

/** Hay algún cobro en el registro. Quien no los apunta no quiere que se los recuerden. */
export const recordsDividends = (operations: readonly Pick<Operation, 'type'>[]) => operations.some((o) => covers(o.type));

/** Bruto en euros. `rate`: unidades de la divisa por 1 € el día ex; sin él no se calcula (el de hoy daría otra cifra). */
export function dueGross(d: Pick<DueDividend, 'shares' | 'perShare' | 'currency' | 'priced'>, rate: number | null | undefined): number | null {
  const r = d.currency === 'EUR' ? 1 : rate;
  return d.priced && r != null && r > 0 ? cents((d.shares * d.perShare) / r) : null;
}

/** Lo ocultado que aún puede salir: lo que ya ha dejado la ventana se quita. */
export const keepHidden = (keys: readonly string[], today: string) => keys.filter((k) => k.slice(-10) >= shiftDate(today, -DUE_TO_DAYS));

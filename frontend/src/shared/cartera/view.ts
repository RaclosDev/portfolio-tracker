/** Valoración de la cartera con los precios de hoy: lo que se ve en Resumen, En cartera y Cerradas. */
import type { Quote } from '../types.ts';
import type { Ledger, TickerLedger } from './ledger.ts';
import { cents } from './money.ts';
import type { Instrument } from './schemas.ts';

export interface CarteraRowBase {
  ticker: string;
  instrument: Instrument | null;
  quote: Quote | null;
  ledger: TickerLedger;
  name: string;
  sector: string | null;
  /** Divisa en la que cotiza. */
  currency: string;
  price: number | null;
  changePct: number | null;
  /** Unidades de la divisa por 1 €. */
  fxRate: number | null;
}

export interface HoldingRow extends CarteraRowBase {
  valueNative: number | null;
  valueEur: number | null;
  dayChangeEur: number | null;
  /** Plusvalía latente: valor − coste de las acciones que quedan. */
  unrealizedEur: number | null;
  unrealizedPct: number | null;
  /** Todo lo ganado con este valor desde la primera compra: ventas + cobros + latente. */
  historicEur: number | null;
  /** `historicEur` sobre todo lo invertido en el valor (`investedEur`): con ventas por medio, el coste de hoy no sirve de base. */
  historicPct: number | null;
  weight: number | null;
}

export interface ClosedRow extends CarteraRowBase {
  totalEur: number;
  /** `totalEur` sobre todo lo invertido en el valor (`investedEur`); null si no queda base (se fue entero por traspaso). */
  totalPct: number | null;
}

export interface CarteraSummary {
  valueEur: number;
  costEur: number;
  dayChangeEur: number;
  dayChangePct: number | null;
  unrealizedEur: number;
  realizedEur: number;
  dividendsEur: number;
  otherIncomeEur: number;
  incomeEur: number;
  totalEur: number;
  /** Posiciones abiertas sin precio o sin cambio de divisa: no suman en valor ni latente. */
  missing: string[];
  /** Rentabilidad anual (TIR) del dinero invertido, con el valor de hoy como si se vendiera. */
  xirr: number | null;
  /** Días desde el primer movimiento de dinero: con menos de un año, la TIR no se debe anualizar. */
  flowDays: number | null;
  /** Total invertido en compras desde el principio. */
  boughtEur: number;
  /** Informativo: posiciones que reúnen varios tickers con el mismo ISIN (un FIFO para todos). */
  sameIsin: { isin: string; ticker: string; tickers: string[] }[];
}

export interface CarteraValuation {
  open: HoldingRow[];
  closed: ClosedRow[];
  summary: CarteraSummary;
  bySector: { sector: string; valueEur: number }[];
}

const DAY = 86_400_000;

/** TIR anual de flujos con fecha (negativo = sale dinero). null si no converge o no hay signos distintos. */
export function xirr(flows: { date: string; amount: number }[]): number | null {
  const fl = flows.filter((f) => Math.abs(f.amount) > 0.005);
  if (!fl.some((f) => f.amount < 0) || !fl.some((f) => f.amount > 0)) return null;
  const t0 = Date.parse(fl.reduce((a, f) => (f.date < a ? f.date : a), fl[0]!.date));
  const years = fl.map((f) => (Date.parse(f.date) - t0) / DAY / 365);
  const npv = (r: number) => fl.reduce((s, f, i) => s + f.amount / (1 + r) ** years[i]!, 0);
  let lo = -0.99;
  let hi = 10;
  let fLo = npv(lo);
  if (fLo * npv(hi) > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-7) return mid;
    if (fLo * fMid < 0) hi = mid;
    else {
      lo = mid;
      fLo = fMid;
    }
  }
  return (lo + hi) / 2;
}

/** Momento del precio de una cotización (el más fiable que traiga). */
const quoteTime = (q: Quote) => Date.parse(q.priceTime ?? q.asOf ?? q.fetchedAt) || 0;

/**
 * Con qué valor se cotiza una posición que reúne varios tickers del mismo ISIN: el que tiene símbolo y
 * precio, mejor si no es un dato guardado de una consulta fallida y, a igualdad, el más reciente. Si
 * ninguno tiene precio, el del ticker canónico (para nombre, sector y divisa).
 */
export function pickListing(
  t: Pick<TickerLedger, 'ticker' | 'members'>,
  instruments: Map<string, Instrument>,
  quotes: Record<string, Quote>,
): { instrument: Instrument | null; quote: Quote | null } {
  const own = instruments.get(t.ticker) ?? null;
  const candidates = [...new Set([t.ticker, ...t.members])].flatMap((ticker) => {
    const instrument = instruments.get(ticker);
    const quote = instrument?.symbol ? quotes[instrument.symbol] : undefined;
    return instrument && quote?.price != null ? [{ instrument, quote }] : [];
  });
  candidates.sort((a, b) => Number(a.quote.stale) - Number(b.quote.stale) || quoteTime(b.quote) - quoteTime(a.quote)
    || Number(b.instrument === own) - Number(a.instrument === own));
  if (candidates[0]) return candidates[0];
  return { instrument: own, quote: own?.symbol ? (quotes[own.symbol] ?? null) : null };
}

export function valueCartera(args: {
  ledger: Ledger;
  instruments: Instrument[];
  /** Cotizaciones por símbolo de Yahoo. */
  quotes: Record<string, Quote>;
  /** Unidades de cada divisa por 1 €. */
  fx: Record<string, number>;
  today: string;
}): CarteraValuation {
  const { ledger, quotes, fx, today } = args;
  const inst = new Map(args.instruments.map((i) => [i.ticker, i]));

  const base = (t: TickerLedger): CarteraRowBase => {
    const { instrument, quote } = pickListing(t, inst, quotes);
    const currency = quote?.currency ?? instrument?.currency ?? 'EUR';
    return {
      ticker: t.ticker,
      instrument,
      quote,
      ledger: t,
      name: instrument?.name ?? quote?.name ?? t.ticker,
      sector: instrument?.sector ?? null,
      currency,
      price: quote?.price ?? null,
      changePct: quote?.changePct ?? null,
      fxRate: currency === 'EUR' ? 1 : (fx[currency] ?? null),
    };
  };

  const open: HoldingRow[] = [];
  const closed: ClosedRow[] = [];
  for (const t of ledger.tickers) {
    const b = base(t);
    if (t.shares > 0) {
      const valueNative = b.price != null ? t.shares * b.price : null;
      // Todo en céntimos, como se ve: el resultado de cada fila es su valor − su coste y los totales, la suma de las filas.
      const valueEur = valueNative != null && b.fxRate ? cents(valueNative / b.fxRate) : null;
      const prev = b.quote?.previousClose ?? (b.price != null && b.changePct != null ? b.price / (1 + b.changePct) : null);
      // Las acciones compradas hoy no tenían el cierre de ayer: su variación es valor actual − lo que costaron.
      const boughtToday = t.openLots.filter((l) => l.date === today && l.id > 0 && l.sharesBought > 0);
      const todayShares = boughtToday.reduce((s, l) => s + l.shares, 0);
      const dayChangeEur = b.price != null && prev != null && b.fxRate
        ? cents(((t.shares - todayShares) * (b.price - prev)) / b.fxRate
          + boughtToday.reduce((s, l) => s + (l.shares * b.price!) / b.fxRate! - l.costEur, 0))
        : null;
      const unrealizedEur = valueEur != null ? cents(valueEur - t.costEur) : null;
      const historicEur = unrealizedEur != null ? cents(unrealizedEur + t.realizedEur + t.dividendsEur + t.otherIncomeEur) : null;
      open.push({
        ...b,
        valueNative,
        valueEur,
        dayChangeEur,
        unrealizedEur,
        unrealizedPct: unrealizedEur != null && t.costEur > 0 ? unrealizedEur / t.costEur : null,
        historicEur,
        historicPct: historicEur != null && t.investedEur > 0 ? historicEur / t.investedEur : null,
        weight: null,
      });
    } else {
      const totalEur = cents(t.realizedEur + t.dividendsEur + t.otherIncomeEur);
      closed.push({ ...b, totalEur, totalPct: t.investedEur > 0 ? totalEur / t.investedEur : null });
    }
  }

  const valueEur = cents(open.reduce((s, r) => s + (r.valueEur ?? 0), ledger.inTransitEur));
  for (const r of open) r.weight = r.valueEur != null && valueEur ? r.valueEur / valueEur : null;
  const priced = open.filter((r) => r.valueEur != null);
  const costEur = cents(priced.reduce((s, r) => s + r.ledger.costEur, ledger.inTransitCostEur));
  const dayChangeEur = cents(open.reduce((s, r) => s + (r.dayChangeEur ?? 0), 0));
  // Base del % del día: valor de ayer solo de lo que tiene variación (sin traspasos en curso ni
  // valores sin cierre anterior, que si no rebajan el porcentaje).
  const dayBase = open.reduce((s, r) => (r.dayChangeEur != null && r.valueEur != null ? s + r.valueEur - r.dayChangeEur : s), 0);
  const unrealizedEur = cents(valueEur - costEur);
  const all = ledger.tickers;
  const realizedEur = cents(all.reduce((s, t) => s + t.realizedEur, 0));
  const dividendsEur = cents(all.reduce((s, t) => s + t.dividendsEur, 0));
  const otherIncomeEur = cents(all.reduce((s, t) => s + t.otherIncomeEur, 0));
  const missing = open.filter((r) => r.valueEur == null).map((r) => r.ticker);

  // TIR: compras (sale dinero), ventas y cobros (entra) y el valor de hoy.
  const flows = [...ledger.cashFlows];
  flows.push({ date: today, amount: valueEur });

  const sectors = new Map<string, number>();
  for (const r of priced) sectors.set(r.sector ?? 'Sin sector', (sectors.get(r.sector ?? 'Sin sector') ?? 0) + r.valueEur!);

  return {
    open,
    closed,
    summary: {
      valueEur,
      costEur,
      dayChangeEur,
      dayChangePct: dayBase > 0 ? dayChangeEur / dayBase : null,
      unrealizedEur,
      realizedEur,
      dividendsEur,
      otherIncomeEur,
      incomeEur: cents(dividendsEur + otherIncomeEur),
      totalEur: cents(unrealizedEur + realizedEur + dividendsEur + otherIncomeEur),
      missing,
      xirr: missing.length ? null : xirr(flows),
      flowDays: flows.length > 1 ? Math.round((Date.parse(today) - Math.min(...flows.map((f) => Date.parse(f.date)))) / DAY) : null,
      boughtEur: cents(all.reduce((s, t) => s + t.boughtEur, 0)),
      sameIsin: all.filter((t) => t.isin && t.members.length > 1).map((t) => ({ isin: t.isin!, ticker: t.ticker, tickers: t.members })),
    },
    bySector: [...sectors].map(([sector, v]) => ({ sector, valueEur: v })).sort((a, b) => b.valueEur - a.valueEur),
  };
}

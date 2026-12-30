/** Valoración de la cartera con los precios de hoy: lo que se ve en Resumen, En cartera y Cerradas. */
import { localToday, quoteSession } from '../calc.ts';
import type { Quote } from '../types.ts';
import type { Ledger, TickerLedger } from './ledger.ts';
import { cents } from './money.ts';
import type { Instrument } from './schemas.ts';

export interface CarteraRowBase {
  ticker: string;
  /** El valor (de los que reúne la posición) con cuya cotización se valora ahora; con dos bolsas cambia a lo largo del día. */
  instrument: Instrument | null;
  /** Todos los que reúne (mismo ISIN en varias bolsas), el canónico primero. */
  listings: Instrument[];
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
  /** Lo que ha salido de este fondo por traspaso y no ha entrado en el otro: vale su importe y no tiene precio. */
  inTransit?: boolean;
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
  /**
   * Traspasos en camino, uno por fondo de origen. Si el fondo salió entero, su fila lleva también sus ventas y cobros y
   * no está en `closed` hasta que el traspaso entre; si queda parte, eso sigue en `open` y aquí solo va lo que viaja.
   */
  transit: HoldingRow[];
  closed: ClosedRow[];
  summary: CarteraSummary;
  bySector: { sector: string; valueEur: number }[];
}

const DAY = 86_400_000;

/**
 * Fuera de este intervalo una rentabilidad no se enseña (−99 %…+1000 %): pasa cuando casi todo el dinero entró
 * hace unos días y un movimiento normal, llevado a un año, da una cifra que no dice nada.
 */
export const RETURN_SHOWN_MIN = -0.99;
export const RETURN_SHOWN_MAX = 10;
/** Tope del exponente al buscar la TIR: e^600 todavía cabe en un número. */
const MAX_LOG = 600;

/** Raíz de `f` entre `lo` y `hi` por bisección, o null si no cambia de signo en el intervalo. */
function bisect(f: (x: number) => number, lo: number, hi: number): number | null {
  let fLo = f(lo);
  const fHi = f(hi);
  if (!Number.isFinite(fLo) || !Number.isFinite(fHi) || fLo * fHi > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fMid = f(mid);
    if (Math.abs(fMid) < 1e-7) return mid;
    if (fLo * fMid < 0) hi = mid;
    else {
      lo = mid;
      fLo = fMid;
    }
  }
  return (lo + hi) / 2;
}

/**
 * TIR anual de flujos con fecha (negativo = sale dinero). null si no hay signos distintos o no tiene solución.
 *
 * Primero se busca entre −99 % y +1000 % anual, como siempre. Si ahí no está, se sigue buscando fuera: en
 * periodos cortos la TIR anualizada es enorme aunque la ganancia sea normal (+7 % en 10 días es un +1.081 % anual)
 * y con el intervalo fijo la rentabilidad salía vacía. Esa cifra anual no se enseña tal cual: ver `shownReturn`.
 */
export function xirr(flows: { date: string; amount: number }[]): number | null {
  const fl = flows.filter((f) => Math.abs(f.amount) > 0.005);
  if (!fl.some((f) => f.amount < 0) || !fl.some((f) => f.amount > 0)) return null;
  const t0 = Date.parse(fl.reduce((a, f) => (f.date < a ? f.date : a), fl[0]!.date));
  const years = fl.map((f) => (Date.parse(f.date) - t0) / DAY / 365);
  const npv = (r: number) => fl.reduce((s, f, i) => s + f.amount / (1 + r) ** years[i]!, 0);
  const inRange = bisect(npv, RETURN_SHOWN_MIN, RETURN_SHOWN_MAX);
  if (inRange != null) return inRange;
  // Fuera del intervalo, sobre x = ln(1 + TIR): cada paso dobla la distancia, primero hacia arriba y luego hacia abajo.
  const span = Math.max(...years);
  if (!(span > 0)) return null;
  const npvLog = (x: number) => fl.reduce((s, f, i) => s + f.amount * Math.exp(-x * years[i]!), 0);
  const limit = Math.min(MAX_LOG, MAX_LOG / span);
  let up = Math.log(1 + RETURN_SHOWN_MAX);
  let down = Math.log(1 + RETURN_SHOWN_MIN);
  while (up < limit || down > -limit) {
    const nextUp = Math.min(up * 2, limit);
    const nextDown = Math.max(down * 2, -limit);
    const x = (nextUp > up ? bisect(npvLog, up, nextUp) : null) ?? (nextDown < down ? bisect(npvLog, nextDown, down) : null);
    if (x != null) return Math.expm1(x);
    up = nextUp;
    down = nextDown;
  }
  return null;
}

/**
 * Lo que se enseña de una TIR anual según los días que abarcan sus flujos: con un año o más, la propia TIR; con
 * menos, la rentabilidad del periodo sin anualizar (llevar a un año lo ganado en unas semanas exagera). Si la cifra
 * se sale de −99 %…+1000 % no se enseña (null), como cuando la búsqueda se quedaba en ese intervalo.
 */
export function shownReturn(rate: number | null, days: number): { value: number | null; annual: boolean } {
  const annual = days >= 365;
  if (rate == null) return { value: null, annual };
  const value = annual ? rate : (1 + rate) ** (Math.max(days, 1) / 365) - 1;
  return { value: value >= RETURN_SHOWN_MIN && value <= RETURN_SHOWN_MAX ? value : null, annual };
}

/**
 * Cómo se llama lo que suman estas filas en el día: «Hoy» solo si todo es de la sesión de hoy; por la mañana, lo de
 * EE. UU. y los fondos aún es de otro día. Lo que no tiene variación no cuenta, y un precio sin fecha se toma por el de hoy.
 */
export function dayLabel(rows: readonly Pick<HoldingRow, 'quote' | 'dayChangeEur'>[], today = localToday()): 'Hoy' | 'Última sesión' {
  const moved = rows.filter((r) => r.dayChangeEur != null);
  return moved.length > 0 && moved.every((r) => (quoteSession(r.quote) ?? today) >= today) ? 'Hoy' : 'Última sesión';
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
      listings: [...new Set([t.ticker, ...t.members])].flatMap((m) => inst.get(m) ?? []),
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

  const moving = new Map<TickerLedger, { amountEur: number; costEur: number }>();
  for (const x of ledger.inTransit) {
    const t = ledger.byTicker.get(x.ticker);
    if (!t) continue;
    const m = moving.get(t);
    moving.set(t, { amountEur: (m?.amountEur ?? 0) + x.amountEur, costEur: (m?.costEur ?? 0) + x.costEur });
  }
  const transit = [...moving].map(([t, m]): HoldingRow => {
    const costEur = cents(m.costEur);
    const left = { ...t, shares: 0, costEur, openLots: [], sharesByBroker: {}, cycleStart: null };
    const own: TickerLedger = t.shares > 0
      ? { ...left, realizedEur: 0, dividendsEur: 0, otherIncomeEur: 0, incomeSinceOpenEur: 0, boughtEur: 0, investedEur: costEur }
      : { ...left, investedEur: cents(t.investedEur + costEur) };
    const valueEur = cents(m.amountEur);
    const unrealizedEur = cents(valueEur - costEur);
    const historicEur = cents(unrealizedEur + own.realizedEur + own.dividendsEur + own.otherIncomeEur);
    return {
      ...base(t), ledger: own, price: null, changePct: null, valueNative: null, valueEur, dayChangeEur: null, unrealizedEur,
      unrealizedPct: costEur > 0 ? unrealizedEur / costEur : null,
      historicEur,
      historicPct: own.investedEur > 0 ? historicEur / own.investedEur : null,
      weight: null,
      inTransit: true,
    };
  });

  const open: HoldingRow[] = [];
  const closed: ClosedRow[] = [];
  for (const t of ledger.tickers) {
    const b = base(t);
    if (t.shares > 0) {
      const valueNative = b.price != null ? t.shares * b.price : null;
      // Todo en céntimos, como se ve: el resultado de cada fila es su valor − su coste y los totales, la suma de las filas.
      const valueEur = valueNative != null && b.fxRate ? cents(valueNative / b.fxRate) : null;
      const prev = b.quote?.previousClose ?? (b.price != null && b.changePct != null ? b.price / (1 + b.changePct) : null);
      // La variación es la de la sesión del precio, que no siempre es hoy: el sábado, un festivo o antes de abrir sigue
      // siendo la del último cierre. Las acciones compradas en esa sesión no tenían el cierre anterior (su variación es
      // valor actual − lo que costaron) y las compradas después no la vivieron: no suman hasta que haya precio nuevo.
      // Los lotes de un traspaso (id negativo) llevan la fecha de la compra original y cuentan como siempre.
      const session = quoteSession(b.quote) ?? today;
      const recent = t.openLots.filter((l) => l.date >= session && l.id > 0 && l.sharesBought > 0);
      const recentShares = recent.reduce((s, l) => s + l.shares, 0);
      const dayChangeEur = b.price != null && prev != null && b.fxRate
        ? cents(((t.shares - recentShares) * (b.price - prev)) / b.fxRate
          + recent.reduce((s, l) => (l.date === session ? s + (l.shares * b.price!) / b.fxRate! - l.costEur : s), 0))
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
    } else if (!moving.has(t)) {
      const totalEur = cents(t.realizedEur + t.dividendsEur + t.otherIncomeEur);
      closed.push({ ...b, totalEur, totalPct: t.investedEur > 0 ? totalEur / t.investedEur : null });
    }
  }

  const valueEur = cents([...open, ...transit].reduce((s, r) => s + (r.valueEur ?? 0), 0));
  for (const r of [...open, ...transit]) r.weight = r.valueEur != null && valueEur ? r.valueEur / valueEur : null;
  const priced = open.filter((r) => r.valueEur != null);
  const costEur = cents([...priced, ...transit].reduce((s, r) => s + r.ledger.costEur, 0));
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
  const rate = missing.length ? null : xirr(flows);
  const flowDays = flows.length > 1 ? Math.round((Date.parse(today) - Math.min(...flows.map((f) => Date.parse(f.date)))) / DAY) : null;

  const sectors = new Map<string, number>();
  for (const r of priced) sectors.set(r.sector ?? 'Sin sector', (sectors.get(r.sector ?? 'Sin sector') ?? 0) + r.valueEur!);

  return {
    open,
    transit,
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
      // La TIR anual solo viaja si lo que se va a enseñar con ella (anual, o del periodo con menos de un año) tiene sentido.
      xirr: rate != null && shownReturn(rate, flowDays ?? 0).value != null ? rate : null,
      flowDays,
      boughtEur: cents(all.reduce((s, t) => s + t.boughtEur, 0)),
      sameIsin: all.filter((t) => t.isin && t.members.length > 1).map((t) => ({ isin: t.isin!, ticker: t.ticker, tickers: t.members })),
    },
    bySector: [...sectors].map(([sector, v]) => ({ sector, valueEur: v })).sort((a, b) => b.valueEur - a.valueEur),
  };
}

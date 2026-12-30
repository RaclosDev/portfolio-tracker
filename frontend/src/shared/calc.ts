import type { Bands, Settings } from './schemas.ts';
import type {
  AnalystTargets,
  Item,
  LevelStatus,
  LevelView,
  Quote,
  RowMetrics,
} from './types.ts';

const pct = (to: number, from: number) => (to - from) / from;

/**
 * Estado de un nivel de compra respecto al precio actual:
 * en zona (precio ≤ nivel) · muy cerca (≤ veryNear %) · cerca (≤ near %) · lejos (≤ far %) · muy lejos.
 */
export function levelStatus(level: number, price: number | null, bands: Bands): LevelStatus {
  if (price == null || price <= 0) return 'unknown';
  if (price <= level) return 'reached';
  const dist = -pct(level, price) * 100; // % que tiene que caer
  const near = Math.max(bands.near, bands.veryNear);
  if (dist <= bands.veryNear) return 'veryNear';
  if (dist <= near) return 'near';
  return dist <= Math.max(bands.far, near) ? 'far' : 'veryFar';
}

/**
 * Estado de un nivel de venta, en espejo del de compra: en zona cuando el precio sube hasta el nivel (precio ≥ nivel);
 * cerca o lejos según el % que le falta por subir, con los mismos tramos.
 */
export function sellLevelStatus(level: number, price: number | null, bands: Bands): LevelStatus {
  if (price == null || price <= 0) return 'unknown';
  if (price >= level) return 'reached';
  const dist = pct(level, price) * 100; // % que tiene que subir
  const near = Math.max(bands.near, bands.veryNear);
  if (dist <= bands.veryNear) return 'veryNear';
  if (dist <= near) return 'near';
  return dist <= Math.max(bands.far, near) ? 'far' : 'veryFar';
}

/** Mayor = más urgente. */
export const STATUS_RANK: Record<LevelStatus, number> = { reached: 5, veryNear: 4, near: 3, far: 2, veryFar: 1, unknown: 0 };

export function bestStatus(statuses: LevelStatus[]): LevelStatus {
  return statuses.reduce<LevelStatus>((a, s) => (STATUS_RANK[s] > STATUS_RANK[a] ? s : a), 'unknown');
}

/** Días naturales desde `today` hasta `until` (ambos AAAA-MM-DD). */
export function daysBetween(today: string, until: string): number {
  const toUtc = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  return Math.round((toUtc(until) - toUtc(today)) / 86_400_000);
}

export function localToday(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Día de la sesión a la que corresponde el precio (AAAA-MM-DD, hora local), o null si la fuente no lo dice.
 * Si es anterior a hoy, el precio y su variación son de un cierre anterior (fin de semana, festivo, fondo).
 */
export function quoteSession(q: { priceTime?: string; asOf?: string } | null | undefined): string | null {
  if (q?.priceTime && Number.isFinite(Date.parse(q.priceTime))) return localToday(new Date(q.priceTime));
  return q?.asOf?.slice(0, 10) ?? null;
}

/**
 * Acciones a comprar: siempre se redondea a la unidad superior (nunca por debajo del importe).
 * El margen evita que errores de coma flotante (200,0000000001) suban una acción de más.
 */
export function roundUpShares(exact: number): number {
  return Math.ceil(exact - 1e-9);
}

/** Lo que se compra en fracciones de unidad. */
export const isFractional = (quoteType: string | null | undefined) => quoteType === 'CRYPTOCURRENCY';

/**
 * Cantidad prevista: las criptomonedas se compran en fracciones (hasta ocho decimales, sin pasarse del importe); lo demás,
 * en acciones enteras.
 */
export const plannedShares = (exact: number, quoteType: string | null | undefined) =>
  (isFractional(quoteType) ? Math.floor(exact * 1e8 + 1e-6) / 1e8 : roundUpShares(exact));

/** Un índice o un cambio de divisa se siguen, pero no se compran. */
export const isBuyable = (quoteType: string | null | undefined) => quoteType !== 'INDEX' && quoteType !== 'CURRENCY';

type SellMetrics = Pick<RowMetrics, 'sellLevels' | 'sellStatus' | 'sellNearestDistancePct' | 'sellOrderDaysLeft' | 'sellOrderExpired'>;

/** La parte de venta de un valor: estado y distancia de cada precio de venta y lo que le queda a la orden. */
export function sellMetrics(
  item: Pick<Item, 'sellPrices' | 'sellOrderActive' | 'sellOrderUntil'>,
  price: number | null,
  bands: Bands,
  today: string,
): SellMetrics {
  // Los valores guardados antes de la venta llegan sin estos campos.
  const sellLevels: LevelView[] = (item.sellPrices ?? []).map((lp) => ({
    price: lp,
    distancePct: price ? pct(lp, price) : null,
    status: sellLevelStatus(lp, price, bands),
  }));
  const sellStatus = bestStatus(sellLevels.map((l) => l.status));
  const pending = sellLevels.filter((l) => l.distancePct != null && l.status !== 'reached');
  const sellOrderDaysLeft = item.sellOrderActive && item.sellOrderUntil ? daysBetween(today, item.sellOrderUntil) : null;
  return {
    sellLevels,
    sellStatus,
    sellNearestDistancePct: sellStatus === 'reached' ? 0 : pending.length ? Math.min(...pending.map((l) => l.distancePct!)) : null,
    sellOrderDaysLeft,
    sellOrderExpired: sellOrderDaysLeft != null && sellOrderDaysLeft < 0,
  };
}

export interface MetricsInput {
  item: Item;
  quote: Quote | null;
  targets: AnalystTargets | null;
  /** Unidades de la divisa del valor por 1 de divisa base (1 si coinciden). */
  fxRate: number | null;
  settings: Settings;
  today: string;
}

export function computeMetrics({ item, quote, targets, fxRate, settings, today }: MetricsInput): RowMetrics {
  const price = quote?.price ?? null;
  const levels: LevelView[] = item.buyPrices.map((lp) => ({
    price: lp,
    distancePct: price ? pct(lp, price) : null,
    status: levelStatus(lp, price, settings.bands),
  }));
  const status = bestStatus(levels.map((l) => l.status));
  const pending = levels.filter((l) => l.distancePct != null && l.status !== 'reached');
  const nearestDistancePct =
    status === 'reached' ? 0 : pending.length ? Math.max(...pending.map((l) => l.distancePct!)) : null;

  const investAmount = item.investAmount ?? settings.defaultInvest;
  // Una orden caducada ya no está en el banco: vale el primer precio de compra.
  const live = item.orderActive && !(item.orderUntil && item.orderUntil < today);
  const entryPrice = live && item.orderPrice ? item.orderPrice : (item.buyPrices[0] ?? null);
  const sharesCalc = entryPrice && fxRate && isBuyable(quote?.quoteType) ? (investAmount * fxRate) / entryPrice : null;
  const shares = item.sharesOverride ?? (sharesCalc != null ? plannedShares(sharesCalc, quote?.quoteType) : null);
  const netNative = shares != null && entryPrice ? shares * entryPrice : null;
  const netBase = netNative != null && fxRate ? netNative / fxRate : null;
  const diffBase =
    shares != null && entryPrice && price && fxRate ? (shares * (price - entryPrice)) / fxRate : null;

  const upsideBrokerPct = item.brokerTarget && price ? pct(item.brokerTarget, price) : null;
  const upsideConsensusPct = targets?.mean && price ? pct(targets.mean, price) : null;

  const orderDaysLeft = item.orderActive && item.orderUntil ? daysBetween(today, item.orderUntil) : null;

  return {
    levels,
    status,
    nearestDistancePct,
    fxRate,
    investAmount,
    sharesCalc,
    shares,
    entryPrice,
    netNative,
    netBase,
    diffBase,
    upsideBrokerPct,
    upsideConsensusPct,
    orderDaysLeft,
    orderExpired: orderDaysLeft != null && orderDaysLeft < 0,
    ...sellMetrics(item, price, settings.bands, today),
  };
}

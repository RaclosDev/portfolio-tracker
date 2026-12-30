import { localToday, type Item, type ItemPatch, type Settings } from '@/shared';

/** Un split de hace más es historia que se está apuntando ahora: los precios de Vigilar ya son los de hoy. */
const RECENT_DAYS = 90;

/** Pasa un precio a la escala nueva solo si así queda más cerca del de ahora; null si el split es antiguo. */
function scaler(ratio: number, now: number, date: string, today: string) {
  if (Date.parse(today) - Date.parse(date) > RECENT_DAYS * 86_400_000) return null;
  const far = (v: number) => Math.abs(Math.log(v / now));
  return (v: number) => {
    const next = Number((v / ratio).toPrecision(6));
    return far(next) < far(v) ? next : v;
  };
}

type PriceAlert = Settings['priceAlerts'][number];

/** Los avisos de precio fijo de ese valor que siguen en la escala de antes, con la misma regla (los de línea o indicador, no). */
export function alertsAfterSplit(alerts: readonly PriceAlert[], symbol: string, ratio: number, now: number, date: string, today = localToday()): { before: PriceAlert; after: PriceAlert }[] {
  const fix = scaler(ratio, now, date, today);
  if (!fix) return [];
  return alerts.filter((a) => a.symbol === symbol && (a.kind ?? 'price') === 'price' && fix(a.price) !== a.price)
    .map((a) => ({ before: a, after: { ...a, price: fix(a.price) } }));
}

/**
 * Precios de un valor de Vigilar tras un split (`ratio`: acciones nuevas por cada antigua), o null si no hay nada que
 * tocar. Cada uno se cambia solo si así queda más cerca del precio de ahora: el que ya se corrigió a mano se respeta.
 */
export function afterSplit(item: Item, ratio: number, now: number, date: string, today = localToday()): { patch: ItemPatch; before: ItemPatch } | null {
  const fix = scaler(ratio, now, date, today);
  if (!fix) return null;
  const one = (v: number | null | undefined) => (v == null ? null : fix(v));
  const before = {
    buyPrices: item.buyPrices, sellPrices: item.sellPrices ?? [], orderPrice: item.orderPrice ?? null,
    sellOrderPrice: item.sellOrderPrice ?? null, brokerTarget: item.brokerTarget ?? null,
  };
  const patch = {
    buyPrices: before.buyPrices.map(fix), sellPrices: before.sellPrices.map(fix), orderPrice: one(before.orderPrice),
    sellOrderPrice: one(before.sellOrderPrice), brokerTarget: one(before.brokerTarget),
  };
  if (JSON.stringify(patch) === JSON.stringify(before)) return null;
  // Las acciones puestas a mano van con los precios: si estos eran de antes, ellas también.
  const shares = item.sharesOverride;
  if (shares == null) return { patch, before };
  return { patch: { ...patch, sharesOverride: Math.max(1, Math.round(shares * ratio)) }, before: { ...before, sharesOverride: shares } };
}

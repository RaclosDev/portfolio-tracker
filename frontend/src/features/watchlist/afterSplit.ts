import { localToday, type Item, type ItemPatch } from '@/shared';

/** Un split de hace más es historia que se está apuntando ahora: los precios de Vigilar ya son los de hoy. */
const RECENT_DAYS = 90;

/**
 * Precios de un valor de Vigilar tras un split (`ratio`: acciones nuevas por cada antigua), o null si no hay nada que
 * tocar. Cada uno se cambia solo si así queda más cerca del precio de ahora: el que ya se corrigió a mano se respeta.
 */
export function afterSplit(item: Item, ratio: number, now: number, date: string, today = localToday()): { patch: ItemPatch; before: ItemPatch } | null {
  if (Date.parse(today) - Date.parse(date) > RECENT_DAYS * 86_400_000) return null;
  const far = (v: number) => Math.abs(Math.log(v / now));
  const fix = (v: number) => {
    const next = Number((v / ratio).toPrecision(6));
    return far(next) < far(v) ? next : v;
  };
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

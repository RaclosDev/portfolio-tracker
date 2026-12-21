import { localToday, type Item, type OperationInput } from '@/shared';
import { levelDone } from '../../lib/levels.ts';

/** Una operación de hace más días es historia que se está apuntando ahora: no cambia los precios de hoy. */
const RECENT_DAYS = 7;

/** Los precios y la orden de un lado, para saber si dos listas tienen lo mismo puesto. */
const sideKey = (i: Item, side: 'buy' | 'sell') =>
  JSON.stringify(side === 'sell'
    ? [i.sellPrices ?? [], !!i.sellOrderActive, i.sellOrderActive ? i.sellOrderPrice : null]
    : [i.buyPrices, i.orderActive, i.orderActive ? i.orderPrice : null]);

/**
 * Los valores de Vigilar cuyos precios (o cuya orden) ha cumplido una compra o una venta recién apuntada, para ofrecer
 * ponerlos al día. Un valor puede estar en varias listas: las que tienen lo mismo puesto van juntas (una sola pregunta).
 */
export function afterTrade(
  items: Item[],
  symbol: string | null,
  op: Pick<OperationInput, 'type' | 'date' | 'price'>,
  today = localToday(),
): Item[][] {
  const { type: side, price } = op;
  if (!symbol || price == null || (side !== 'buy' && side !== 'sell')) return [];
  if (Date.parse(today) - Date.parse(op.date) > RECENT_DAYS * 86_400_000) return [];
  const key = symbol.toUpperCase();
  const groups = new Map<string, Item[]>();
  for (const i of items) {
    if (i.symbol.toUpperCase() !== key) continue;
    const [levels, active, order] = side === 'sell' ? [i.sellPrices ?? [], i.sellOrderActive, i.sellOrderPrice] : [i.buyPrices, i.orderActive, i.orderPrice];
    if (!levels.some((l) => levelDone(l, price, side)) && !(active && order != null && levelDone(order, price, side))) continue;
    groups.set(sideKey(i, side), [...(groups.get(sideKey(i, side)) ?? []), i]);
  }
  return [...groups.values()];
}

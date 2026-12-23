import type { WatchlistRow } from '@/shared';

/** Qué precios se miran en la lista: todos, solo los de compra o solo los de venta. */
export type Side = 'all' | 'buy' | 'sell';

export const hasBuys = (r: WatchlistRow) => r.metrics.levels.length > 0 || r.item.orderActive;
export const hasSells = (r: WatchlistRow) => (r.metrics.sellLevels?.length ?? 0) > 0 || !!r.item.sellOrderActive;
export const filterSide = (side: Side) => (r: WatchlistRow) => (side === 'buy' ? hasBuys(r) : side === 'sell' ? hasSells(r) : true);

/** Las órdenes del lado que se mira han caducado todas: siguen apuntadas, pero ya no están en el banco. */
export const orderExpired = ({ item, metrics }: Pick<WatchlistRow, 'item' | 'metrics'>, side: Side) =>
  !((side !== 'sell' && item.orderActive && !metrics.orderExpired) || (side !== 'buy' && item.sellOrderActive && !metrics.sellOrderExpired));

/** Si tiene puesta en el banco una orden del lado que se mira. */
export const hasOrder = ({ item }: Pick<WatchlistRow, 'item'>, side: Side) =>
  (side !== 'sell' && item.orderActive) || (side !== 'buy' && !!item.sellOrderActive);

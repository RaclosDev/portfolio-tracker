import type { RowMetrics } from '@/shared';
import type { Side } from './side.ts';

export type SortDir = 'asc' | 'desc';
export interface Sort { id: string; dir: SortDir }

/** Orden de la lista mientras no se elija otro: lo más cerca de uno de tus precios (de compra o de venta), arriba. */
export const DEFAULT_SORT: Sort = { id: 'near', dir: 'desc' };

/**
 * Lo que le falta a la cotización para llegar al precio más cercano, de compra o de venta: 0 si ya está en zona y
 * negativo si le falta (−0,05 = un 5 %). Null sin ningún precio puesto o sin cotización. Mirando solo compras o solo
 * ventas, cuentan solo esos precios.
 */
export function nearestGap(m: Pick<RowMetrics, 'nearestDistancePct' | 'sellNearestDistancePct'>, view: Side = 'all'): number | null {
  const gaps = [view === 'sell' ? null : m.nearestDistancePct, view === 'buy' ? null : m.sellNearestDistancePct].filter((v): v is number => v != null).map((v) => -Math.abs(v) || 0);
  return gaps.length ? Math.max(...gaps) : null;
}

/** El orden guardado en la cuenta, con los nombres de antes («map» era la columna del mapa de precios, ya quitada). */
export function savedSort(saved: { id?: string; dir?: SortDir }): Sort {
  const id = saved.id === 'quotePrice' ? 'price' : saved.id === 'map' ? DEFAULT_SORT.id : saved.id;
  return { ...DEFAULT_SORT, ...saved, id: id ?? DEFAULT_SORT.id };
}

/**
 * Al pulsar el título de una columna: primero su orden natural (los nombres de la A a la Z, las órdenes por la que
 * caduca antes y las cifras de mayor a menor), después el contrario y a la tercera se vuelve al orden de siempre, que no tiene columna propia que pulsar.
 */
export function nextSort(sort: Sort, id: string): Sort {
  const first: SortDir = id === 'name' || id === 'order' ? 'asc' : 'desc';
  if (sort.id !== id) return { id, dir: first };
  const flipped: SortDir = sort.dir === 'asc' ? 'desc' : 'asc';
  return flipped === first ? DEFAULT_SORT : { id, dir: flipped };
}

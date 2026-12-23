import type { Instrument, Item, Quote } from '@/shared';

/** Lista de Vigilar donde se guardan los precios de venta de lo que tienes y no estaba en ninguna. */
export const HELD_LIST = 'En cartera';

export const hasSell = (i: Item) => !!i.sellPrices?.length || !!i.sellOrderActive;

/**
 * El valor de Vigilar de una posición de la cartera, por su símbolo de cotización (el mismo valor en otra bolsa cotiza
 * a otro precio y en otra divisa: no vale). Si está en varias listas, el que tenga precios de venta.
 */
export function watchItemOf(items: Item[] | undefined, symbol: string | null | undefined): Item | undefined {
  if (!symbol || !items) return undefined;
  const key = symbol.toUpperCase();
  const same = items.filter((i) => i.symbol.toUpperCase() === key);
  return same.find(hasSell) ?? same[0];
}

/** Dónde se vende una posición: el símbolo de sus precios de venta, con el precio y la divisa de esa bolsa. */
export interface SellListing {
  symbol: string;
  isin: string | null;
  item: Item | undefined;
  price: number | null;
  stale: boolean;
  currency: string;
}

/**
 * Con el mismo ISIN en dos bolsas, la posición se valora con la que ha cotizado la última, pero un precio de venta es de
 * una sola: la que ya lo tenga puesto, la que esté en alguna lista o la principal. Siempre la misma, a cualquier hora.
 */
export function sellListing(listings: Instrument[], items: Item[] | undefined, quotes: Record<string, Quote>): SellListing | null {
  const own = listings.flatMap((i) => (i.symbol ? [{ instrument: i, symbol: i.symbol, item: watchItemOf(items, i.symbol) }] : []));
  const at = own.find((o) => o.item && hasSell(o.item)) ?? own.find((o) => o.item) ?? own[0];
  if (!at) return null;
  const quote = quotes[at.symbol];
  return { symbol: at.symbol, isin: at.instrument.isin ?? quote?.isin ?? null, item: at.item, price: quote?.price ?? null, stale: quote?.stale ?? false, currency: quote?.currency ?? at.instrument.currency };
}

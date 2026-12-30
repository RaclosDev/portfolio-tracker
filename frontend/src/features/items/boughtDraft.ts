import { brokerShares, NO_BROKER, displayTicker, localToday, type HoldingRow, type Quote, type TickerLedger, type WatchlistRow } from '@/shared';
import type { OperationDraft } from '../cartera/OperationDialog.tsx';

/** De la fila, lo que hace falta para cada borrador: una orden tocada no trae más. */
type Part<I extends keyof WatchlistRow['item'], Q extends keyof Quote, M extends keyof WatchlistRow['metrics']> = {
  item: Pick<WatchlistRow['item'], I>; quote: Partial<Pick<Quote, Q>> | null; metrics: Pick<WatchlistRow['metrics'], M>;
};
type BoughtRow = Part<'symbol' | 'ticker' | 'isin' | 'name', 'isin' | 'currency', 'shares' | 'entryPrice'>;
type SoldRow = Part<'symbol' | 'isin' | 'sellOrderActive' | 'sellOrderPrice', 'price' | 'currency', 'sellOrderExpired'>;

/** «Lo he comprado»: el alta en la cartera con la compra prevista (acciones y precio de entrada) y fecha de hoy. */
export function boughtDraft(row: BoughtRow, isin?: string | null): OperationDraft {
  const { item, metrics } = row;
  return {
    type: 'buy',
    ticker: displayTicker(item),
    symbol: item.symbol,
    isin: item.isin ?? isin ?? row.quote?.isin ?? null,
    name: item.name,
    shares: metrics.shares ?? undefined,
    price: metrics.entryPrice ?? undefined,
    priceCurrency: row.quote?.currency ?? undefined,
    date: localToday(),
  };
}

const sameSymbol = (a: string | null | undefined, b: string) => a?.toUpperCase() === b.toUpperCase();

/** El bróker donde tienes más acciones y cuántas hay en él (null: sin bróker apuntado). */
export function mainBroker(t: Pick<TickerLedger, 'shares' | 'sharesByBroker'>): { broker: string | null; shares: number } {
  const [name, shares] = brokerShares(t).sort((a, b) => b[1] - a[1])[0] ?? [NO_BROKER, t.shares];
  return { broker: name === NO_BROKER ? null : name, shares: Math.min(shares, t.shares) };
}

/** El valor de la cartera: el de la bolsa de la fila si lo tienes en ella (mismo ISIN en dos bolsas) y, si no, el que tengas. */
function heldDraft(row: { item: Pick<WatchlistRow['item'], 'symbol' | 'isin'> }, h: HoldingRow): OperationDraft {
  const own = h.listings.find((i) => sameSymbol(i.symbol, row.item.symbol)) ?? h.instrument;
  return {
    ticker: own?.ticker ?? h.ticker,
    symbol: own?.symbol ?? row.item.symbol,
    isin: own?.isin ?? row.item.isin ?? null,
    name: h.name,
    currency: own?.currency ?? h.currency,
    date: localToday(),
    broker: mainBroker(h.ledger).broker,
  };
}

/**
 * «Lo he vendido»: la venta de lo que tienes en tu bróker principal (una venta es de un solo bróker), al precio de tu
 * orden de venta si sigue en vigor o, sin ella, al de ahora. Si lo tienes solo en otra bolsa (mismo ISIN), el precio de
 * esta no vale y se deja por escribir.
 */
export function soldDraft(row: SoldRow, h: HoldingRow): OperationDraft {
  const { item, quote, metrics } = row;
  const draft = heldDraft(row, h);
  const order = item.sellOrderActive && !metrics.sellOrderExpired ? item.sellOrderPrice : null;
  const price = order || quote?.price;
  return { ...draft, type: 'sell', priceIsLive: !order, shares: mainBroker(h.ledger).shares, price: sameSymbol(draft.symbol, item.symbol) ? (price ?? undefined) : undefined, priceCurrency: quote?.currency ?? undefined };
}

/** «Cobro»: el dividendo de un valor que tienes, con el importe por escribir. */
export const incomeDraft = (row: WatchlistRow, h: HoldingRow): OperationDraft => ({ ...heldDraft(row, h), type: 'dividend' });

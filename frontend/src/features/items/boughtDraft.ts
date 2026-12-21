import { NO_BROKER, displayTicker, localToday, type HoldingRow, type WatchlistRow } from '@/shared';
import type { OperationDraft } from '../cartera/OperationDialog.tsx';

/** «Lo he comprado»: el alta en la cartera con la compra prevista (acciones y precio de entrada) y fecha de hoy. */
export function boughtDraft(row: WatchlistRow, isin?: string | null): OperationDraft {
  const { item, metrics } = row;
  return {
    type: 'buy',
    ticker: displayTicker(item),
    symbol: item.symbol,
    isin: item.isin ?? isin ?? row.quote?.isin ?? null,
    name: item.name,
    shares: metrics.shares ?? undefined,
    price: metrics.entryPrice ?? undefined,
    date: localToday(),
  };
}

const sameSymbol = (a: string | null | undefined, b: string) => a?.toUpperCase() === b.toUpperCase();

/** El bróker donde tienes más acciones y cuántas hay en él (null: sin bróker apuntado). */
function mainBroker(h: HoldingRow): { broker: string | null; shares: number } {
  const [name, shares] = Object.entries(h.ledger.sharesByBroker).sort((a, b) => b[1] - a[1])[0] ?? [NO_BROKER, h.ledger.shares];
  return { broker: name === NO_BROKER ? null : name, shares: Math.min(shares, h.ledger.shares) };
}

/** El valor de la cartera: el de la bolsa de la fila si lo tienes en ella (mismo ISIN en dos bolsas) y, si no, el que tengas. */
function heldDraft(row: WatchlistRow, h: HoldingRow): OperationDraft {
  const own = h.listings.find((i) => sameSymbol(i.symbol, row.item.symbol)) ?? h.instrument;
  return {
    ticker: own?.ticker ?? h.ticker,
    symbol: own?.symbol ?? row.item.symbol,
    isin: own?.isin ?? row.item.isin ?? null,
    name: h.name,
    currency: own?.currency ?? h.currency,
    date: localToday(),
    broker: mainBroker(h).broker,
  };
}

/**
 * «Lo he vendido»: la venta de lo que tienes en tu bróker principal (una venta es de un solo bróker), al precio de tu
 * orden de venta si sigue en vigor o, sin ella, al de ahora. Si lo tienes solo en otra bolsa (mismo ISIN), el precio de
 * esta no vale y se deja por escribir.
 */
export function soldDraft(row: WatchlistRow, h: HoldingRow): OperationDraft {
  const { item, quote, metrics } = row;
  const draft = heldDraft(row, h);
  const price = item.sellOrderActive && item.sellOrderPrice && !metrics.sellOrderExpired ? item.sellOrderPrice : quote?.price;
  return { ...draft, type: 'sell', shares: mainBroker(h).shares, price: sameSymbol(draft.symbol, item.symbol) ? (price ?? undefined) : undefined };
}

/** «Cobro»: el dividendo de un valor que tienes, con el importe por escribir. */
export const incomeDraft = (row: WatchlistRow, h: HoldingRow): OperationDraft => ({ ...heldDraft(row, h), type: 'dividend' });

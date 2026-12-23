import { tickerFromSymbol, type Instrument } from '@/shared';

/**
 * Ticker para un valor nuevo: el corto de su cotización (SAN.MC → SAN) o, si ya lo usa otro valor, el símbolo entero.
 * Los de Estados Unidos no llevan bolsa en el símbolo (IAG) y chocarían igual: se les pone.
 */
export function proposeTicker(symbol: string, instruments: Pick<Instrument, 'ticker'>[]): string {
  const short = tickerFromSymbol(symbol).slice(0, 32);
  const free = (t: string) => !instruments.some((i) => i.ticker.toUpperCase() === t.toUpperCase());
  const base = symbol.slice(0, 28);
  return [short, symbol.slice(0, 32), `${base}.US`].find(free) ?? Array.from({ length: 99 }, (_, i) => `${base}-${i + 2}`).find(free) ?? short;
}

/**
 * El valor de la cartera al que va un borrador con cotización: el que tenga ese símbolo o ese ISIN. El mismo ticker no
 * basta: IAG es International Airlines en Madrid e IAMGOLD en Nueva York, y la compra acababa en la otra empresa. Solo
 * vale si ese valor no tiene cotización puesta ni un ISIN distinto.
 */
export function draftInstrument<T extends Pick<Instrument, 'ticker' | 'symbol' | 'isin'>>(
  draft: { symbol: string; ticker?: string; isin?: string | null }, instruments: readonly T[],
): T | undefined {
  const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toUpperCase() === b.trim().toUpperCase();
  return instruments.find((i) => same(i.symbol, draft.symbol))
    ?? instruments.find((i) => same(i.ticker, draft.ticker) && (same(i.isin, draft.isin) || (!i.symbol && !(i.isin && draft.isin))));
}

/** El ticker del borrador o, si ya es de otro valor, uno libre. */
export const freeTicker = (ticker: string | undefined, symbol: string, instruments: Pick<Instrument, 'ticker'>[]): string =>
  (ticker && !instruments.some((i) => i.ticker === ticker.trim().toUpperCase()) ? ticker : proposeTicker(symbol, instruments));

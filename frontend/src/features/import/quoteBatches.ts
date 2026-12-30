import type { Listing, Quote } from '@/shared';
import { symbolBatches } from '../../lib/symbolBatches.ts';

/** Lo que admite el servidor en una petición de cotizaciones: 300 símbolos y 4.000 caracteres. */
const MAX_SYMBOLS = 300;
const MAX_CHARS = 4000;
/** Lo más largo que puede ser un símbolo: un texto en su columna haría fallar la tanda entera. */
const MAX_SYMBOL = 32;

/**
 * Cotizaciones de una lista larga, una tanda detrás de otra. Lo encontrado se guarda: corregir un ticker o reintentar
 * tras un fallo pide solo lo que falta.
 */
export function quoteLoader(fetchQuotes: (symbols: string[]) => Promise<Quote[]>) {
  const found = new Map<string, Quote>();
  return async (symbols: string[]): Promise<Quote[]> => {
    for (const batch of symbolBatches(symbols.filter((s) => s.length <= MAX_SYMBOL && !found.has(s)), MAX_SYMBOLS, MAX_CHARS)) {
      for (const q of await fetchQuotes(batch)) found.set(q.symbol, q);
    }
    return symbols.flatMap((s) => found.get(s) ?? []);
  };
}

/** Bolsas que se piden a la vez: cada ISIN pregunta a varias fuentes. */
const AT_ONCE = 4;

/** Las bolsas de cada ISIN, como al añadir un valor. Lo encontrado se guarda: un reintento pide solo lo que falta. */
export function listingLoader(fetchListings: (isin: string) => Promise<Listing[]>) {
  const found = new Map<string, Listing[]>();
  return async (isins: string[]): Promise<ReadonlyMap<string, Listing[]>> => {
    const missing = isins.filter((isin) => !found.has(isin));
    for (let i = 0; i < missing.length; i += AT_ONCE) {
      await Promise.all(missing.slice(i, i + AT_ONCE).map(async (isin) => found.set(isin, await fetchListings(isin))));
    }
    return new Map(isins.map((isin) => [isin, found.get(isin)!]));
  };
}

/** Los símbolos a probar para un ISIN: el de la bolsa elegida o, si no cotiza en ella, el primero que no sea solo de otra fuente («FT:…»). */
export function isinCandidates(isin: string, listings: readonly Listing[], suffix: string): string[] {
  const at = (suffix && listings.find((l) => l.symbol.endsWith(suffix))) || listings.find((l) => !l.symbol.includes(':')) || listings[0];
  return [...new Set([at?.symbol ?? isin, isin])];
}

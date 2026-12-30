import type { Quote } from '@/shared';
import { symbolBatches } from '../../lib/symbolBatches.ts';

/** Lo que admite el servidor en una petición de cotizaciones: 300 símbolos y 4.000 caracteres. */
const MAX_SYMBOLS = 300;
const MAX_CHARS = 4000;

/**
 * Cotizaciones de una lista larga, una tanda detrás de otra. Lo encontrado se guarda: corregir un ticker o reintentar
 * tras un fallo pide solo lo que falta.
 */
export function quoteLoader(fetchQuotes: (symbols: string[]) => Promise<Quote[]>) {
  const found = new Map<string, Quote>();
  return async (symbols: string[]): Promise<Quote[]> => {
    for (const batch of symbolBatches(symbols.filter((s) => !found.has(s)), MAX_SYMBOLS, MAX_CHARS)) {
      for (const q of await fetchQuotes(batch)) found.set(q.symbol, q);
    }
    return symbols.flatMap((s) => found.get(s) ?? []);
  };
}

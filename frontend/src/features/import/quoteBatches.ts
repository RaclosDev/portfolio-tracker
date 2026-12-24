import type { Quote } from '@/shared';

/** Lo que admite el servidor en una petición de cotizaciones: 300 símbolos y 4.000 caracteres. */
const MAX_SYMBOLS = 300;
const MAX_CHARS = 4000;

export function symbolBatches(symbols: string[]): string[][] {
  const out: string[][] = [];
  let chars = 0;
  for (const s of symbols) {
    const last = out.at(-1);
    if (last && last.length < MAX_SYMBOLS && chars + 1 + s.length <= MAX_CHARS) {
      last.push(s);
      chars += 1 + s.length;
    } else {
      out.push([s]);
      chars = s.length;
    }
  }
  return out;
}

/**
 * Cotizaciones de una lista larga, una tanda detrás de otra. Lo encontrado se guarda: corregir un ticker o reintentar
 * tras un fallo pide solo lo que falta.
 */
export function quoteLoader(fetchQuotes: (symbols: string[]) => Promise<Quote[]>) {
  const found = new Map<string, Quote>();
  return async (symbols: string[]): Promise<Quote[]> => {
    for (const batch of symbolBatches(symbols.filter((s) => !found.has(s)))) {
      for (const q of await fetchQuotes(batch)) found.set(q.symbol, q);
    }
    return symbols.flatMap((s) => found.get(s) ?? []);
  };
}

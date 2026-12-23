import type { SymbolSearchResult } from '@/shared';
import { shortCompany } from '../../lib/companyName.ts';
import { fold } from '../../lib/fold.ts';
import type { Company } from './groupResults.ts';

const MAX = 4;

/** Valores que ya tienes o sigues y que empiezan por lo escrito (ticker, alguna palabra del nombre o ISIN): salen sin esperar al servidor. */
export function myMatches(typed: string, mine: SymbolSearchResult[]): SymbolSearchResult[] {
  const q = fold(typed.trim());
  if (q.length < 2) return [];
  const rank = (r: SymbolSearchResult) => {
    const symbol = fold(r.symbol);
    if (symbol === q || symbol.replace(/\..*$/, '') === q) return 0;
    if (q.length < 3) return -1; // con dos letras puede ser el ticker entero de otro
    if (symbol.startsWith(q) || r.isin?.toLowerCase() === q) return 1;
    const name = fold(shortCompany(r.name));
    if (name.startsWith(q)) return 2;
    return name.split(/[^\p{L}\p{N}]+/u).some((word, i, all) => all.slice(i).join(' ').startsWith(q)) ? 3 : -1;
  };
  const seen = new Set<string>();
  return mine
    .map((r) => ({ r, n: rank(r) }))
    .filter(({ r, n }) => n >= 0 && !seen.has(r.symbol) && !!seen.add(r.symbol))
    .sort((a, b) => a.n - b.n)
    .slice(0, MAX)
    .map(({ r }) => r);
}

/** La empresa encontrada que corresponde a uno tuyo: no se repite en la lista, su fila ofrece las demás bolsas. */
export const companyOf = (r: SymbolSearchResult, companies: Company[], listed: (isin: string) => string[]) =>
  companies.find((c) => c.tickers.some((t) => t.symbol === r.symbol)
    || (!!c.product && (c.product.isin === r.isin || listed(c.product.isin).includes(r.symbol))));

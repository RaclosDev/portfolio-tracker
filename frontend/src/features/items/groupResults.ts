import type { InstrumentHit, SymbolSearchResult } from '@/shared';
import { shortCompany } from '../../lib/companyName.ts';
import { fold } from '../../lib/fold.ts';

/** Una empresa (o fondo) en el buscador, con todo lo que se ha encontrado de ella. */
export interface Company {
  key: string;
  name: string;
  type: string | null;
  product: InstrumentHit | null;
  tickers: SymbolSearchResult[];
  /** Se elige sin pasar por las bolsas: el ticker que se ha escrito, o el único que hay. */
  direct: SymbolSearchResult | null;
}

const nameKey = (name: string) => fold(shortCompany(name)).replace(/[^\p{L}\p{N}]/gu, '');
const base = (symbol: string) => symbol.replace(/\..*$/, '').toUpperCase();

/**
 * Junta los productos (por ISIN) y los tickers en una fila por empresa. Un ticker es de un producto si coincide el
 * ISIN, si está entre sus bolsas ya cargadas (`listed`) o si se llaman igual; con dos productos del mismo nombre
 * (clases de un fondo) el nombre no decide y el ticker va aparte.
 */
export function groupResults(q: string, tickers: SymbolSearchResult[], products: InstrumentHit[], listed: (isin: string) => string[]): Company[] {
  const typed = q.trim().toUpperCase();
  const companies: Company[] = products.map((p) => ({ key: `p:${p.isin}`, name: p.name, type: p.type, product: p, tickers: [], direct: null }));
  for (const t of tickers) {
    const named = companies.filter((c) => nameKey(c.name) === nameKey(t.name));
    const own = companies.find((c) => c.product && (c.product.isin === t.isin || listed(c.product.isin).includes(t.symbol)))
      ?? (named.length === 1 && !(t.isin && named[0]!.product) ? named[0] : undefined);
    if (own) own.tickers.push(t);
    else companies.push({ key: `t:${t.symbol}`, name: t.name, type: t.type, product: null, tickers: [t], direct: null });
  }
  const exact = tickers.filter((t) => t.symbol.toUpperCase() === typed || base(t.symbol) === typed);
  for (const c of companies) c.direct = exact.find((t) => c.tickers.includes(t)) ?? (!c.product && c.tickers.length === 1 ? c.tickers[0]! : null);
  // Lo escrito tal cual (AAPL, SAN.MC) va primero, en el orden en que lo da el servidor.
  const rank = (c: Company) => { const i = exact.findIndex((t) => c.tickers.includes(t)); return i < 0 ? exact.length : i; };
  return companies.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map(({ c }) => c);
}

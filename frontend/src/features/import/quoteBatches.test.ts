import type { Listing, Quote } from '@/shared';
import { describe, expect, it, vi } from 'vitest';
import { symbolBatches } from '../../lib/symbolBatches.ts';
import { isinCandidates, listingLoader, quoteLoader } from './quoteBatches.ts';

const names = (n: number, length = 6) => Array.from({ length: n }, (_, i) => String(i).padStart(length, 'A'));

describe('cotizaciones por tandas', () => {
  it('ninguna pasa de 300 símbolos ni de 4.000 caracteres, y no se pierde ninguno', () => {
    for (const symbols of [names(1), names(300), names(1000), names(700, 32)]) {
      const batches = symbolBatches(symbols, 300, 4000);
      expect(batches.flat()).toEqual(symbols);
      for (const b of batches) {
        expect(b.length).toBeLessThanOrEqual(300);
        expect(b.join(',').length).toBeLessThanOrEqual(4000);
      }
    }
    expect(symbolBatches([], 300, 4000)).toEqual([]);
  });

  it('un texto largo en la columna del ticker no se pide: haría fallar la tanda entera (496)', async () => {
    const fetchQuotes = vi.fn((s: string[]) => Promise.resolve(s.map((symbol) => ({ symbol }) as Quote)));
    expect(await quoteLoader(fetchQuotes)(['SAN.MC', 'x'.repeat(33), 'x'.repeat(5000), 'y'.repeat(32)])).toHaveLength(2);
    expect(fetchQuotes.mock.calls).toEqual([[['SAN.MC', 'y'.repeat(32)]]]);
  });

  it('tras un fallo, el reintento pide solo lo que falta', async () => {
    const fetchQuotes = vi.fn((s: string[]) => Promise.resolve(s.map((symbol) => ({ symbol }) as Quote)));
    const load = quoteLoader(fetchQuotes);
    const symbols = names(600);
    fetchQuotes.mockImplementationOnce((s) => Promise.resolve(s.map((symbol) => ({ symbol }) as Quote))).mockRejectedValueOnce(new Error('503'));
    await expect(load(symbols)).rejects.toThrow('503');
    expect((await load(symbols)).map((q) => q.symbol)).toEqual(symbols);
    expect(fetchQuotes.mock.calls.map(([s]) => s.length)).toEqual([300, 300, 300]);
  });
});

describe('un ISIN del archivo', () => {
  const ISIN = 'ES0113900J37';
  const at = (...symbols: string[]) => symbols.map((symbol) => ({ symbol }) as Listing);
  it('es el valor de la bolsa elegida y, si no cotiza en ella, el de su primera bolsa', () => {
    const cases: [string, Listing[], string][] = [
      ['.MC', at('SAN', 'SAN.MC'), 'SAN.MC'],
      ['.MC', at('FT:AAPL:NSQ:USD', 'AAPL', 'APC.DE'), 'AAPL'],
      ['.DE', at('AAPL', 'APC.DE'), 'APC.DE'],
      ['', at('SAN.MC', 'SAN'), 'SAN.MC'],
      ['.MC', at('XETRA:US0378331005'), 'XETRA:US0378331005'],
    ];
    for (const [suffix, listings, symbol] of cases) expect(isinCandidates(ISIN, listings, suffix)).toEqual([symbol, ISIN]);
    // Un fondo no tiene otro símbolo que el ISIN.
    expect(isinCandidates(ISIN, at(ISIN), '.MC')).toEqual([ISIN]);
    expect(isinCandidates(ISIN, [], '.MC')).toEqual([ISIN]);
  });

  it('se piden de cuatro en cuatro, y tras un fallo solo lo que falta', async () => {
    let now = 0, most = 0;
    const fetchListings = vi.fn(async (isin: string) => {
      most = Math.max(most, ++now);
      await Promise.resolve();
      now--;
      if (isin === 'I5' && fetchListings.mock.calls.filter(([i]) => i === 'I5').length === 1) throw new Error('503');
      return at(isin);
    });
    const load = listingLoader(fetchListings);
    const isins = Array.from({ length: 10 }, (_, i) => `I${i}`);
    await expect(load(isins)).rejects.toThrow('503');
    expect([...(await load(isins)).keys()]).toEqual(isins);
    expect(most).toBe(4);
    expect(fetchListings).toHaveBeenCalledTimes(11);
  });
});

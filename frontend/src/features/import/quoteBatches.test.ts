import type { Quote } from '@/shared';
import { describe, expect, it, vi } from 'vitest';
import { quoteLoader, symbolBatches } from './quoteBatches.ts';

const names = (n: number, length = 6) => Array.from({ length: n }, (_, i) => String(i).padStart(length, 'A'));

describe('cotizaciones por tandas', () => {
  it('ninguna pasa de 300 símbolos ni de 4.000 caracteres, y no se pierde ninguno', () => {
    for (const symbols of [names(1), names(300), names(1000), names(700, 32)]) {
      const batches = symbolBatches(symbols);
      expect(batches.flat()).toEqual(symbols);
      for (const b of batches) {
        expect(b.length).toBeLessThanOrEqual(300);
        expect(b.join(',').length).toBeLessThanOrEqual(4000);
      }
    }
    expect(symbolBatches([])).toEqual([]);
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

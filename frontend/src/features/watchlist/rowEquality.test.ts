import type { Quote } from '@/shared';
import { describe, expect, it } from 'vitest';
import { sameRow } from './rowEquality.ts';

const quote = (over: Partial<Quote> = {}) =>
  ({ symbol: 'SAN.MC', price: 7.1, changePct: 0.01, marketState: 'REGULAR', fetchedAt: '2026-12-21T10:00:00.000Z', stale: false, ...over }) as Quote;
const item = { id: 1, symbol: 'SAN.MC' };
const metrics = { status: 'far' };

describe('memo de las filas de la lista', () => {
  it('un sondeo que solo trae otro `fetchedAt` no repinta la fila', () => {
    const before = { item, metrics, quote: quote() };
    const after = { item, metrics, quote: quote({ fetchedAt: '2026-12-21T10:00:02.000Z' }) };
    expect(sameRow(before, after)).toBe(true);
  });

  it('un precio nuevo sí', () => {
    expect(sameRow({ item, metrics, quote: quote() }, { item, metrics, quote: quote({ price: 7.2 }) })).toBe(false);
  });

  it('con la cotización guardada cuenta su fecha (la celda enseña de cuándo es)', () => {
    const before = { item, metrics, quote: quote({ stale: true }) };
    const after = { item, metrics, quote: quote({ stale: true, fetchedAt: '2026-12-21T09:00:00.000Z' }) };
    expect(sameRow(before, after)).toBe(false);
  });

  it('otra ficha o otras métricas, también', () => {
    const q = quote();
    expect(sameRow({ item, metrics, quote: q }, { item: { ...item }, metrics, quote: q })).toBe(false);
    expect(sameRow({ item, metrics, quote: q }, { item, metrics: { status: 'near' }, quote: q })).toBe(false);
  });
});

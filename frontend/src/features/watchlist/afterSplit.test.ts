import { describe, expect, it } from 'vitest';
import type { Item, Settings } from '@/shared';
import { afterSplit, alertsAfterSplit } from './afterSplit.ts';

const item = (over: Partial<Item>): Item => ({ id: 1, symbol: 'OHLA.MC', buyPrices: [], sellPrices: [], orderPrice: null, sellOrderPrice: null, brokerTarget: null, sharesOverride: null, ...over } as Item);
const D = '2026-12-22';

describe('precios de Vigilar tras un split', () => {
  it('un contrasplit 10 por 1 multiplica por diez los de antes', () => {
    const c = afterSplit(item({ buyPrices: [0.35, 0.3], sellPrices: [0.6], orderPrice: 0.35, sharesOverride: 1000 }), 0.1, 4.03, D, D);
    expect(c?.patch).toEqual({ buyPrices: [3.5, 3], sellPrices: [6], orderPrice: 3.5, sellOrderPrice: null, brokerTarget: null, sharesOverride: 100 });
    expect(c?.before).toMatchObject({ buyPrices: [0.35, 0.3], sharesOverride: 1000 });
  });
  it('respeta el que ya se había corregido a mano', () => {
    expect(afterSplit(item({ buyPrices: [3.5, 0.3] }), 0.1, 4.03, D, D)?.patch.buyPrices).toEqual([3.5, 3]);
    expect(afterSplit(item({ buyPrices: [3.5] }), 0.1, 4.03, D, D)).toBeNull();
  });
  it('un split 2 por 1 los divide', () => {
    expect(afterSplit(item({ buyPrices: [180] }), 2, 95, D, D)?.patch.buyPrices).toEqual([90]);
  });
  it('sin precios, o con un split antiguo, no hay nada que tocar', () => {
    expect(afterSplit(item({ sharesOverride: 10 }), 0.1, 4, D, D)).toBeNull();
    expect(afterSplit(item({ buyPrices: [0.35] }), 0.1, 4, '2020-01-01', D)).toBeNull();
  });
});

describe('avisos de precio tras un split', () => {
  const alert = (id: string, price: number, over = {}) => ({ id, symbol: 'AAPL', name: null, note: null, op: 'below', price, createdAt: '2026-12-01T00:00:00Z', ...over }) as Settings['priceAlerts'][number];
  it('pasa los de precio fijo de ese valor; ni los ya corregidos, ni los de línea, ni los de otro', () => {
    const list = [alert('a', 190), alert('b', 48), alert('c', 190, { kind: 'line' }), alert('d', 190, { symbol: 'MSFT' })];
    expect(alertsAfterSplit(list, 'AAPL', 4, 57, D, D).map((c) => [c.before.price, c.after])).toEqual([[190, { ...list[0], price: 47.5 }]]);
    expect(alertsAfterSplit(list, 'AAPL', 4, 57, '2020-01-01', D)).toEqual([]);
  });
});

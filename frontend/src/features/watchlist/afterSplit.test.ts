import { describe, expect, it } from 'vitest';
import type { Item } from '@/shared';
import { afterSplit } from './afterSplit.ts';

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

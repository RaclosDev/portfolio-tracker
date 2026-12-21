import { itemInputSchema, type Item } from '@/shared';
import { describe, expect, it } from 'vitest';
import { afterTrade } from './afterTrade.ts';

const item = (o: Partial<Item>): Item => ({ ...itemInputSchema.parse({ listId: 1, symbol: 'SAN.MC' }), id: 1, createdAt: '', updatedAt: '', ...o } as Item);
const TODAY = '2026-12-21';
const op = (type: 'buy' | 'sell' | 'dividend', price: number | null, date = TODAY) => ({ type, price, date });

describe('afterTrade', () => {
  it('una venta que cumple un precio de venta ofrece ponerlos al día', () => {
    const i = item({ sellPrices: [12, 14] });
    expect(afterTrade([i], 'san.mc', op('sell', 12.1), TODAY)).toEqual([[i]]);
    expect(afterTrade([i], 'SAN.MC', op('sell', 10), TODAY)).toEqual([]);
  });

  it('también si lo que se cumple es la orden', () => {
    const i = item({ sellOrderActive: true, sellOrderPrice: 12 });
    expect(afterTrade([i], 'SAN.MC', op('sell', 12), TODAY)).toEqual([[i]]);
    expect(afterTrade([item({ sellOrderActive: false, sellOrderPrice: 12 })], 'SAN.MC', op('sell', 12), TODAY)).toEqual([]);
  });

  it('en la compra, lo mismo hacia abajo; un precio de venta no cuenta', () => {
    const i = item({ buyPrices: [10] });
    expect(afterTrade([i], 'SAN.MC', op('buy', 9.9), TODAY)).toEqual([[i]]);
    expect(afterTrade([i], 'SAN.MC', op('buy', 11), TODAY)).toEqual([]);
    expect(afterTrade([item({ sellPrices: [9] })], 'SAN.MC', op('buy', 9.9), TODAY)).toEqual([]);
  });

  it('ni las operaciones antiguas que se están pasando a la app, ni los cobros, ni otros valores', () => {
    const i = item({ sellPrices: [12], buyPrices: [10] });
    expect(afterTrade([i], 'SAN.MC', op('sell', 13, '2025-03-01'), TODAY)).toEqual([]);
    expect(afterTrade([i], 'SAN.MC', op('dividend', null), TODAY)).toEqual([]);
    expect(afterTrade([i], 'IBE.MC', op('sell', 13), TODAY)).toEqual([]);
    expect(afterTrade([i], null, op('sell', 13), TODAY)).toEqual([]);
  });

  it('en varias listas: las que tienen lo mismo van juntas y las demás, aparte', () => {
    const a = item({ id: 1, sellPrices: [12] });
    const b = item({ id: 2, sellPrices: [12], sellOrderActive: true, sellOrderPrice: 12 });
    const c = item({ id: 3, sellPrices: [12], buyPrices: [9] });
    const far = item({ id: 4, sellPrices: [20] });
    expect(afterTrade([a, b, c, far], 'SAN.MC', op('sell', 12), TODAY)).toEqual([[a, c], [b]]);
  });
});

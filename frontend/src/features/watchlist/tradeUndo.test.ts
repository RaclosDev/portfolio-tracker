import { describe, expect, it } from 'vitest';
import type { Item } from '@/shared';
import { undoPatches } from './tradeUndo.ts';

const item = (x: Partial<Item> = {}) => ({ id: 1, buyPrices: [14.5, 13], sellPrices: [18, 20], orderActive: true, orderPrice: 14.5, orderUntil: '2027-01-15', sellOrderActive: true, sellOrderPrice: 18, sellOrderUntil: null, ...x }) as Item;
const closeBuy = { orderActive: false, orderPrice: null, orderUntil: null };
const closeSell = { sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null };

describe('undoPatches', () => {
  it('devuelve la orden y los precios de compra', () => {
    const closed = item(closeBuy);
    const changes = [{ item: item(), patch: closeBuy }, { item: closed, patch: { buyPrices: [13] } }];
    expect(undoPatches(changes, [item({ ...closeBuy, buyPrices: [13] })])).toEqual([
      { id: 1, patch: { orderActive: true, orderPrice: 14.5, orderUntil: '2027-01-15', buyPrices: [14.5, 13] } },
    ]);
  });

  it('igual en la venta', () => {
    const changes = [{ item: item(), patch: { ...closeSell, sellPrices: [20] } }];
    expect(undoPatches(changes, [item({ ...closeSell, sellPrices: [20] })])).toEqual([
      { id: 1, patch: { sellOrderActive: true, sellOrderPrice: 18, sellOrderUntil: null, sellPrices: [18, 20] } },
    ]);
  });

  it('no pisa otra orden ni otros precios puestos entre tanto', () => {
    const changes = [{ item: item(), patch: { ...closeBuy, buyPrices: [13] } }];
    expect(undoPatches(changes, [item({ orderPrice: 12, buyPrices: [12] })])).toEqual([]);
    expect(undoPatches(changes, [])).toEqual([]);
  });

  it('con el cierre repetido, la orden de antes es la del primer intento', () => {
    const changes = [{ item: item(), patch: closeBuy }, { item: item(closeBuy), patch: closeBuy }];
    expect(undoPatches(changes, [item(closeBuy)])[0]!.patch.orderPrice).toBe(14.5);
  });
});

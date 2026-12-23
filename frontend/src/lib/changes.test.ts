import { expect, it } from 'vitest';
import { changes } from './changes.ts';

it('de una orden va todo o nada', () => {
  const opened = { notes: 'n', orderActive: true, orderPrice: 10, orderUntil: '2026-12-30' };
  expect(changes(opened, { ...opened, orderPrice: 9.7 })).toEqual({ orderActive: true, orderPrice: 9.7, orderUntil: '2026-12-30' });
  const none = { sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null };
  expect(changes<object>(none, { ...none, sellOrderActive: true, sellOrderPrice: 12 })).toEqual({ sellOrderActive: true, sellOrderPrice: 12, sellOrderUntil: null });
});

it('solo lo que se ha tocado en el formulario, aunque otro dispositivo haya cambiado el resto', () => {
  const opened = { buyPrices: [10], notes: 'antes', orderUntil: null };
  expect(changes(opened, { buyPrices: [9], notes: 'antes', orderUntil: null })).toEqual({ buyPrices: [9] });
  expect(changes(opened, { buyPrices: [10], notes: null, orderUntil: null })).toEqual({ notes: null });
  expect(changes<{ notes: string | null }>({}, { notes: null })).toEqual({});
});

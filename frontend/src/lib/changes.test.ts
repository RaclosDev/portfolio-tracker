import { expect, it } from 'vitest';
import { Attempts, changes } from './changes.ts';
import { mergeItem } from './itemMerge.ts';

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

const opened = { buyPrices: [48, 45], notes: 'vieja', name: 'Alfa' };
type Data = typeof opened;

it('tras guardar, se compara con lo guardado: volver a lo de antes es un cambio, y repetirlo no', () => {
  const a = new Attempts();
  a.sent(a.changes(opened, { ...opened, notes: 'errata' }));
  a.answered();
  expect(a.changes(opened, { ...opened, notes: 'errata' })).toEqual({});
  expect(a.changes(opened, opened)).toEqual({ notes: 'vieja' });
  a.forget();
  expect(a.changes(opened, opened)).toEqual({});
});

it('lo mandado sin respuesta va siempre, hasta que algo conteste; lo que no se ha tocado, nunca', () => {
  const a = new Attempts();
  a.sent(a.changes(opened, { ...opened, notes: 'errata' }));
  a.lost();
  expect(a.changes(opened, opened)).toEqual({ notes: 'vieja' });
  expect(a.changes(opened, { ...opened, name: 'Beta' })).toEqual({ notes: 'vieja', name: 'Beta' });
  a.sent(a.changes(opened, opened));
  a.answered();
  expect(a.changes(opened, opened)).toEqual({});
});

it.each([
  ['llegó y se vuelve atrás', [47, 45], [48, 45], [47, 45], [48, 45]],
  ['llegó, y el otro cambió el segundo', [47, 45], [48, 45], [47, 43], [48, 43]],
  ['no llegó, y el otro cambió el segundo', [47, 45], [48, 45], [48, 43], [48, 43]],
  ['no llegó y se repite', [47, 45], [47, 45], [48, 43], [47, 43]],
  ['llegó y se repite', [47, 45], [47, 45], [47, 43], [47, 43]],
  ['llegó quitar uno, y vuelve', [48], [48, 45], [48], [48, 45]],
  ['llegó quitar uno; el otro cambió el que queda, y vuelve', [48], [48, 45], [46], [46, 45]],
  ['llegó añadir uno, y se quita', [48, 45, 40], [48, 45], [48, 45, 40], [48, 45]],
  ['no llegó: se deja el primero y se cambia el segundo', [47, 45], [48, 44], [48, 45], [48, 44]],
])('precios con un intento sin respuesta: %s', (_, first, second, now, expected) => {
  const a = new Attempts();
  a.sent({ buyPrices: first });
  a.lost();
  const patch = a.changes<Data>(opened, { ...opened, buyPrices: second });
  expect(mergeItem(a.base<Partial<Data>>(opened, { buyPrices: now }), patch, { buyPrices: now }).buyPrices).toEqual(expected);
});

it('el precio de la orden, mandado sin respuesta, vuelve al de antes', () => {
  const a = new Attempts();
  const order = { orderActive: true, orderPrice: 48 as number | null, orderUntil: '2027-01-13' };
  a.sent(a.changes(order, { ...order, orderPrice: 47 }));
  a.lost();
  const now = { ...order, orderPrice: 47, orderUntil: '2027-02-01' };
  expect(mergeItem(a.base(order, now) as never, a.changes(order, order) as never, now as never)).toEqual({ orderActive: true, orderPrice: 48, orderUntil: '2027-02-01' });
});

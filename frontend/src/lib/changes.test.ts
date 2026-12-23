import { expect, it } from 'vitest';
import { changes } from './changes.ts';

it('solo lo que se ha tocado en el formulario, aunque otro dispositivo haya cambiado el resto', () => {
  const opened = { buyPrices: [10], notes: 'antes', orderUntil: null };
  expect(changes(opened, { buyPrices: [9], notes: 'antes', orderUntil: null })).toEqual({ buyPrices: [9] });
  expect(changes(opened, { buyPrices: [10], notes: null, orderUntil: null })).toEqual({ notes: null });
  expect(changes<{ notes: string | null }>({}, { notes: null })).toEqual({});
});

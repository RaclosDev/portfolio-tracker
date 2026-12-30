import { expect, it } from 'vitest';
import { cardsAfter, readExtraCards } from './extraCards.ts';

it('las tarjetas opcionales salen apagadas salvo que se hayan activado, cada una por su lado', () => {
  const off = { wealth: false, targets: false };
  for (const v of [undefined, null, 'x', [], {}, { wealth: 'true' }]) expect(readExtraCards(v)).toEqual(off);
  expect(readExtraCards({ wealth: true })).toEqual({ wealth: true, targets: false });
  expect(readExtraCards({ targets: true })).toEqual({ wealth: false, targets: true });
});

it('al guardar una, la otra se queda como la tenga ahora la cuenta', () => {
  const before = { wealth: false, targets: false };
  expect(cardsAfter({ wealth: true, targets: false }, before, { wealth: false, targets: true })).toEqual({ wealth: true, targets: true });
  expect(cardsAfter({ wealth: true, targets: true }, { wealth: true, targets: false }, { wealth: false, targets: false })).toEqual({ wealth: false, targets: true });
});

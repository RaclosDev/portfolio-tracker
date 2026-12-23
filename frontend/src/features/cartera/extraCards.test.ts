import { expect, it } from 'vitest';
import { readExtraCards } from './extraCards.ts';

it('las tarjetas opcionales salen apagadas salvo que se hayan activado, cada una por su lado', () => {
  const off = { wealth: false, targets: false };
  for (const v of [undefined, null, 'x', [], {}, { wealth: 'true' }]) expect(readExtraCards(v)).toEqual(off);
  expect(readExtraCards({ wealth: true })).toEqual({ wealth: true, targets: false });
  expect(readExtraCards({ targets: true })).toEqual({ wealth: false, targets: true });
});

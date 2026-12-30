import { expect, it } from 'vitest';
import { brokerLines, heldFor } from './heldFor.ts';

it('dice el tiempo con palabras, sin que parezca un intervalo', () => {
  const now = new Date(2026, 11, 22);
  expect(heldFor('2025-10-20', now)).toBe('1 año y 2 meses');
  expect(heldFor('2024-12-22', now)).toBe('2 años');
  expect(heldFor('2026-11-22', now)).toBe('1 mes');
  expect(heldFor('2026-12-21', now)).toBe('1 día');
});

it('las acciones de cada bróker llevan sus decimales: con cuatro, un poco de Bitcoin salía a cero', () => {
  expect(brokerLines([['Coinbase', 0.00004], ['Kraken', 0.0123]])).toEqual(['Coinbase: 0,00004', 'Kraken: 0,0123']);
  expect(brokerLines([['ING', 233.3333333], ['MyInvestor', 61.476]])).toEqual(['ING: 233,3333', 'MyInvestor: 61,476']);
  expect(brokerLines([['ING', 100]])).toEqual(['En ING']);
});

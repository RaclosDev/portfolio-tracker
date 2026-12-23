import { expect, it } from 'vitest';
import { operationCurrency, ratioLabel } from './operationCurrency.ts';

it('el precio de una operación va en la divisa del valor con el que se apuntó', () => {
  expect(operationCurrency({ fxRate: 0.86 }, { currency: 'GBP' }, 'GBp')).toBe('GBP');
  expect(operationCurrency({ fxRate: 0.86 }, { currency: 'GBp' }, 'GBp')).toBe('GBP');
  expect(operationCurrency({ fxRate: 86 }, { currency: 'GBP' }, 'GBp')).toBe('GBp');
  expect(operationCurrency({ fxRate: 1 }, { currency: 'EUR' }, 'USD')).toBe('EUR');
  expect(operationCurrency({ fxRate: 1.1 }, { currency: 'EUR' }, 'USD')).toBe('USD');
  expect(operationCurrency({ fxRate: 1.1 }, null, null)).toBe('EUR');
});

it('un contrasplit grande se lee entero', () => {
  expect([0.001, 1 / 3, 2, 1.5].map(ratioLabel)).toEqual(['1 por 1.000', '1 por 3', '×2', '×1,5']);
});

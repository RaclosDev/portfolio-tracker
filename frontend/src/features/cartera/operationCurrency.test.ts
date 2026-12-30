import type { Operation } from '@/shared';
import { describe, expect, it } from 'vitest';
import { fixedCurrency, inOther, operationCurrency, ratioLabel } from './operationCurrency.ts';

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

describe('divisa de un valor con operaciones', () => {
  const alfa = { ticker: 'ALFA', currency: 'EUR' };
  const op = (id: number, price: number | null) => ({ id, ticker: 'ALFA', price }) as Operation;

  it('es fija en cuanto una operación (otra que la que se edita) lleva precio', () => {
    expect(fixedCurrency([op(1, 10)], alfa)).toBe('EUR');
    expect(fixedCurrency([op(1, 10)], alfa, 1)).toBeNull();
    expect(fixedCurrency([op(1, null)], alfa)).toBeNull();
    expect(fixedCurrency([op(1, 10)], { ticker: 'BETA', currency: 'EUR' })).toBeNull();
    expect(fixedCurrency([op(1, 10)], undefined)).toBeNull();
  });

  it('libras y peniques no son otra divisa; sin divisa fija, ninguna lo es', () => {
    expect(inOther('EUR', 'USD')).toBe(true);
    expect(inOther('GBP', 'GBp')).toBe(false);
    expect(inOther('ZAC', 'ZAc')).toBe(false);
    expect(inOther(null, 'USD')).toBe(false);
    expect(inOther('EUR', null)).toBe(false);
  });
});

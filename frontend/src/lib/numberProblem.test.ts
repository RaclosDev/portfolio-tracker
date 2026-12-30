import { describe, expect, it } from 'vitest';
import { MAX_AMOUNT, numberProblem } from './numberProblem.ts';

describe('numberProblem', () => {
  it('vacío o correcto, nada que decir', () => {
    for (const v of ['', ' ', '10', '1,5', '1.234,56']) expect(numberProblem(v)).toBeNull();
  });
  it('un importe admite puntos de miles; una cantidad o un precio, no', () => {
    expect(numberProblem('1.234.567', { money: true })).toBeNull();
    expect(numberProblem('1.234.567')).toBe('Número no válido');
    expect(numberProblem('1.500', { money: true, max: 1000 })).toBe('Demasiado grande');
    expect(numberProblem('1.500', { max: 1000 })).toBeNull();
  });
  it('dice qué pasa', () => {
    expect(numberProblem('abc')).toBe('Número no válido');
    expect(numberProblem('-5')).toBe('Tiene que ser mayor que 0');
    expect(numberProblem('0')).toBe('Tiene que ser mayor que 0');
    expect(numberProblem('0', { zero: true })).toBeNull();
    expect(numberProblem('-1', { zero: true })).toBe('No puede ser negativo');
    expect(numberProblem('1,5', { integer: true })).toBe('Sin decimales');
    expect(numberProblem('99999999999999999999')).toBe('Demasiado grande');
    expect(numberProblem('5000000000', { max: MAX_AMOUNT })).toBeNull();
  });
});

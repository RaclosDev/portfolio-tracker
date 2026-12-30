import { describe, expect, it } from 'vitest';
import { splitRatio, tidy, understood } from './typedNumber.ts';

describe('cómo se ha entendido un número tecleado', () => {
  it('«1.500» se enseña como 1,5 (el punto es la tecla decimal)', () => {
    expect(understood('1.500', 1.5)).toBe('= 1,5');
    expect(understood('0.500', 0.5)).toBe('= 0,5');
    expect(understood('1,234.5', 1234.5)).toBe('= 1.234,5');
  });
  it('lo que se lee igual que se escribe no se aclara', () => {
    expect(understood('64,2', 64.2)).toBe('');
    expect(understood('1.500', 1500)).toBe('');
    expect(understood('1.234,50 €', 1234.5)).toBe('');
    expect(understood('1.234.567', 1234567)).toBe('');
    expect(understood('150', 150)).toBe('');
    expect(understood('abc', null)).toBe('');
  });
});

describe('proporción de un split escrita a mano', () => {
  it('admite «1:3» y «1/3» además de un número', () => {
    expect(splitRatio('1:3').value).toBeCloseTo(1 / 3, 12);
    expect(splitRatio('1/3').value).toBeCloseTo(1 / 3, 12);
    expect(splitRatio('2').value).toBe(2);
    expect(splitRatio('0,5').value).toBe(0.5);
  });
  it('300 acciones con un contrasplit 1:3 quedan en 100 exactas (con 0,3333 eran 99,99)', () => {
    expect(Math.round(300 * splitRatio('1:3').value! * 1e9) / 1e9).toBe(100);
  });
  it('vacío no es error; lo que no se entiende, sí', () => {
    expect(splitRatio('')).toEqual({ value: null });
    expect(splitRatio('0:3').error).toBeTruthy();
    expect(splitRatio('tres').error).toBeTruthy();
  });
});

it('una cantidad que se escribe en un campo va sin restos de sumar decimales', () => {
  expect(tidy(Array.from({ length: 12 }, () => 5.123).reduce((s, x) => s + x, 0))).toBe(61.476);
  expect(tidy(58 * 0.1)).toBe(5.8);
  expect(tidy(0.00012345)).toBe(0.00012345);
});

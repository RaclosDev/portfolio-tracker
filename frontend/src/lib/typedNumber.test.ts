import { describe, expect, it } from 'vitest';
import { positionPart, splitRatio, tidy, typedShares, understood } from './typedNumber.ts';

describe('cómo se ha entendido un número tecleado', () => {
  it('«1.500» se enseña como 1,5 (el punto es la tecla decimal)', () => {
    expect(understood('1.500', 1.5)).toBe('= 1,5');
    expect(understood('0.500', 0.5)).toBe('= 0,5');
    expect(understood('1,234.5', 1234.5)).toBe('= 1.234,5');
    expect(understood('0.05123456', 0.05123456)).toBe('= 0,05123456');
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

describe('la parte de una posición que se vende', () => {
  const parts = (held: number) => [0.25, 0.5, 0.75, 1].map((f) => typedShares(positionPart(held, f)));
  it('acciones enteras: enteras, y al menos una', () => {
    expect(parts(545)).toEqual(['136', '273', '409', '545']);
    expect(parts(1)).toEqual(['1', '1', '1', '1']);
  });
  it('un fondo o acciones con decimales: la parte exacta', () => {
    expect(parts(61.476)).toEqual(['15,369', '30,738', '46,107', '61,476']);
    expect(typedShares(positionPart(233.33333333, 0.75))).toBe('175');
    expect(typedShares(positionPart(233.33333333, 1))).toBe('233,33333333');
  });
  it('poco Bitcoin: el 25 % de 0,001 es 0,00025, no 0,0003', () => {
    expect(parts(0.001)).toEqual(['0,00025', '0,0005', '0,00075', '0,001']);
    expect(parts(0.0005)).toEqual(['0,000125', '0,00025', '0,000375', '0,0005']);
    expect(parts(0.000003)).toEqual(['0,00000075', '0,0000015', '0,00000225', '0,000003']);
  });
});

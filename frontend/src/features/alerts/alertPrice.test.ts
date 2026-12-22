import { describe, expect, it } from 'vitest';
import { parseAlertPrice, typedPrice } from './alertPrice.ts';

describe('precio de un aviso', () => {
  it('el punto del teclado numérico es decimal', () => {
    expect(parseAlertPrice('17.50')).toBe(17.5);
    expect(parseAlertPrice('17,50')).toBe(17.5);
    expect(parseAlertPrice('1.234,5')).toBe(1234.5);
  });

  it('lo que no es un precio no vale', () => {
    for (const text of ['', '0', '-3', '45,2 USD']) expect(parseAlertPrice(text)).toBeNull();
  });

  it('el precio propuesto se lee igual que se escribió, también por encima de mil', () => {
    for (const price of [0.1234, 9.875, 17.5, 1750, 64250.75]) expect(parseAlertPrice(typedPrice(price))).toBe(price);
  });
});

import { expect, it } from 'vitest';
import { quickPrice } from './quickPrice.ts';

it('escribe el precio como en el campo, con los decimales de su tramo', () => {
  expect(quickPrice(63.2, -0.05)).toBe('60,04');
  expect(quickPrice(2210, -0.1)).toBe('1989,00');
  expect(quickPrice(0.4567, -0.1)).toBe('0,411');
  expect(quickPrice(1.1, -0.05)).toBe('1,045');
});

it('en precios ínfimos no se queda en cero ni en el mismo precio', () => {
  expect(quickPrice(0.0003, -0.05)).toBe('0,000285');
  expect(quickPrice(0.000008, -0.05)).toBe('0,0000076');
});

import { expect, it } from 'vitest';
import { quickPrice } from './quickPrice.ts';

it('escribe el precio como en el campo, con los decimales de su tramo', () => {
  expect(quickPrice(63.2, -0.05)).toBe('60,04');
  expect(quickPrice(2210, -0.1)).toBe('1989,00');
  expect(quickPrice(0.4567, -0.1)).toBe('0,411');
});

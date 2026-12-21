import { expect, it } from 'vitest';
import { currencyCode } from './currencyCode.ts';

it('en mayúsculas, sin confundir los peniques con las libras', () => {
  expect(currencyCode(' usd ')).toBe('USD');
  expect(currencyCode('gbp')).toBe('GBP');
  expect(currencyCode('GBp')).toBe('GBp');
  expect(currencyCode('gbx')).toBe('GBp');
});

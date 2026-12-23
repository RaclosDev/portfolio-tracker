import { expect, it } from 'vitest';
import { suggestedOrder } from './orderPrice.ts';

it('propone el nivel más cercano que el precio aún no ha alcanzado', () => {
  const buy = ['48,36', '45,46', '42'];
  expect(suggestedOrder(buy, 49.6, 'buy')).toBe('48,36');
  expect(suggestedOrder(buy, 47, 'buy')).toBe('45,46');
  expect(suggestedOrder(buy, 48.36, 'buy')).toBe('45,46');
  expect(suggestedOrder(buy, 40, 'buy')).toBe('');
  expect(suggestedOrder(['42', '45,46'], 47, 'buy')).toBe('45,46');
  expect(suggestedOrder(['50', '55', ''], 52, 'sell')).toBe('55');
  expect(suggestedOrder(['', '', ''], 52, 'sell')).toBe('');
});

it('sin cotización no propone nada, y no cuenta lo mal escrito', () => {
  expect(suggestedOrder(['45,46'], null, 'buy')).toBe('');
  expect(suggestedOrder(['x', '45,46'], 50, 'buy')).toBe('45,46');
});

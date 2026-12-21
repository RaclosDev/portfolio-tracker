import { describe, expect, it } from 'vitest';
import { mixByCurrency } from './mixByCurrency.ts';

describe('mixByCurrency', () => {
  it('suma por divisa y ordena de mayor a menor', () => {
    expect(mixByCurrency([
      { currency: 'EUR', valueEur: 100 },
      { currency: 'USD', valueEur: 300 },
      { currency: 'EUR', valueEur: 50 },
    ])).toEqual([{ label: 'USD', value: 300 }, { label: 'EUR', value: 150 }]);
  });

  it('los peniques van con la libra', () => {
    expect(mixByCurrency([{ currency: 'GBp', valueEur: 10 }, { currency: 'GBP', valueEur: 5 }])).toEqual([{ label: 'GBP', value: 15 }]);
  });

  it('sin precio (valor nulo o cero) no cuenta', () => {
    expect(mixByCurrency([{ currency: 'USD', valueEur: null }, { currency: 'CHF', valueEur: 0 }])).toEqual([]);
  });
});

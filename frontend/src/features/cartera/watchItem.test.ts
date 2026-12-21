import type { Instrument, Item, Quote } from '@/shared';
import { describe, expect, it } from 'vitest';
import { sellListing, watchItemOf } from './watchItem.ts';

const item = (id: number, symbol: string, o: Partial<Item> = {}) => ({ id, symbol, sellPrices: [], sellOrderActive: false, ...o } as unknown as Item);

describe('watchItemOf', () => {
  it('por símbolo; en varias listas, el que tiene precios u orden de venta', () => {
    const items = [item(1, 'SAN.MC'), item(2, 'SAN.MC', { sellPrices: [12] }), item(3, 'SAN')];
    expect(watchItemOf(items, 'san.mc')?.id).toBe(2);
    expect(watchItemOf([item(1, 'SAN.MC'), item(2, 'SAN.MC')], 'SAN.MC')?.id).toBe(1);
    expect(watchItemOf([item(1, 'SAN.MC'), item(2, 'SAN.MC', { sellOrderActive: true })], 'SAN.MC')?.id).toBe(2);
  });

  it('la misma empresa en otra bolsa no vale (otro precio y otra divisa), ni un valor sin símbolo', () => {
    expect(watchItemOf([item(3, 'SAN')], 'SAN.MC')).toBeUndefined();
    expect(watchItemOf([item(3, 'SAN')], null)).toBeUndefined();
    expect(watchItemOf(undefined, 'SAN')).toBeUndefined();
  });
});

describe('sellListing', () => {
  const listing = (ticker: string, symbol: string | null, currency: string) => ({ ticker, symbol, currency, isin: 'ES0113900J37' }) as Instrument;
  const both = [listing('SANUS', 'SAN', 'USD'), listing('SAN', 'SAN.MC', 'EUR')];
  const quotes = { SAN: { price: 11.5, currency: 'USD' }, 'SAN.MC': { price: 10, currency: 'EUR' } } as unknown as Record<string, Quote>;

  it('el precio y la divisa son los de la bolsa donde está puesto el precio de venta', () => {
    expect(sellListing(both, [item(1, 'SAN'), item(2, 'SAN.MC', { sellPrices: [12] })], quotes)).toMatchObject({ symbol: 'SAN.MC', price: 10, currency: 'EUR', item: { id: 2 } });
    expect(sellListing(both, [item(1, 'SAN', { sellPrices: [12] })], quotes)).toMatchObject({ symbol: 'SAN', price: 11.5, currency: 'USD' });
  });

  it('sin precios puestos, la que ya se vigila; y si no, la principal', () => {
    expect(sellListing(both, [item(2, 'SAN.MC')], quotes)?.symbol).toBe('SAN.MC');
    expect(sellListing(both, [], quotes)).toMatchObject({ symbol: 'SAN', item: undefined });
    expect(sellListing([listing('X', null, 'EUR')], [], quotes)).toBeNull();
  });
});

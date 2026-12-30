import { describe, expect, it } from 'vitest';
import { dayLabel } from './QuoteAge.tsx';

describe('383h: «Hoy» solo si todo lo que suma es de hoy', () => {
  const row = (quote: object | null, dayChangeEur: number | null = 5) => ({ quote, dayChangeEur }) as never;
  const TODAY = '2026-12-29';
  const madrid = row({ price: 7, priceTime: '2026-12-29T09:00:00Z' });
  const nvidia = row({ price: 131, priceTime: '2026-12-28T21:00:00Z' });

  it('por la mañana, con EE. UU. aún en la sesión de ayer, no es de hoy; con su bolsa abierta, sí', () => {
    expect(dayLabel([madrid, nvidia], TODAY)).toBe('Última sesión');
    expect(dayLabel([madrid], TODAY)).toBe('Hoy');
    expect(dayLabel([nvidia], TODAY)).toBe('Última sesión');
    expect(dayLabel([madrid, row({ price: 131, priceTime: '2026-12-29T15:00:00Z' })], TODAY)).toBe('Hoy');
  });

  it('un fondo con el valor liquidativo de otro día tampoco es de hoy', () => {
    expect(dayLabel([madrid, row({ price: 60, asOf: '2026-12-28' })], TODAY)).toBe('Última sesión');
  });

  it('lo que no tiene variación no cuenta, y un precio sin fecha se toma por el de hoy', () => {
    expect(dayLabel([madrid, row({ price: 131, priceTime: '2026-12-28T21:00:00Z' }, null), row(null, null)], TODAY)).toBe('Hoy');
    expect(dayLabel([row({ price: 7 })], TODAY)).toBe('Hoy');
    expect(dayLabel([], TODAY)).toBe('Última sesión');
  });
});

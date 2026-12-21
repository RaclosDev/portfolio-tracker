import { describe, expect, it } from 'vitest';
import { isAffected, USER_DATA } from './userData.ts';

describe('qué se vuelve a pedir tras guardar', () => {
  it('guardar un valor refresca las listas, no la cartera ni los dibujos del gráfico', () => {
    expect(isAffected('watchlist', USER_DATA.items)).toBe(true);
    expect(isAffected('lists', USER_DATA.items)).toBe(true);
    expect(isAffected('items', USER_DATA.items)).toBe(true);
    expect(isAffected('items', USER_DATA.lists)).toBe(true);
    expect(isAffected('touchedOrders', USER_DATA.items)).toBe(true);
    expect(isAffected('portfolio', USER_DATA.items)).toBe(false);
    expect(isAffected('drawings', USER_DATA.items)).toBe(false);
  });

  it('una operación refresca la cartera y su histórico, no las listas', () => {
    expect(isAffected('portfolio', USER_DATA.operations)).toBe(true);
    expect(isAffected('portfolio-composition', USER_DATA.operations)).toBe(true);
    expect(isAffected('watchlist', USER_DATA.operations)).toBe(false);
  });

  it('sin decir qué, todo lo del usuario menos la sesión y el mercado (ajustes, copias, importaciones)', () => {
    expect(isAffected('settings')).toBe(true);
    expect(isAffected('drawings')).toBe(true);
    expect(isAffected('session')).toBe(false);
    expect(isAffected('candles')).toBe(false);
  });
});

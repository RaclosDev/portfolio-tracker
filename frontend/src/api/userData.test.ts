import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { forceRefresh, isAffected, noteSave, USER_DATA } from './userData.ts';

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

describe('«Actualizar» con un guardado a mitad', () => {
  const run = async (save?: () => void) => {
    const qc = new QueryClient();
    qc.setQueryData(['portfolio'], 'nuevo');
    await forceRefresh(qc, ['portfolio'], async () => { save?.(); return 'viejo'; });
    return [qc.getQueryData(['portfolio']), qc.getQueryState(['portfolio'])?.isInvalidated];
  };

  it('no pisa lo guardado con una respuesta de antes: se vuelve a pedir', async () => {
    expect(await run(() => noteSave(USER_DATA.operations))).toEqual(['nuevo', true]);
    expect(await run(() => noteSave())).toEqual(['nuevo', true]);
  });

  it('sin guardados, o de otra pantalla, vale', async () => {
    expect(await run()).toEqual(['viejo', false]);
    expect(await run(() => noteSave(USER_DATA.items))).toEqual(['viejo', false]);
  });
});

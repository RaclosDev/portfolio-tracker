import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { beforeAsking, forceRefresh, isAffected, isWriting, noteSave, USER_DATA, withItsPrefs } from './userData.ts';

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

describe('la cartera que llega con otras operaciones', () => {
  const view = (...ids: number[]) => ({ operations: ids.map((id) => ({ id })) });
  const run = async (before: ReturnType<typeof view> | undefined, next: ReturnType<typeof view>, prefs: () => Promise<unknown> = async () => 'nuevas') => {
    const qc = new QueryClient();
    qc.setQueryData(['prefs'], 'viejas');
    expect(await withItsPrefs(qc, before, next, prefs)).toBe(next);
    return qc.getQueryData(['prefs']);
  };
  it('si falta alguna de las de antes (copia restaurada en otro dispositivo) no se enseña sin sus preferencias', async () => {
    expect(await run(view(1, 2), view(1001, 1002))).toBe('nuevas');
    expect(await run(view(1, 2), view(1))).toBe('nuevas');
    expect(await run(view(1, 2), view(1001), () => Promise.reject(new Error('sin red')))).toBe('viejas');
  });
  it('si no se pudieron pedir, se vuelven a pedir con la cartera siguiente, y solo hasta que lleguen (397)', async () => {
    const qc = new QueryClient();
    let asked = 0;
    const ask = async () => { if (++asked === 1) throw new Error('502'); return 'nuevas'; };
    await withItsPrefs(qc, view(1), view(1001), ask);
    for (let i = 0; i < 3; i++) await withItsPrefs(qc, view(1001), view(1001), ask);
    expect([asked, qc.getQueryData(['prefs'])]).toEqual([2, 'nuevas']);
  });
  it('con las mismas, una más o la primera vez, no se piden', async () => {
    for (const before of [view(1, 2), view(1), undefined]) expect(await run(before, view(1, 2))).toBe('viejas');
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
    expect(await run(() => noteSave('POST', '/api/operations')())).toEqual(['nuevo', true]);
    expect(await run(() => noteSave('POST', '/api/backup')())).toEqual(['nuevo', true]);
  });

  it('sin guardados, o de otra pantalla, vale', async () => {
    expect(await run()).toEqual(['viejo', false]);
    expect(await run(() => noteSave('PATCH', '/api/items/3')())).toEqual(['viejo', false]);
  });
});

describe('una respuesta que llega tarde', () => {
  const KEYS = [['settings'], ['lists'], ['visited'], ['portfolio'], ['touchedOrders'], ['prefs'], ['watchlist', 4]];
  const shown = () => {
    const qc = new QueryClient();
    for (const key of KEYS) qc.setQueryData(key, 'aquí', { updatedAt: Date.now() - 1000 });
    return qc;
  };
  const kept = (qc: QueryClient) => KEYS.filter((key) => qc.getQueryData(key) === 'aquí').map(([key]) => key);
  const answer = (qc: QueryClient, put: ReturnType<typeof beforeAsking>) => { for (const key of KEYS) put(key, 'tarde'); return kept(qc); };

  it.each([
    ['PATCH', '/api/prefs', ['prefs']],
    ['DELETE', '/api/orders/touched/1?side=sell', ['touchedOrders']],
    ['POST', '/api/visited', ['visited', 'watchlist']],
    ['DELETE', '/api/operations/7', ['portfolio']],
    ['PATCH', '/api/items/7', ['lists', 'touchedOrders', 'watchlist']],
    ['PUT', '/api/settings/price-alerts/a', ['settings']],
    ['PATCH', '/api/settings', KEYS.map(([key]) => key)],
    ['POST', '/api/orders/touched/check', []],
    ['GET', '/api/portfolio', []],
  ])('%s %s: solo se queda lo que toca, y se vuelve a pedir', (method, url, keep) => {
    const qc = shown();
    const put = beforeAsking(qc);
    noteSave(method, url)();
    expect(answer(qc, put)).toEqual(keep);
    expect(KEYS.filter((key) => qc.getQueryState(key)!.isInvalidated).map(([key]) => key)).toEqual(keep);
  });

  it('uno que ya viajaba al pedirla también cuenta; uno ya contestado, no', () => {
    const qc = shown();
    const done = noteSave('PATCH', '/api/prefs');
    expect(isWriting()).toBe(true);
    const during = beforeAsking(qc);
    done();
    expect(isWriting()).toBe(false);
    const after = beforeAsking(qc);
    expect(during(['prefs'], 'tarde').put).toBe(false);
    expect(after(['prefs'], 'ahora').put).toBe(true);
  });

  it('la respuesta de un guardado vale, salvo que haya otro detrás', () => {
    const qc = shown();
    const first = beforeAsking(qc, { own: 1 });
    noteSave('POST', '/api/visited')();
    expect(first(['visited'], 'uno').put).toBe(true);
    const again = beforeAsking(qc, { own: 1 });
    noteSave('POST', '/api/visited')();
    noteSave('POST', '/api/visited')();
    expect(again(['visited'], 'uno sin el dos').put).toBe(false);
  });

  it('con `newest`, lo que ha llegado después de pedirla se queda y no se pide otra vez', () => {
    const qc = shown();
    const put = beforeAsking(qc, { newest: true });
    qc.setQueryData(['portfolio'], 'aquí', { updatedAt: Date.now() + 5 });
    expect(answer(qc, put)).toEqual(['portfolio']);
    expect(qc.getQueryState(['portfolio'])!.isInvalidated).toBe(false);
  });

  it('sin nada en pantalla se pone aunque haya habido un guardado', () => {
    const qc = new QueryClient();
    const put = beforeAsking(qc);
    noteSave('PATCH', '/api/prefs')();
    expect(put(['prefs'], 'x').put).toBe(true);
  });
});

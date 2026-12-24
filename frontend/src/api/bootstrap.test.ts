import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const bootstrap = vi.hoisted(() => vi.fn());
vi.mock('./client.ts', () => ({ api: { bootstrap }, AUTH_CHANGED: 'watchlist.auth-changed', LS_SNAPSHOT: 'copia' }));
vi.mock('./hooks.ts', () => ({
  keys: { settings: ['settings'], prefs: ['prefs'], lists: ['lists'], visited: ['visited'], portfolio: ['portfolio'], watchlist: (id: number) => ['watchlist', id] },
  prefetchForOffline: vi.fn(),
}));
vi.mock('./savedHistory.ts', () => ({ prefetchHistory: vi.fn() }));
vi.mock('../components/TouchedOrders.tsx', () => ({ touchedKey: ['touchedOrders'] }));
vi.mock('../lib/accountPrefs.ts', () => ({ claimLocalPrefs: vi.fn(), uploadLocalPrefs: vi.fn(), restorePending: vi.fn(), settlePending: vi.fn() }));

const { fetchFirstScreen, keepListInSnapshot, seedFirstScreen, seedFromSnapshot } = await import('./bootstrap.ts');
const { noteSave } = await import('./userData.ts');
const { LS_LIST } = await import('../routes.ts');

const storage = new Map<string, string>();
const data = { settings: {}, prefs: {}, lists: [{ id: 1 }, { id: 4 }], visited: [], touchedOrders: [], listId: 4, watchlist: { de: 4 }, portfolio: { operations: [] } };

describe('copia de la primera pantalla con otra lista abierta', () => {
  beforeEach(() => {
    storage.clear();
    vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
    vi.stubGlobal('navigator', { onLine: true });
    storage.set('copia', JSON.stringify({ account: 'ana', savedAt: Date.now(), data }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('sirve para lo demás y no enseña una lista por otra', () => {
    storage.set(LS_LIST, '1');
    const qc = new QueryClient();
    expect(seedFromSnapshot(qc, 'ana')).toBe(true);
    expect(qc.getQueryData(['portfolio'])).toEqual({ operations: [] });
    expect(qc.getQueryData(['watchlist', 1])).toBeUndefined();
    expect(qc.getQueryData(['watchlist', 4])).toEqual({ de: 4 });
  });

  it('una lista que la copia no conoce: con red se espera; sin red se abre igual', () => {
    storage.set(LS_LIST, '9');
    expect(seedFromSnapshot(new QueryClient(), 'ana')).toBe(false);
    vi.stubGlobal('navigator', { onLine: false });
    expect(seedFromSnapshot(new QueryClient(), 'ana')).toBe(true);
    expect(seedFromSnapshot(new QueryClient(), 'luis')).toBe(false);
  });

  it('una lista sin cargar no quita de la copia la que ya tenía', () => {
    keepListInSnapshot(new QueryClient(), 1);
    expect(JSON.parse(storage.get('copia')!).data).toMatchObject({ listId: 4, watchlist: { de: 4 } });
  });
});

describe('lo guardado mientras llega la primera pantalla', () => {
  const before = { ...data, settings: 's0', prefs: { orden: 0 }, visited: ['v0'], touchedOrders: ['t0'], watchlist: 'w0', portfolio: { operations: ['borrada'] } };
  const after = { settings: 's1', prefs: { orden: 1 }, lists: [{ id: 1 }, { id: 4 }, { id: 7 }], visited: ['v1'], touchedOrders: [], watchlist: 'w1', portfolio: { operations: [] } };
  const cache = (qc: QueryClient) => ({
    settings: qc.getQueryData(['settings']), prefs: qc.getQueryData(['prefs']), lists: qc.getQueryData(['lists']), visited: qc.getQueryData(['visited']),
    touchedOrders: qc.getQueryData(['touchedOrders']), watchlist: qc.getQueryData(['watchlist', 4]), portfolio: qc.getQueryData(['portfolio']),
  });
  let answer: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    storage.clear();
    vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
    vi.stubGlobal('navigator', { onLine: true });
    storage.set('copia', JSON.stringify({ account: 'ana', savedAt: Date.now(), data: before }));
    bootstrap.mockReset().mockImplementation(() => new Promise((resolve) => { answer = () => resolve(structuredClone(before)); }));
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  /** Todo cambia aquí y el servidor ya lo ha confirmado, pero la respuesta es de antes. */
  const change = (qc: QueryClient) => {
    noteSave('PATCH', '/api/settings')();
    for (const [key, value] of Object.entries(after)) qc.setQueryData(key === 'watchlist' ? ['watchlist', 4] : [key], value, { updatedAt: Date.now() - 60_000 });
  };
  const copy = () => JSON.parse(storage.get('copia')!).data;

  it('al abrir: ni la pantalla ni la copia vuelven a lo de antes', async () => {
    const qc = new QueryClient();
    storage.set(LS_LIST, '7');
    expect(seedFromSnapshot(qc, 'ana')).toBe(false);
    storage.set(LS_LIST, '4');
    expect(seedFromSnapshot(qc, 'ana')).toBe(true);
    const done = seedFirstScreen(qc, 'ana');
    change(qc);
    storage.set(LS_LIST, '7'); // la lista recién creada
    answer();
    await done;
    expect(cache(qc)).toEqual(after);
    expect(copy()).toMatchObject(after);
    expect(storage.get(LS_LIST)).toBe('7');
  });

  it('al volver a la app, igual', async () => {
    const qc = new QueryClient();
    seedFromSnapshot(qc, 'ana');
    const done = fetchFirstScreen(qc);
    change(qc);
    answer();
    (await done)();
    expect(cache(qc)).toEqual(after);
    expect(copy()).toMatchObject(after);
  });

  it('sin guardados, lo que llega se pone', async () => {
    const qc = new QueryClient();
    storage.set('copia', JSON.stringify({ account: 'ana', savedAt: Date.now(), data: { ...before, ...after } }));
    seedFromSnapshot(qc, 'ana');
    vi.advanceTimersByTime(10);
    const done = seedFirstScreen(qc, 'ana');
    answer();
    await done;
    expect(cache(qc)).toEqual({ settings: 's0', prefs: before.prefs, lists: before.lists, visited: ['v0'], touchedOrders: ['t0'], watchlist: 'w0', portfolio: before.portfolio });
  });

  it('un cambio pequeño entra en la copia sin cambiar de cuándo son los precios; en la de otra cuenta no se escribe', async () => {
    const qc = new QueryClient();
    seedFromSnapshot(qc, 'ana');
    const { savedAt } = JSON.parse(storage.get('copia')!);
    vi.advanceTimersByTime(5_000);
    qc.setQueryData(['prefs'], { orden: 2 });
    vi.advanceTimersByTime(400);
    expect(JSON.parse(storage.get('copia')!)).toMatchObject({ savedAt, data: { prefs: { orden: 2 } } });
    const other = JSON.stringify({ account: 'luis', savedAt, data: before });
    storage.set('copia', other);
    qc.setQueryData(['prefs'], { orden: 3 });
    vi.advanceTimersByTime(400);
    expect(storage.get('copia')).toBe(other);
  });
});

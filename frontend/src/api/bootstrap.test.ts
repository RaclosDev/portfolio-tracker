import { DEFAULT_SETTINGS } from '@/shared';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const bootstrap = vi.hoisted(() => vi.fn());
const mode = vi.hoisted(() => ({ demo: false }));
vi.mock('./client.ts', () => ({ api: { bootstrap }, get DEMO() { return mode.demo; }, AUTH_CHANGED: 'watchlist.auth-changed', LS_PENDING_DRAWINGS: 'dibujos', LS_SNAPSHOT: 'copia' }));
vi.mock('./hooks.ts', () => ({
  keys: { settings: ['settings'], prefs: ['prefs'], lists: ['lists'], visited: ['visited'], portfolio: ['portfolio'], watchlist: (id: number) => ['watchlist', id] },
  prefetchForOffline: vi.fn(),
}));
vi.mock('./savedHistory.ts', () => ({ prefetchHistory: vi.fn() }));
vi.mock('../components/TouchedOrders.tsx', () => ({ touchedKey: ['touchedOrders'] }));
vi.mock('../lib/accountPrefs.ts', () => ({ claimLocalPrefs: vi.fn(), discardPending: vi.fn(), dropLocalPrefs: vi.fn(), uploadLocalPrefs: vi.fn(), restorePending: vi.fn(), settlePending: vi.fn() }));

const restoreDrawings = vi.hoisted(() => vi.fn());
vi.mock('../features/watchlist/drawingsQuery.ts', () => ({ restoreDrawings }));
vi.mock('../lib/missingChunk.ts', () => ({ preloadQuietly: (load: () => Promise<unknown>) => load() }));

const { fetchFirstScreen, keepListInSnapshot, reloadRestored, seedFirstScreen, seedFromSnapshot } = await import('./bootstrap.ts');
const { onDiscard } = await import('../lib/saving.ts');
const { noteSave } = await import('./userData.ts');
const { LS_LIST } = await import('../routes.ts');

const storage = new Map<string, string>();
const view = { list: { id: 4 }, rows: [] };
const empty = { operations: [], instruments: [], quotes: {} };
const data = { settings: {}, prefs: {}, lists: [{ id: 1 }, { id: 4 }], visited: [], touchedOrders: [], listId: 4, watchlist: { ...view, de: 4 }, portfolio: { ...empty } };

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
    expect(qc.getQueryData(['portfolio'])).toEqual(empty);
    expect(qc.getQueryData(['watchlist', 1])).toBeUndefined();
    expect(qc.getQueryData(['watchlist', 4])).toMatchObject({ de: 4 });
  });

  it('los dibujos sin enviar se recuperan al abrir; al restaurar una copia se descartan', async () => {
    const qc = new QueryClient();
    const change = { id: 'x', before: [], after: [{ id: 'b' }] };
    seedFromSnapshot(qc, 'ana');
    await vi.dynamicImportSettled();
    expect(restoreDrawings).not.toHaveBeenCalled();
    storage.set('dibujos', JSON.stringify({ account: 'ana', record: 'r', symbols: { SAN: [change] } }));
    seedFromSnapshot(qc, 'ana');
    await vi.waitFor(() => expect(restoreDrawings).toHaveBeenCalledExactlyOnceWith(qc, 'ana'));
    mode.demo = true;
    await reloadRestored(qc);
    mode.demo = false;
    expect(storage.get('dibujos')).toContain('"SAN"'); // en la demo no se tocan los de la cuenta
    const discard = vi.fn();
    onDiscard(discard);
    await reloadRestored(qc);
    expect(discard).toHaveBeenCalledOnce();
    expect(JSON.parse(storage.get('dibujos')!)).toEqual({ account: 'ana', record: 'r', symbols: {} });
  });

  it('una lista que la copia no conoce: con red se espera; sin red se abre igual', () => {
    storage.set(LS_LIST, '9');
    expect(seedFromSnapshot(new QueryClient(), 'ana')).toBe(false);
    vi.stubGlobal('navigator', { onLine: false });
    expect(seedFromSnapshot(new QueryClient(), 'ana')).toBe(true);
    expect(seedFromSnapshot(new QueryClient(), 'luis')).toBe(false);
  });

  it('de una versión anterior: los ajustes que no tenía salen con su valor de serie', () => {
    storage.set('copia', JSON.stringify({ account: 'ana', savedAt: Date.now(), data: { ...data, settings: { baseCurrency: 'USD' } } }));
    const qc = new QueryClient();
    expect(seedFromSnapshot(qc, 'ana')).toBe(true);
    expect(qc.getQueryData(['settings'])).toEqual({ ...DEFAULT_SETTINGS, baseCurrency: 'USD' });
    expect(qc.getQueryData(['watchlist', 4])).toMatchObject({ settings: DEFAULT_SETTINGS });
  });

  it.each([
    ['cortada', '{"account":"ana","savedAt":'],
    ['sin datos', JSON.stringify({ account: 'ana', savedAt: 9e15 })],
    ['sin cartera', JSON.stringify({ account: 'ana', savedAt: 9e15, data: { ...data, portfolio: {} } })],
    ['sin listas', JSON.stringify({ account: 'ana', savedAt: 9e15, data: { ...data, lists: null } })],
    ['con otra lista', JSON.stringify({ account: 'ana', savedAt: 9e15, data: { ...data, watchlist: { rows: 5 } } })],
    ['de hace cuatro días', JSON.stringify({ account: 'ana', savedAt: Date.now() - 4 * 86_400_000, data })],
  ])('una copia %s no se pinta', (_, raw) => {
    storage.set('copia', raw);
    const qc = new QueryClient();
    expect(seedFromSnapshot(qc, 'ana')).toBe(false);
    expect(qc.getQueryCache().getAll()).toEqual([]);
  });

  it('una lista sin cargar no quita de la copia la que ya tenía', () => {
    keepListInSnapshot(new QueryClient(), 1);
    expect(JSON.parse(storage.get('copia')!).data).toMatchObject({ listId: 4, watchlist: { de: 4 } });
  });
});

describe('lo guardado mientras llega la primera pantalla', () => {
  const before = { ...data, settings: { v: 0 }, prefs: { orden: 0 }, visited: ['v0'], touchedOrders: ['t0'], watchlist: { ...view, v: 0 }, portfolio: { ...empty, operations: ['borrada'] } };
  const after = { settings: { ...DEFAULT_SETTINGS, v: 1 }, prefs: { orden: 1 }, lists: [{ id: 1 }, { id: 4 }, { id: 7 }], visited: ['v1'], touchedOrders: [], watchlist: { ...view, settings: DEFAULT_SETTINGS, v: 1 }, portfolio: empty };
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

  it.each(['cambio:1', 'anonymous', 'luis'])('si al llegar ya se ha salido (%s), no vuelve a dejar los datos en el navegador', async (now) => {
    storage.set('watchlist.auth-changed', 'ana');
    const done = seedFirstScreen(new QueryClient(), 'ana');
    storage.delete('copia');
    storage.set('watchlist.auth-changed', now);
    answer();
    await done;
    expect(storage.has('copia')).toBe(false);
  });

  it('sin sitio para la copia, la app arranca igual y no queda una vieja', async () => {
    storage.set(LS_LIST, '4');
    const qc = new QueryClient();
    const done = seedFirstScreen(qc, 'ana');
    vi.stubGlobal('localStorage', { ...localStorage, setItem: () => { throw new Error('lleno'); } });
    answer();
    await expect(done).resolves.toBe(true);
    expect(qc.getQueryData(['portfolio'])).toEqual(before.portfolio);
    expect(storage.has('copia')).toBe(false);
  });

  it('si el arranque conjunto falla, la app sigue y cada parte se pide aparte', async () => {
    bootstrap.mockReset().mockRejectedValue(new Error('503'));
    const qc = new QueryClient();
    await expect(seedFirstScreen(qc, 'ana')).resolves.toBe(true);
    expect(qc.getQueryData(['portfolio'])).toBeUndefined();
  });

  it('sin guardados, lo que llega se pone', async () => {
    const qc = new QueryClient();
    storage.set('copia', JSON.stringify({ account: 'ana', savedAt: Date.now(), data: { ...before, ...after } }));
    seedFromSnapshot(qc, 'ana');
    vi.advanceTimersByTime(10);
    const done = seedFirstScreen(qc, 'ana');
    answer();
    await done;
    expect(cache(qc)).toEqual({ settings: { v: 0 }, prefs: before.prefs, lists: before.lists, visited: ['v0'], touchedOrders: ['t0'], watchlist: before.watchlist, portfolio: before.portfolio });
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

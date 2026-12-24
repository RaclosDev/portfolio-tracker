import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client.ts', () => ({ api: {}, AUTH_CHANGED: 'watchlist.auth-changed', LS_SNAPSHOT: 'copia' }));
vi.mock('./hooks.ts', () => ({
  keys: { settings: ['settings'], prefs: ['prefs'], lists: ['lists'], visited: ['visited'], portfolio: ['portfolio'], watchlist: (id: number) => ['watchlist', id] },
  prefetchForOffline: vi.fn(),
}));
vi.mock('./savedHistory.ts', () => ({ prefetchHistory: vi.fn() }));
vi.mock('../components/TouchedOrders.tsx', () => ({ touchedKey: ['touchedOrders'] }));
vi.mock('../lib/accountPrefs.ts', () => ({ claimLocalPrefs: vi.fn(), uploadLocalPrefs: vi.fn() }));

const { keepListInSnapshot, seedFromSnapshot } = await import('./bootstrap.ts');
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

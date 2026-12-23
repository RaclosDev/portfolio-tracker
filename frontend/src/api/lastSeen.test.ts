import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const storage = new Map<string, string>();
const KEY = 'watchlist.visto';

async function load(pathname = '/cartera') {
  vi.resetModules();
  vi.stubGlobal('window', { location: { pathname }, addEventListener: () => undefined, dispatchEvent: () => true });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k),
  });
  return import('./lastSeen.ts');
}
type Options = { queryKey: readonly unknown[] };
/** Abre la consulta como una pantalla nueva: lo primero que enseña y cómo queda después. */
async function open(options: Options) {
  const observer = new QueryObserver(new QueryClient({ defaultOptions: { queries: { retry: false } } }), options as never);
  const first = observer.getCurrentResult().data;
  const stop = observer.subscribe(() => undefined);
  await vi.waitFor(() => expect(observer.getCurrentResult().isFetching).toBe(false));
  const { data, isError } = observer.getCurrentResult();
  stop();
  return { first, data, isError };
}

describe('lo último recibido', () => {
  beforeEach(() => { storage.clear(); vi.useRealTimers(); storage.set('watchlist.auth-changed', 'u-1'); });

  it('se enseña al volver, se pide lo de ahora y, si falla la red, se conserva', async () => {
    const { rememberedQuery } = await load();
    await open(rememberedQuery('d', async () => ({ v: 1 })));
    expect(await open(rememberedQuery('d', async () => ({ v: 2 })))).toEqual({ first: { v: 1 }, data: { v: 2 }, isError: false });
    expect(await open(rememberedQuery('d', async () => { throw new Error('sin red'); }))).toEqual({ first: { v: 2 }, data: { v: 2 }, isError: true });
  });

  it('no enseña lo de otra cuenta, lo de hace más de tres días ni algo ilegible', async () => {
    const { rememberedQuery } = await load();
    const ask = () => open(rememberedQuery('d', async () => 'nuevo'));
    await ask();
    storage.set('watchlist.auth-changed', 'u-2');
    expect((await ask()).first).toBeUndefined();
    const old = JSON.parse(storage.get(KEY)!);
    old.items.d.savedAt -= 4 * 24 * 3600_000;
    storage.set(KEY, JSON.stringify(old));
    expect((await ask()).first).toBeUndefined();
    storage.set(KEY, '{');
    expect((await ask()).first).toBeUndefined();
  });

  it('una respuesta a medias no pisa a la buena, pero vale si no había nada', async () => {
    const { rememberedQuery } = await load();
    const half = (v: string) => open(rememberedQuery('d', async () => v, (d) => d === 'buena'));
    await half('media');
    expect((await half('buena')).first).toBe('media');
    await half('media');
    expect((await half('buena')).first).toBe('buena');
  });

  it('lo que falta se pide por adelantado una vez; con copia, no', async () => {
    const { rememberedQuery, prefetchUnseen } = await load();
    const ask = vi.fn(async () => 1);
    prefetchUnseen(new QueryClient(), [rememberedQuery('d', ask)]);
    await vi.waitFor(() => expect(storage.has(KEY)).toBe(true));
    prefetchUnseen(new QueryClient(), [rememberedQuery('d', ask)]);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('no guarda si la cuenta cambia mientras llega, ni en la demo', async () => {
    const { rememberedQuery } = await load();
    await open(rememberedQuery('d', async () => { storage.set('watchlist.auth-changed', 'u-2'); return 1; }));
    expect(storage.has(KEY)).toBe(false);
    await open((await load('/demo')).rememberedQuery('d', async () => 3));
    expect(storage.has(KEY)).toBe(false);
  });
});

import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, expect, it, vi } from 'vitest';

const storage = new Map<string, string>();
const data = { candles: [{ t: '2026-12-22', o: 1, h: 2, l: 1, c: 2 }], stale: false };

async function load(pathname = '/lista/1') {
  vi.resetModules();
  vi.stubGlobal('window', { location: { pathname }, addEventListener: () => undefined, dispatchEvent: () => true });
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) });
  return import('./savedCandles.ts');
}

beforeEach(() => {
  storage.clear();
  storage.set('watchlist.auth-changed', 'u-1');
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.useRealTimers();
});

it('guarda y devuelve las velas de un valor, solo a la misma cuenta', async () => {
  const m = await load();
  await m.saveCandles('SAN.MC', data);
  expect(await m.readCandles('SAN.MC')).toEqual(data);
  storage.set('watchlist.auth-changed', 'u-2');
  expect(await m.readCandles('SAN.MC')).toBeNull();
  // Al guardar con otra cuenta se van las de la anterior.
  await m.saveCandles('BBVA.MC', data);
  storage.set('watchlist.auth-changed', 'u-1');
  expect(await m.readCandles('SAN.MC')).toBeNull();
});

it('no guarda las que ya venían caducadas ni en la demo, y olvida las de hace más de una semana', async () => {
  const m = await load();
  await m.saveCandles('A', { ...data, stale: true });
  expect(await m.readCandles('A')).toBeNull();
  await (await load('/demo/lista/1')).saveCandles('B', data);
  const again = await load();
  expect(await again.readCandles('B')).toBeNull();
  await again.saveCandles('C', data);
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now + 8 * 24 * 3600_000);
  expect(await again.readCandles('C')).toBeNull();
  vi.restoreAllMocks();
});

it('como mucho veinte valores: se va el que hace más que no se abre; al salir, todos', async () => {
  const m = await load();
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now');
  for (let i = 0; i < 22; i++) { clock.mockReturnValue(now + i); await m.saveCandles(`S${i}`, data); }
  expect(await m.readCandles('S0')).toBeNull();
  expect(await m.readCandles('S1')).toBeNull();
  expect(await m.readCandles('S2')).toEqual(data);
  vi.restoreAllMocks();
  (await import('../../api/client.ts')).forgetSavedData();
  await vi.waitFor(async () => expect(await m.readCandles('S21')).toBeNull());
});

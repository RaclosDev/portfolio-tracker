import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PortfolioHistory } from '@/shared';

const storage = new Map<string, string>();
const data = { from: '2026-01-01', to: '2026-01-02', points: [{ date: '2026-01-02' }], stale: false, missing: [], available: null } as unknown as PortfolioHistory;

async function load(pathname = '/cartera') {
  vi.resetModules();
  vi.stubGlobal('window', { location: { pathname }, addEventListener: () => undefined, dispatchEvent: () => true });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k),
  });
  return import('./savedHistory.ts');
}

describe('copia de la Evolución', () => {
  beforeEach(() => { storage.clear(); vi.useRealTimers(); storage.set('watchlist.auth-changed', 'u-1'); });

  it('devuelve lo guardado por la misma cuenta', async () => {
    const m = await load();
    m.saveHistory('r1', data);
    expect(m.savedHistory('r1')).toEqual(data);
  });

  it('con filtro se guarda aparte: vale solo para ese filtro y no quita la otra', async () => {
    const m = await load();
    const filtered = { ...data, missing: ['X'] };
    m.saveHistory('r1', data);
    m.saveHistory('r1', filtered, ['SAN', 'BBVA']);
    expect(m.savedHistory('r1', ['SAN', 'BBVA'])).toEqual(filtered);
    expect(m.savedHistory('r1', ['SAN'])).toBeUndefined();
    expect(m.savedHistory('r1')).toEqual(data);
  });

  it('no enseña la de otra cuenta, la de hace más de tres días ni una ilegible', async () => {
    const m = await load();
    m.saveHistory('r1', data);
    storage.set('watchlist.auth-changed', 'u-2');
    expect(m.savedHistory('r1')).toBeUndefined();
    storage.set('watchlist.auth-changed', 'u-1');
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 3 * 24 * 3600_000 + 1000);
    expect(m.savedHistory('r1')).toBeUndefined();
    storage.set('watchlist.evolucion', '{roto');
    expect(m.savedHistory('r1')).toBeUndefined();
  });

  it('solo vale para el mismo registro, y una respuesta incompleta no se guarda', async () => {
    const m = await load();
    m.saveHistory('r1', data);
    expect(m.savedHistory('r2')).toBeUndefined();
    m.saveHistory('r1', { ...data, stale: true });
    expect(m.savedHistory('r1')).toEqual(data);
    const at = (sector: string | null, symbol = 'SAN.MC') => ({ operations: [{ id: 1, version: 0 }], instruments: [{ ticker: 'SAN', symbol, sector }] }) as never;
    expect(m.registryKey(at('Banca'))).toBe(m.registryKey(at(null)));
    expect(m.registryKey(at(null, 'SAN'))).not.toBe(m.registryKey(at(null)));
    const view = { operations: [{ id: 1, version: 0 }], instruments: [] } as never;
    expect(m.registryKey(view)).toBe(m.registryKey(structuredClone(view)));
    expect(m.registryKey(view)).not.toBe(m.registryKey({ operations: [{ id: 1, version: 1 }], instruments: [] } as never));
  });

  it('ni sin sesión ni en la demo se guarda nada', async () => {
    (await load('/demo/cartera')).saveHistory('r1', data);
    storage.set('watchlist.auth-changed', 'anonymous');
    (await load()).saveHistory('r1', data);
    expect(storage.has('watchlist.evolucion')).toBe(false);
  });
});

import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// El cliente real toca `window` al cargarse: aquí solo importa qué se manda a la cuenta.
const updatePrefs = vi.hoisted(() => vi.fn(async (patch: Record<string, unknown>) => patch));
class ApiError extends Error { constructor(public status: number) { super('x'); } }
const toast = vi.hoisted(() => vi.fn());
vi.mock('../api/client.ts', () => ({ api: { updatePrefs, prefs: vi.fn() }, ApiError, DEMO: false }));
vi.mock('../components/feedback.tsx', () => ({ toast }));
vi.mock('../api/hooks.ts', () => ({ keys: { prefs: ['prefs'] } }));

class MemoryStorage {
  private data = new Map<string, string>();
  get length() { return this.data.size; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, String(v)); }
  removeItem(k: string) { this.data.delete(k); }
  clear() { this.data.clear(); }
}

const INDICATORS = 'watchlist.velas.indicadores';

describe('preferencias del navegador al entrar en una cuenta', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('localStorage', new MemoryStorage());
    vi.stubGlobal('window', { addEventListener: () => {} });
    vi.stubGlobal('document', { addEventListener: () => {}, visibilityState: 'visible' });
    updatePrefs.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  async function enter(account: string) {
    const { claimLocalPrefs, uploadLocalPrefs } = await import('./accountPrefs.ts');
    claimLocalPrefs(account);
    uploadLocalPrefs(new QueryClient(), {});
    await vi.runAllTimersAsync();
  }

  it('las de la misma cuenta suben (el móvil ve los indicadores del ordenador)', async () => {
    localStorage.setItem('watchlist.preferencias.cuenta', 'ana');
    localStorage.setItem(INDICATORS, '["rsi"]');
    await enter('ana');
    expect(updatePrefs).toHaveBeenCalledWith({ [INDICATORS]: ['rsi'] });
  });

  it('las que dejó otra cuenta no suben y se borran', async () => {
    localStorage.setItem('watchlist.preferencias.cuenta', 'ana');
    localStorage.setItem(INDICATORS, '["rsi"]');
    localStorage.setItem('watchlist.tourSeen', '1');
    await enter('luis');
    expect(updatePrefs).not.toHaveBeenCalled();
    expect(localStorage.getItem(INDICATORS)).toBeNull();
    // Lo que es del dispositivo (no de la cuenta) se queda.
    expect(localStorage.getItem('watchlist.tourSeen')).toBe('1');
    expect(localStorage.getItem('watchlist.preferencias.cuenta')).toBe('luis');
  });

  it('las tocadas en la demo no suben', async () => {
    localStorage.setItem('watchlist.preferencias.cuenta', 'demo');
    localStorage.setItem(INDICATORS, '["macd"]');
    await enter('ana');
    expect(updatePrefs).not.toHaveBeenCalled();
  });

  it('si el servidor falla, el cambio se queda y se vuelve a mandar; si lo rechaza, no se insiste', async () => {
    localStorage.setItem(INDICATORS, '["rsi"]');
    updatePrefs.mockRejectedValueOnce(new ApiError(500));
    await enter('ana');
    expect(updatePrefs.mock.calls).toEqual([[{ [INDICATORS]: ['rsi'] }], [{ [INDICATORS]: ['rsi'] }]]);
    expect(toast).not.toHaveBeenCalled();
    vi.resetModules();
    updatePrefs.mockClear();
    updatePrefs.mockRejectedValueOnce(new ApiError(400));
    await enter('ana');
    expect(updatePrefs).toHaveBeenCalledTimes(1);
  });

  it('un intento que falla tarde no pisa lo elegido después y ya guardado', async () => {
    let fail = (_: unknown) => {};
    updatePrefs.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    const { claimLocalPrefs, uploadLocalPrefs } = await import('./accountPrefs.ts');
    claimLocalPrefs('ana');
    const qc = new QueryClient();
    localStorage.setItem(INDICATORS, '["rsi"]');
    localStorage.setItem('watchlist.velas.vista', '"diaria"');
    uploadLocalPrefs(qc, {});
    await vi.advanceTimersByTimeAsync(1_000);
    localStorage.setItem(INDICATORS, '["macd"]');
    uploadLocalPrefs(qc, { 'watchlist.velas.vista': 'diaria' });
    await vi.advanceTimersByTimeAsync(1_000);
    fail(new ApiError(503));
    await vi.runAllTimersAsync();
    expect(updatePrefs.mock.calls.slice(1)).toEqual([[{ [INDICATORS]: ['macd'] }], [{ 'watchlist.velas.vista': 'diaria' }]]);
  });

  it('sin remedio tras cuatro intentos, se avisa', async () => {
    localStorage.setItem(INDICATORS, '["rsi"]');
    for (let i = 0; i < 4; i++) updatePrefs.mockRejectedValueOnce(new ApiError(503));
    await enter('ana');
    expect(updatePrefs).toHaveBeenCalledTimes(4);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it('las guardadas antes de anotar de quién son se dan por de esta cuenta, como antes', async () => {
    localStorage.setItem(INDICATORS, '["rsi"]');
    await enter('ana');
    expect(updatePrefs).toHaveBeenCalledWith({ [INDICATORS]: ['rsi'] });
  });
});

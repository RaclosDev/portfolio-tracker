import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// El cliente real toca `window` al cargarse: aquí solo importa qué se manda a la cuenta.
const updatePrefs = vi.hoisted(() => vi.fn(async (patch: Record<string, unknown>) => patch));
class ApiError extends Error { constructor(public status: number) { super('x'); } }
const toast = vi.hoisted(() => vi.fn());
vi.mock('../api/client.ts', () => ({ api: { updatePrefs, prefs: vi.fn() }, ApiError, AUTH_CHANGED: 'watchlist.auth-changed', DEMO: false }));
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

  it('tras restaurar una copia, lo que ella no traía no vuelve a subir desde este navegador', async () => {
    localStorage.setItem('watchlist.preferencias.cuenta', 'ana');
    localStorage.setItem(INDICATORS, '["rsi"]');
    localStorage.setItem('watchlist.tourSeen', '1');
    const { dropLocalPrefs } = await import('./accountPrefs.ts');
    dropLocalPrefs();
    await enter('ana');
    expect(updatePrefs).not.toHaveBeenCalled();
    expect(localStorage.getItem('watchlist.tourSeen')).toBe('1');
  });

  it('toda preferencia de la cuenta es de las que se borran al entrar con otra', async () => {
    const { isSyncedKey } = await import('./accountPrefs.ts');
    const files = import.meta.glob<string>('../{features,components}/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });
    const used = Object.values(files).flatMap((code) => [...code.matchAll(/(?:useAccountPref|usePersisted)(?:<[^(]*>)?\(\s*['`]([^'`$]+)/g)].map((m) => m[1]!));
    expect(used).toContain('cartera.dividendos.ocultos');
    expect(used.filter((key) => !isSyncedKey(key))).toEqual([]);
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

describe('sin conexión: lo elegido no se pierde ni pisa lo demás', () => {
  const FILTERS = 'cartera.filtros';
  const on: Record<string, () => void> = {};
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('localStorage', new MemoryStorage());
    vi.stubGlobal('window', { addEventListener: (name: string, run: () => void) => { on[name] = run; } });
    vi.stubGlobal('document', { addEventListener: () => {}, visibilityState: 'visible' });
    localStorage.setItem('watchlist.auth-changed', 'ana');
    updatePrefs.mockReset().mockImplementation(async (patch) => patch);
    toast.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  /** La cuenta en la caché, con la última renovación fallida. */
  const account = (prefs: Record<string, unknown>) => {
    const qc = new QueryClient();
    qc.setQueryData(['prefs'], prefs);
    qc.getQueryCache().find({ queryKey: ['prefs'] })!.setState({ status: 'error', error: new Error('sin red') });
    return qc;
  };
  async function pref(qc: QueryClient, key = INDICATORS) {
    const { useAccountPref } = await import('./accountPrefs.ts');
    let got!: readonly [string[], (update: string[] | ((prev: string[]) => string[])) => void];
    const Probe = () => { got = useAccountPref<string[]>(key, ['de serie'], Array.isArray); return null; };
    renderToString(createElement(QueryClientProvider, { client: qc }, createElement(Probe)));
    return got;
  }
  const offline = () => updatePrefs.mockRejectedValue(new ApiError(0));

  it('si falla la renovación se sigue viendo, y se sigue cambiando, lo último de la cuenta', async () => {
    localStorage.setItem(INDICATORS, '["de antes"]');
    const qc = account({ [INDICATORS]: ['rsi'] });
    const [value, set] = await pref(qc);
    expect(value).toEqual(['rsi']);
    set((prev) => [...prev, 'macd']);
    expect((await pref(qc))[0]).toEqual(['rsi', 'macd']);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(updatePrefs).toHaveBeenCalledWith({ [INDICATORS]: ['rsi', 'macd'] });
  });

  it('una hora sin red: sigue pendiente, sin avisar, y al volver se manda solo lo cambiado', async () => {
    offline();
    const { isSaving } = await import('./saving.ts');
    const qc = account({ [INDICATORS]: ['rsi'], [FILTERS]: ['EUR'] });
    (await pref(qc))[1](['macd']);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(toast).not.toHaveBeenCalled();
    expect(isSaving()).toBe(true);
    // Llega una lectura con lo de otro dispositivo: lo pendiente sigue por encima.
    qc.setQueryData(['prefs'], { [INDICATORS]: ['rsi'], [FILTERS]: ['USD'] });
    expect((await pref(qc))[0]).toEqual(['macd']);
    updatePrefs.mockClear().mockImplementation(async (patch) => ({ [FILTERS]: ['USD'], ...patch }));
    on.online!();
    await vi.advanceTimersByTimeAsync(0);
    expect(updatePrefs.mock.calls).toEqual([[{ [INDICATORS]: ['macd'] }]]);
    expect(qc.getQueryData(['prefs'])).toEqual({ [INDICATORS]: ['macd'], [FILTERS]: ['USD'] });
    expect(isSaving()).toBe(false);
  });

  it('lo pendiente de una cuenta no se manda a otra', async () => {
    offline();
    (await pref(account({})))[1](['macd']);
    await vi.advanceTimersByTimeAsync(1_000);
    updatePrefs.mockReset().mockImplementation(async (patch) => patch);
    localStorage.setItem('watchlist.auth-changed', 'luis');
    on.online!();
    on.pagehide!();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(updatePrefs).not.toHaveBeenCalled();
    (await pref(account({}), 'watchlist.velas.vista'))[1](['diaria']);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(updatePrefs.mock.calls).toEqual([[{ 'watchlist.velas.vista': ['diaria'] }]]);
  });

  it.each([400, 409])('un %i no se repite, y lo que iba con lo rechazado sí se guarda', async (status) => {
    updatePrefs.mockImplementation(async (patch) => { if (INDICATORS in patch) throw new ApiError(status); return patch; });
    const { isSaving } = await import('./saving.ts');
    const qc = account({});
    (await pref(qc))[1](['malo']);
    (await pref(qc, FILTERS))[1](['USD']);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(updatePrefs.mock.calls.slice(1)).toEqual([[{ [INDICATORS]: ['malo'] }], [{ [FILTERS]: ['USD'] }]]);
    expect(isSaving()).toBe(false);
  });

  it('sin saber lo de la cuenta y con el almacenamiento lleno se ve lo elegido, y no se da por leída', async () => {
    localStorage.setItem = () => { throw new Error('lleno'); };
    const qc = new QueryClient();
    (await pref(qc))[1](['macd']);
    expect((await pref(qc))[0]).toEqual(['macd']);
    expect(qc.getQueryData(['prefs'])).toBeUndefined();
  });
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// El cliente real toca `window` al cargarse: aquí solo importa qué se manda a la cuenta.
const updatePrefs = vi.hoisted(() => vi.fn(async (patch: Record<string, unknown>) => patch));
class ApiError extends Error { constructor(public status: number) { super('x'); } }
const toast = vi.hoisted(() => vi.fn());
const prefs = vi.hoisted(() => vi.fn());
const demo = vi.hoisted(() => ({ on: false, session: true }));
vi.mock('../api/client.ts', () => ({
  api: { updatePrefs, prefs }, ApiError, AUTH_CHANGED: 'watchlist.auth-changed', LS_PENDING_PREFS: 'pendientes',
  get DEMO() { return demo.on; }, sessionHinted: () => demo.session,
}));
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

  it('al restaurar una copia, lo elegido y aún sin enviar no la pisa después', async () => {
    localStorage.setItem('watchlist.auth-changed', 'ana');
    localStorage.setItem('watchlist.preferencias.cuenta', 'ana');
    localStorage.setItem(INDICATORS, '["rsi"]');
    const { discardPending, uploadLocalPrefs } = await import('./accountPrefs.ts');
    uploadLocalPrefs(new QueryClient(), {});
    discardPending();
    await vi.runAllTimersAsync();
    expect(updatePrefs).not.toHaveBeenCalled();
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

  it.each([[0, true], [401, true], [403, false], [408, true], [413, false], [429, true]])('ante un %i, una hora después sigue pendiente: %s; sin repetirse en bucle', async (status, pending) => {
    updatePrefs.mockRejectedValue(new ApiError(status));
    const { isSaving } = await import('./saving.ts');
    (await pref(account({ [INDICATORS]: ['rsi'] })))[1](['macd']);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(isSaving()).toBe(pending);
    expect(updatePrefs.mock.calls.length).toBeLessThanOrEqual(pending ? 63 : 1);
  });

  it('dos cambios con uno rechazado: ni se pierde el bueno ni se repite el malo al volver la red', async () => {
    updatePrefs.mockImplementation(async (patch) => { if (INDICATORS in patch) throw new ApiError(403); return patch; });
    const qc = account({});
    (await pref(qc))[1](['malo']);
    (await pref(qc, FILTERS))[1](['USD']);
    await vi.advanceTimersByTimeAsync(5_000);
    updatePrefs.mockClear();
    on.online!();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(updatePrefs).not.toHaveBeenCalled();
    expect(qc.getQueryData(['prefs'])).toMatchObject({ [FILTERS]: ['USD'] });
  });

  it('lo pendiente ilegible o a medias se ignora sin romper el arranque', async () => {
    for (const raw of ['{', '5', 'null', JSON.stringify({ account: 'ana', values: null }), JSON.stringify({ account: 'ana', values: { [INDICATORS]: 7, 'cartera.session': { value: 'x', at: 1 } } })]) {
      const m = await reopen();
      localStorage.setItem('pendientes', raw);
      const qc = account({});
      expect(() => { m.restorePending(qc, 'ana'); m.settlePending(qc, {}); }).not.toThrow();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(updatePrefs).not.toHaveBeenCalled();
    }
  });

  it('sin saber lo de la cuenta y con el almacenamiento lleno se ve lo elegido, y no se da por leída', async () => {
    localStorage.setItem = () => { throw new Error('lleno'); };
    const qc = new QueryClient();
    (await pref(qc))[1](['macd']);
    expect((await pref(qc))[0]).toEqual(['macd']);
    expect(qc.getQueryData(['prefs'])).toBeUndefined();
  });

  it('un envío cada vez: un intento que falla tarde no pisa lo elegido después', async () => {
    let fail = (_: unknown) => {};
    updatePrefs.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    const qc = account({});
    (await pref(qc))[1](['rsi']);
    await vi.advanceTimersByTimeAsync(1_000);
    (await pref(qc))[1](['macd']);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(updatePrefs).toHaveBeenCalledTimes(1);
    fail(new ApiError(503));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(updatePrefs.mock.calls.slice(1)).toEqual([[{ [INDICATORS]: ['macd'] }]]);
  });

  it('la respuesta del primero llega con otro ya elegido: se ve y se guarda el segundo', async () => {
    let answer = (_: Record<string, unknown>) => {};
    updatePrefs.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const qc = account({});
    (await pref(qc))[1](['rsi']);
    await vi.advanceTimersByTimeAsync(1_000);
    (await pref(qc))[1](['macd']);
    await vi.advanceTimersByTimeAsync(1_000);
    answer({ [INDICATORS]: ['rsi'] });
    await vi.advanceTimersByTimeAsync(0);
    expect((await pref(qc))[0]).toEqual(['macd']);
    expect(updatePrefs.mock.calls.slice(1)).toEqual([[{ [INDICATORS]: ['macd'] }]]);
    expect(stored()).toEqual({});
  });

  const stored = () => JSON.parse(localStorage.getItem('pendientes') ?? '{"values":null}').values;
  /** Cierra la app sin red con un cambio hecho y la vuelve a abrir. */
  async function reopen(id = 'ana') {
    vi.clearAllTimers();
    vi.resetModules();
    updatePrefs.mockReset().mockImplementation(async (patch) => patch);
    const m = await import('./accountPrefs.ts');
    localStorage.setItem('watchlist.auth-changed', id);
    m.claimLocalPrefs(id);
    return m;
  }
  async function leaveOffline() {
    offline();
    localStorage.setItem('watchlist.preferencias.cuenta', 'ana');
    (await pref(account({ [INDICATORS]: ['rsi'] })))[1](['macd']);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(stored()[INDICATORS].value).toEqual(['macd']);
  }

  it('cerrada sin red: al reabrir se ve, no se envía sin comparar y luego se guarda', async () => {
    await leaveOffline();
    const m = await reopen();
    const qc = account({ [INDICATORS]: ['rsi'] });
    m.restorePending(qc, 'ana');
    expect((await pref(qc))[0]).toEqual(['macd']);
    on.online!();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(updatePrefs).not.toHaveBeenCalled();
    m.settlePending(qc, { [INDICATORS]: ['rsi'] });
    await vi.advanceTimersByTimeAsync(0);
    expect(updatePrefs.mock.calls).toEqual([[{ [INDICATORS]: ['macd'] }]]);
    expect(stored()).toEqual({});
  });

  it('si otro dispositivo la ha cambiado entretanto, se queda lo de la cuenta', async () => {
    await leaveOffline();
    const m = await reopen();
    const qc = account({ [INDICATORS]: ['atr'] });
    m.restorePending(qc, 'ana');
    m.settlePending(qc, { [INDICATORS]: ['atr'] });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(updatePrefs).not.toHaveBeenCalled();
    expect((await pref(qc))[0]).toEqual(['atr']);
    expect(stored()).toEqual({});
  });

  it('un envío cuya respuesta se perdió no se toma por un cambio de otro dispositivo', async () => {
    await leaveOffline();
    (await pref(account({ [INDICATORS]: ['macd'] })))[1](['atr']);
    const m = await reopen();
    const qc = account({});
    m.restorePending(qc, 'ana');
    m.settlePending(qc, { [INDICATORS]: ['macd'] });
    await vi.advanceTimersByTimeAsync(0);
    expect(updatePrefs.mock.calls).toEqual([[{ [INDICATORS]: ['atr'] }]]);
  });

  it('sin arranque conjunto se pregunta antes de enviar, y solo con la sesión de esa cuenta', async () => {
    await leaveOffline();
    const m = await reopen();
    prefs.mockReset().mockResolvedValue({ [INDICATORS]: ['rsi'] });
    const qc = account({});
    m.restorePending(qc, 'ana');
    qc.setQueryData(['session'], { user: { id: 'luis' } });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(prefs).not.toHaveBeenCalled();
    qc.setQueryData(['session'], { user: { id: 'ana' } });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(prefs).toHaveBeenCalled();
    expect(updatePrefs.mock.calls).toEqual([[{ [INDICATORS]: ['macd'] }]]);
  });

  it('otra cuenta no lo ve ni lo envía, y se borra', async () => {
    await leaveOffline();
    const m = await reopen('luis');
    const qc = account({});
    m.restorePending(qc, 'luis');
    m.settlePending(qc, {});
    m.uploadLocalPrefs(qc, {});
    await vi.advanceTimersByTimeAsync(120_000);
    expect((await pref(qc))[0]).toEqual(['de serie']);
    expect(updatePrefs).not.toHaveBeenCalled();
    expect(localStorage.getItem('pendientes')).toBeNull();
  });

  it('la demo no lo recupera ni guarda lo suyo; con la sesión cerrada tampoco se vuelve a guardar', async () => {
    await leaveOffline();
    const before = localStorage.getItem('pendientes');
    demo.on = true;
    const m = await reopen();
    const qc = account({});
    m.restorePending(qc, 'ana');
    (await pref(qc))[1](['demo']);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(localStorage.getItem('pendientes')).toBe(before);
    demo.on = false;
    await reopen();
    localStorage.removeItem('pendientes');
    demo.session = false;
    (await pref(account({})))[1](['tarde']);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(localStorage.getItem('pendientes')).toBeNull();
    demo.session = true;
  });

  it('dos pestañas: lo enviado o cambiado después en la otra manda', async () => {
    await leaveOffline();
    const values = stored();
    values[INDICATORS] = { ...values[INDICATORS], value: ['de la otra'], at: Date.now() + 1 };
    localStorage.setItem('pendientes', JSON.stringify({ account: 'ana', values }));
    updatePrefs.mockReset().mockImplementation(async (patch) => patch);
    on.online!();
    await vi.advanceTimersByTimeAsync(0);
    expect(updatePrefs.mock.calls).toEqual([[{ [INDICATORS]: ['de la otra'] }]]);
    offline();
    (await pref(account({})))[1](['x']);
    await vi.advanceTimersByTimeAsync(1_000);
    localStorage.setItem('pendientes', JSON.stringify({ account: 'ana', values: {} }));
    updatePrefs.mockReset().mockImplementation(async (patch) => patch);
    on.online!();
    await vi.advanceTimersByTimeAsync(0);
    expect(updatePrefs).not.toHaveBeenCalled();
  });
});

describe('las claves que se guardan en la cuenta', () => {
  it('todas las de `useAccountPref` están en la lista: si no, pasarían a la siguiente cuenta de este navegador', async () => {
    const { isSyncedKey } = await import('./accountPrefs.ts');
    const texts = import.meta.glob<string>('../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });
    const sources = Object.entries(texts).filter(([f]) => !/\.test\.|accountPrefs\.ts$/.test(f)).map(([f, code]) => ({ f, code }));
    const all = sources.map((s) => s.code).join('\n');
    /** Texto, plantilla o constante con uno de ellos: se mira su principio. Lo que no se sepa leer, falla. */
    const literal = (arg: string, code: string): string | undefined => {
      const direct = /^['"`]([^'"`$]+)/.exec(arg)?.[1];
      if (direct || !/^\w+$/.test(arg)) return direct;
      const own = new RegExp(`const ${arg}\\b[^=]*= ([^;]+);`);
      const value = (own.exec(code) ?? own.exec(all))?.[1];
      return value === undefined ? undefined : literal(value, code);
    };
    // Las que llegan de fuera: `sortKey` y el `storageKey` de cada tabla.
    const found: string[] = [];
    const unread: string[] = [];
    for (const { f, code } of sources) {
      const uses = [...code.matchAll(/\b(?:useAccountPref|usePersisted)(?:<(?:[^<>()]|<[^<>]*>|\([^()]*\))*>)?\(\s*([^,]+),/g)].map((m) => m[1]!)
        .concat([...code.matchAll(/storageKey=(?:"([^"]+)"|\{([^}]+)\})/g)].map((m) => (m[1] ? `'${m[1]}'` : m[2]!)));
      for (const arg of uses) {
        if (arg === 'storageKey') continue;
        const call = /^(\w+)\(/.exec(arg)?.[1];
        const body = call && new RegExp(`${call} = \\([^)]*\\)[^=]*=>\\s*([^;]+);`).exec(all)?.[1];
        const key = literal(body ?? arg, code);
        if (key === undefined) unread.push(`${f}: ${arg}`);
        else found.push(key);
      }
    }
    expect(unread).toEqual([]);
    expect(found.length).toBeGreaterThan(35);
    expect(found.filter((k) => !isSyncedKey(k))).toEqual([]);
  });
});

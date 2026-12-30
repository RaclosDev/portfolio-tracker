/**
 * Sesión del cliente de la API con `fetch` simulado: el refresco del token es uno solo aunque fallen varias
 * peticiones a la vez, y una sesión perdida lleva a la pantalla de entrada sin dejar marcas de sesión.
 */
import type { ChartDrawing } from '@/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readableError } from '../lib/errorMessage.ts';

const remember = vi.fn(async () => {});
const forget = vi.fn(async () => {});
vi.mock('../lib/pushAccount.ts', () => ({ rememberPushAccount: remember, forgetPushAccount: forget }));

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, v: string) { this.map.set(k, v); }
  removeItem(k: string) { this.map.delete(k); }
}

const USER = { id: 'u-1', email: 'ana@ejemplo.test', googleLinked: false };
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Handler = (url: string, init: RequestInit) => Promise<Response> | Response;
let handler: Handler;
let calls: { url: string; auth: string | null }[];
let events: string[];
let storage: MemoryStorage;

async function load() {
  vi.resetModules();
  return import('./client.ts');
}

beforeEach(() => {
  calls = [];
  events = [];
  storage = new MemoryStorage();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('document', { visibilityState: 'visible' });
  vi.stubGlobal('window', {
    location: { pathname: '/', replace: vi.fn() },
    dispatchEvent: (e: Event) => { events.push(e.type); return true; },
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ url, auth: headers.Authorization ?? null });
    return handler(url, init);
  }));
  remember.mockClear();
  forget.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const refreshes = () => calls.filter((c) => c.url === '/api/auth/session/refresh').length;

describe('cliente de la API: sesión', () => {
  it('varios 401 a la vez lanzan un solo refresco y cada petición se repite con el token nuevo', async () => {
    const { api } = await load();
    let release!: () => void;
    const refreshDone = new Promise<void>((r) => { release = r; });
    handler = async (url, init) => {
      const auth = (init.headers as Record<string, string> | undefined)?.Authorization;
      if (url === '/api/auth/password/login') return json(200, { accessToken: 'viejo', user: USER });
      if (url === '/api/auth/session/refresh') {
        await refreshDone;
        return json(200, { accessToken: 'nuevo', user: USER });
      }
      return auth === 'Bearer nuevo' ? json(200, [{ url }]) : json(401, { error: 'Token caducado' });
    };
    await api.login('ana@ejemplo.test', 'x');
    expect(storage.getItem('cartera.session')).toBe('1');
    expect(remember).toHaveBeenCalledWith('u-1');

    const pending = Promise.all([api.lists(), api.alerts(), api.touchedOrders()]);
    // Que lleguen los tres 401 antes de que termine el refresco.
    await vi.waitFor(() => expect(refreshes()).toBe(1));
    await new Promise((r) => setTimeout(r, 0));
    release();
    const results = await pending;

    expect(results.map((r) => (r as unknown as { url: string }[])[0]!.url)).toEqual(['/api/lists', '/api/alerts', '/api/orders/touched']);
    expect(refreshes()).toBe(1);
    expect(calls.filter((c) => c.auth === 'Bearer viejo').map((c) => c.url).sort()).toEqual(['/api/alerts', '/api/lists', '/api/orders/touched']);
    expect(calls.filter((c) => c.auth === 'Bearer nuevo')).toHaveLength(3);
    expect(events).toEqual([]);

    // Pasado el refresco, otro 401 vuelve a refrescar: no se queda la promesa vieja.
    let expired = true;
    handler = (url, init) => {
      if (url === '/api/auth/session/refresh') return json(200, { accessToken: 'otro', user: USER });
      const auth = (init.headers as Record<string, string>).Authorization;
      if (expired && auth === 'Bearer nuevo') { expired = false; return json(401, { error: 'Token caducado' }); }
      return json(200, []);
    };
    await api.lists();
    expect(refreshes()).toBe(2);
  });

  it('sesión perdida: el refresco da 401, se avisa a la app y se borran las marcas de sesión', async () => {
    const { api, ApiError, SESSION_LOST, LS_SNAPSHOT, LS_HISTORY, LS_HISTORY_FILTERED, LS_SEEN } = await load();
    storage.setItem('cartera.session', '1');
    storage.setItem(LS_SNAPSHOT, '{"lista":1}');
    storage.setItem(LS_HISTORY, '{"evolucion":1}');
    storage.setItem(LS_HISTORY_FILTERED, '{"evolucion":2}');
    storage.setItem(LS_SEEN, '{"dividendos":1}');
    handler = (url) => (url === '/api/auth/session/refresh' ? json(401, { error: 'Sin sesión' }) : json(401, { error: 'Tienes que iniciar sesión' }));

    const error = await api.lists().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as InstanceType<typeof ApiError>).status).toBe(401);
    expect(events).toEqual([SESSION_LOST]);
    expect(storage.getItem('cartera.session')).toBeNull();
    expect(storage.getItem(LS_SNAPSHOT)).toBeNull();
    expect(storage.getItem(LS_HISTORY)).toBeNull();
    expect(storage.getItem(LS_HISTORY_FILTERED)).toBeNull();
    expect(storage.getItem(LS_SEEN)).toBeNull();
    expect(forget).toHaveBeenCalled();
    // Con la marca de sesión, el refresco va antes de la primera petición (no se gasta una petición en un 401 seguro);
    // la petición sale igual, sin token, y su 401 lanza otro intento que confirma la pérdida.
    expect(calls.map((c) => c.url)).toEqual(['/api/auth/session/refresh', '/api/lists', '/api/auth/session/refresh']);
    expect(calls[1]!.auth).toBeNull();
  });

  it('sin conexión al refrescar no cierra la sesión: lanza y conserva la marca', async () => {
    const { api, ApiError } = await load();
    storage.setItem('cartera.session', '1');
    handler = (url) => (url === '/api/auth/session/refresh' ? json(503, { error: 'Mantenimiento' }) : json(200, []));
    const error = await api.lists().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as InstanceType<typeof ApiError>).status).toBe(503);
    expect(storage.getItem('cartera.session')).toBe('1');
    expect(events).toEqual([]);
    expect(forget).not.toHaveBeenCalled();
  });

  it('las rutas de acceso no llevan el token ni refrescan con un 401', async () => {
    const { api, ApiError } = await load();
    handler = (url) => (url === '/api/auth/password/login'
      ? json(200, { accessToken: 't1', user: USER })
      : json(401, { error: 'Correo o contraseña incorrectos' }));
    await api.login('ana@ejemplo.test', 'bien');
    const error = await api.register('otro@ejemplo.test', 'mal').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as Error).message).toBe('Correo o contraseña incorrectos');
    expect(calls.every((c) => c.auth === null)).toBe(true);
    expect(refreshes()).toBe(0);
    expect(events).toEqual([]);
  });

  it('sin marca de sesión no se refresca al arrancar y el usuario llega con el token', async () => {
    const { api } = await load();
    handler = (url) => {
      if (url === '/api/auth/config') return json(200, { googleClientId: null, registrationEnabled: true });
      if (url === '/api/auth/session/refresh') return json(200, { accessToken: 't', user: USER });
      return json(500, { error: 'no debería pedirse' });
    };
    expect(await api.session()).toEqual({ googleClientId: null, registrationEnabled: true, authenticated: false, user: null });
    expect(refreshes()).toBe(0);

    storage.setItem('cartera.session', '1');
    const { api: fresh } = await load();
    expect(await fresh.session()).toMatchObject({ authenticated: true, user: USER });
    // El usuario venía con el token: no se pide /api/users/me.
    expect(calls.map((c) => c.url)).not.toContain('/api/users/me');
  });

  it('un error de validación trae los campos que fallan', async () => {
    const { api, ApiError } = await load();
    handler = () => json(400, { error: 'Datos no válidos', issues: [{ path: 'name', message: 'Obligatorio' }] });
    const error = (await api.createList('').catch((e: unknown) => e)) as InstanceType<typeof ApiError>;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(400);
    expect(error.issues).toEqual([{ path: 'name', message: 'Obligatorio' }]);
  });

  it('cerrar sesión borra el token aunque el servidor falle', async () => {
    const { api } = await load();
    handler = (url) => (url === '/api/auth/password/login' ? json(200, { accessToken: 't', user: USER }) : json(500, { error: 'Caído' }));
    await api.login('ana@ejemplo.test', 'x');
    await expect(api.logout()).rejects.toThrow('Caído');
    expect(storage.getItem('cartera.session')).toBeNull();
    // Sin token, la siguiente petición sale sin Authorization.
    handler = () => json(200, []);
    await api.lists();
    expect(calls.at(-1)!.auth).toBeNull();
  });
});

describe('cliente de la API: versión de los dibujos', () => {
  const drawing = { id: 'a', type: 'hline', points: [{ t: '2026-11-17', p: 10.5 }] } as unknown as ChartDrawing;
  const withTag = (status: number, body: unknown, etag?: string) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...(etag ? { ETag: etag } : {}) } });

  it('guardar manda en If-Match la versión leída y, después, la que dejó el último guardado', async () => {
    const { api } = await load();
    const sent: (string | undefined)[] = [];
    handler = (_url, init) => {
      if (init.method === 'GET') return withTag(200, [drawing], '"1"');
      sent.push((init.headers as Record<string, string>)['If-Match']);
      return withTag(200, [drawing], `"${sent.length + 1}"`);
    };
    await api.drawings('SAN.MC');
    await api.saveDrawings('SAN.MC', [drawing]);
    await api.saveDrawings('SAN.MC', []);
    // La versión es de cada valor: en otro que no se ha leído no va.
    await api.saveDrawings('ITX.MC', [drawing]);
    expect(sent).toEqual(['"1"', '"2"', undefined]);
  });

  it('un 409 llega como error y, tras volver a leer, se guarda con la versión nueva', async () => {
    const { api, ApiError } = await load();
    let server = '"1"';
    handler = (_url, init) => {
      if (init.method === 'GET') return withTag(200, [drawing], server);
      return (init.headers as Record<string, string>)['If-Match'] === server ? withTag(200, [], '"3"') : withTag(409, { error: 'Han cambiado en otro dispositivo' });
    };
    await api.drawings('SAN.MC');
    server = '"2"';
    const error = await api.saveDrawings('SAN.MC', []).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as InstanceType<typeof ApiError>).status).toBe(409);
    await api.drawings('SAN.MC');
    await expect(api.saveDrawings('SAN.MC', [])).resolves.toEqual([]);
  });
});

describe('cliente de la API: tope de tiempo', () => {
  it('una lectura sin respuesta se corta a los 45 s, ni antes ni nunca', async () => {
    vi.useFakeTimers();
    try {
      // AbortSignal.timeout usa un reloj propio: aquí, con el simulado.
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
        const c = new AbortController();
        setTimeout(() => c.abort(new DOMException('Tiempo agotado', 'TimeoutError')), ms);
        return c.signal;
      });
      const { api } = await load();
      handler = (_url, init) => new Promise((_, reject) => { init.signal?.addEventListener('abort', () => reject(init.signal!.reason as Error)); });
      let failed: string | null = null;
      void api.lists().catch((e: Error) => { failed = e.name; });
      await vi.advanceTimersByTimeAsync(44_000);
      expect(failed).toBeNull();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(failed).toBe('TimeoutError');
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });
});

describe('cliente de la API: la hora del servidor', () => {
  afterEach(() => { vi.useRealTimers(); });
  const NOW = Date.parse('2026-12-30T10:00:00Z');
  const HOUR = 3600_000;
  it.each([
    ['5 min adelantado', 300_000, 0], ['un día adelantado', 24 * HOUR, 0], ['5 min atrasado', -300_000, 0],
    ['adelantado y con precios de hace 14 h', 300_000, 14 * HOUR], ['en hora y con precios de hace 14 h', 0, 14 * HOUR],
  ])('reloj %s: la edad de los precios es la de verdad', async (_, ahead, age) => {
    const { api } = await load();
    vi.useFakeTimers({ now: NOW + ahead, toFake: ['Date'] });
    const view = { operations: [], instruments: [], quotes: {}, generatedAt: new Date(NOW - age).toISOString() };
    const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { Date: new Date(NOW).toUTCString() } });
    handler = (url) => answer(url.includes('bootstrap') ? { settings: {}, lists: [], portfolio: view, watchlist: null } : { ...view, throttledUntil: new Date(NOW + 60_000).toISOString() });
    const portfolio = await api.portfolio();
    for (const { generatedAt } of [portfolio, (await api.bootstrap(null, 'cartera')).portfolio]) expect(Date.now() - Date.parse(generatedAt)).toBe(age);
    expect(Date.parse(portfolio.throttledUntil!) - Date.now()).toBe(60_000);
  });

  it('una respuesta lenta no es un reloj cambiado, y sin cabecera no se toca nada', async () => {
    const { api } = await load();
    const generatedAt = new Date(NOW - 5_000).toISOString();
    vi.useFakeTimers({ now: NOW + 20_000, toFake: ['Date'] });
    for (const headers of [{ Date: new Date(NOW).toUTCString() }, undefined]) {
      handler = () => new Response(JSON.stringify({ operations: [], instruments: [], quotes: {}, generatedAt }), { headers });
      expect((await api.portfolio()).generatedAt).toBe(generatedAt);
    }
  });
});

describe('cliente de la API: escrituras', () => {
  it('borrar lo que ya no está es haberlo borrado', async () => {
    const { api } = await load();
    handler = () => json(404, { error: 'No encontrado.' });
    for (const gone of [api.deleteItem(1), api.deleteList(1), api.deleteOperation(1)]) await expect(gone).resolves.toBeUndefined();
    handler = () => json(409, { error: 'Ha cambiado.' });
    await expect(api.deleteItem(1)).rejects.toThrow('Ha cambiado.');
  });

  const timeout = () => { throw Object.assign(new Error('signal timed out'), { name: 'TimeoutError' }); };

  it('sin respuesta no afirma que no se ha guardado; una lectura conserva su error', async () => {
    const { api, ApiError, isUnconfirmed } = await load();
    for (const fail of [timeout, () => { throw new TypeError('Failed to fetch'); }, () => new Response('<html>', { status: 502 })]) {
      handler = fail;
      const error = await api.createList('x').catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(isUnconfirmed(error)).toBe(true);
      expect((error as Error).message).toContain('no se sabe si se ha guardado');
    }
    handler = timeout;
    expect(isUnconfirmed(await api.lists().catch((e: unknown) => e))).toBe(false);
  });

  it('sin red desde antes de enviar, dice que no se ha guardado', async () => {
    const { api, isUnconfirmed } = await load();
    vi.stubGlobal('navigator', { onLine: false });
    handler = () => { throw new TypeError('Failed to fetch'); };
    const error = await api.createList('x').catch((e: unknown) => e);
    expect((error as Error).message).toContain('Sin conexión');
    expect(isUnconfirmed(error)).toBe(false);
  });

  it('guardar tiene tope de tiempo; importar y restaurar, uno mucho más largo', async () => {
    const { api } = await load();
    const limits: number[] = [];
    const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => { limits.push(ms); return new AbortController().signal; });
    handler = () => json(200, {});
    await api.createList('x');
    await api.importBackup({} as never);
    await api.restoreSnapshot(3);
    await api.importCartera({} as never);
    await api.importRows(1, []);
    spy.mockRestore();
    expect(limits).toEqual([45_000, 600_000, 600_000, 600_000, 600_000]);
  });

  it('entiende los fallos de validación del servidor («campo: mensaje»)', async () => {
    const { api } = await load();
    handler = () => json(400, { error: 'Revisa los datos enviados.', issues: ['operation.shares: Indica cuántas acciones', 'operation · amountEur: Indica el importe', 'instrument · currency: No vale', 'Fila 3 · symbol: es obligatorio', 'Sin campo'] });
    const error = (await api.createList('').catch((e: unknown) => e)) as { issues: unknown };
    expect(error.issues).toEqual([{ path: 'operation.shares', message: 'Indica cuántas acciones' }, { path: 'amountEur', message: 'Indica el importe' },
      { path: 'currency', message: 'No vale' }, { path: '', message: 'Fila 3 · symbol: es obligatorio' }, { path: '', message: 'Sin campo' }]);
  });

  it('el alta lleva su identificador y el borrado, la versión que se abrió', async () => {
    const { api } = await load();
    const seen: RequestInit[] = [];
    handler = (_url, init) => { seen.push(init); return init.method === 'DELETE' ? new Response(null, { status: 204 }) : json(201, {}); };
    await api.createOperation({} as never, undefined, 'id-1');
    await api.deleteOperation(7, 3);
    expect(JSON.parse(seen[0]!.body as string)).toMatchObject({ clientId: 'id-1' });
    expect((seen[1]!.headers as Record<string, string>)['If-Match']).toBe('"3"');
  });

  it('con la sesión perdida no insiste hasta que alguien vuelve a entrar', async () => {
    const { api } = await load();
    handler = () => json(401, { error: 'Sin sesión' });
    await expect(api.lists()).rejects.toThrow();
    const before = calls.length;
    await expect(api.lists()).rejects.toThrow('La sesión ha caducado');
    expect(calls).toHaveLength(before);
    // Otra pestaña ha entrado: su cookie vale aquí.
    storage.setItem('cartera.session', '1');
    handler = (url) => (url === '/api/auth/session/refresh' ? json(200, { accessToken: 't', user: USER }) : json(200, []));
    expect(await api.lists()).toEqual([]);
  });
});

describe('cada guardado ante cada respuesta', () => {
  type Api = Awaited<ReturnType<typeof load>>['api'];
  const SAVES: [string, 'alta' | 'cambio', (api: Api) => Promise<unknown>][] = [
    ['operación nueva', 'alta', (api) => api.createOperation({} as never, undefined, 'id-1')],
    ['operación cambiada', 'cambio', (api) => api.updateOperation(1, {} as never)],
    ['operación borrada', 'cambio', (api) => api.deleteOperation(1, 2)],
    ['bróker de varias', 'alta', (api) => api.setBroker([1], 'ING')],
    ['datos de un valor', 'cambio', (api) => api.updateInstrument('A', {})],
    ['importar operaciones', 'alta', (api) => api.importCartera({} as never)],
    ['valor vigilado nuevo', 'alta', (api) => api.createItem({} as never)],
    ['valor vigilado cambiado', 'cambio', (api) => api.updateItem(1, {})],
    ['valor vigilado borrado', 'cambio', (api) => api.deleteItem(1)],
    ['lista nueva', 'alta', (api) => api.createList('x')],
    ['lista renombrada', 'cambio', (api) => api.renameList(1, 'x')],
    ['lista borrada', 'cambio', (api) => api.deleteList(1)],
    ['importar una lista', 'alta', (api) => api.importRows(1, [])],
    ['ajustes', 'cambio', (api) => api.updateSettings({})],
    ['preferencias y efectivo', 'cambio', (api) => api.updatePrefs({})],
    ['orden descartada', 'cambio', (api) => api.dismissTouchedOrder(1)],
    ['valor visitado', 'alta', (api) => api.visit({ symbol: 'A' } as never)],
    ['visitado quitado', 'cambio', (api) => api.unvisit('A')],
    ['dibujos', 'cambio', (api) => api.saveDrawings('A', [])],
    ['copia importada', 'alta', (api) => api.importBackup({} as never)],
    ['copia restaurada', 'alta', (api) => api.restoreSnapshot(1)],
  ];
  /** Una sola carga: volver a cargarlo en cada caso era lo que tardaba. */
  let m: Awaited<ReturnType<typeof load>>;
  beforeEach(async () => { m ??= await load(); });
  const run = async (save: (api: Api) => Promise<unknown>, answer: Handler) => {
    handler = (url, init) => (url === '/api/auth/password/login' || url === '/api/auth/session/refresh' ? json(200, { accessToken: 't', user: USER }) : answer(url, init));
    await m.api.login('a', 'b');
    calls.length = 0;
    const error = (await save(m.api).then(() => null, (e: unknown) => e)) as InstanceType<typeof m.ApiError>;
    return { error, unconfirmed: m.isUnconfirmed(error), sent: calls.filter((c) => c.url !== '/api/auth/session/refresh').length };
  };

  it.each(SAVES)('%s: 403, 409, 429, 500 y 503 llegan con su motivo y no se repiten solos', async (_, __, save) => {
    for (const status of [403, 409, 429, 500, 503]) {
      const { error, unconfirmed, sent } = await run(save, () => json(status, { error: 'motivo' }));
      expect([error.status, error.message, unconfirmed, sent]).toEqual([status, 'motivo', false, 1]);
    }
  });

  it('lo que no guarda nada deja que su pantalla diga qué ha fallado', async () => {
    for (const act of [(api: Api) => api.closeAllSessions(), (api: Api) => api.deleteAccount({ password: 'x' }), (api: Api) => api.pushTest(), (api: Api) => api.checkAlerts()]) {
      for (const answer of [() => { throw new TypeError('Failed to fetch'); }, () => new Response('<html>', { status: 502 })]) {
        expect(readableError((await run(act, answer)).error)).toBeNull();
      }
    }
  });

  it.each(SAVES)('%s: sin respuesta, un 502 de por medio o la red cortada: solo un alta queda en duda', async (_, kind, save) => {
    for (const answer of [() => { throw new TypeError('Failed to fetch'); }, () => new Response('<html>', { status: 502 })]) {
      const { error, unconfirmed, sent } = await run(save, answer);
      expect([error.status, unconfirmed, sent]).toEqual([0, kind === 'alta', 1]);
    }
  });

  it.each(SAVES)('%s: con el token caducado se renueva y se repite una sola vez', async (_, __, save) => {
    let first = true;
    const ok = await run(save, () => { if (first) { first = false; return json(401, {}); } return json(200, []); });
    expect([ok.error, ok.sent]).toEqual([null, 2]);
    const lost = await run(save, () => json(401, { error: 'no' }));
    expect([lost.error.status, lost.sent]).toEqual([401, 2]);
  });

  it('si en otra pestaña ha entrado otra cuenta, nada se guarda en la suya', async () => {
    for (const [name, , save] of SAVES) {
      handler = () => json(200, { accessToken: 'ana', user: USER });
      await m.api.login('a', 'b');
      handler = (url, init) => (url === '/api/auth/session/refresh' ? json(200, { accessToken: 'luis', user: { ...USER, id: 'u-2' } })
        : (init.headers as Record<string, string>).Authorization === 'Bearer luis' ? json(200, []) : json(401, {}));
      // Al renovar el token caducado, y después, con el nuevo ya puesto.
      await expect(save(m.api), name).rejects.toMatchObject({ status: 401 });
      await expect(save(m.api), name).rejects.toThrow('otra cuenta');
    }
    expect(calls.filter((c) => c.auth === 'Bearer luis')).toEqual([]);
  });
});

describe('guardados que cambian la pantalla', () => {
  it('lo del propio móvil no cuenta; crear una lista, sí, mientras no contesta', async () => {
    const { api } = await load();
    const { isWriting } = await import('./userData.ts');
    const during: boolean[] = [];
    handler = () => { during.push(isWriting()); return json(200, {}); };
    await api.nativeProbe('t').catch(() => undefined);
    await api.androidAppVersion(4).catch(() => undefined);
    await api.createList('Bancos').catch(() => undefined);
    expect(during).toEqual([false, false, true]);
    expect(isWriting()).toBe(false);
  });
});

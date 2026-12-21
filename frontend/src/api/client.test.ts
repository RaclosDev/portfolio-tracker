/**
 * Sesión del cliente de la API con `fetch` simulado: el refresco del token es uno solo aunque fallen varias
 * peticiones a la vez, y una sesión perdida lleva a la pantalla de entrada sin dejar marcas de sesión.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
    const { api, ApiError, SESSION_LOST, LS_SNAPSHOT } = await load();
    storage.setItem('cartera.session', '1');
    storage.setItem(LS_SNAPSHOT, '{"lista":1}');
    handler = (url) => (url === '/api/auth/session/refresh' ? json(401, { error: 'Sin sesión' }) : json(401, { error: 'Tienes que iniciar sesión' }));

    const error = await api.lists().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as InstanceType<typeof ApiError>).status).toBe(401);
    expect(events).toEqual([SESSION_LOST]);
    expect(storage.getItem('cartera.session')).toBeNull();
    expect(storage.getItem(LS_SNAPSHOT)).toBeNull();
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

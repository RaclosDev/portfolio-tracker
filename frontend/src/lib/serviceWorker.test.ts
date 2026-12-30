import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import swSource from '../../public/sw.js?raw';
import { clearBadge, forgetPushAccount, rememberPushAccount } from './pushAccount.ts';

/** Carga `public/sw.js` con un `self` simulado y devuelve lo necesario para lanzarle pushes. */
function loadServiceWorker(fetchImpl: (request: unknown) => Promise<Response> = async () => new Response('ok'), more: object = {}) {
  const handlers: Record<string, (event: unknown) => void> = {};
  const showNotification = vi.fn(async () => {});
  const setAppBadge = vi.fn(async (_n: number) => {});
  const windows: { url: string; visibilityState?: string; focus: () => Promise<unknown>; postMessage: ReturnType<typeof vi.fn> }[] = [];
  const self = {
    addEventListener: (type: string, handler: (event: unknown) => void) => { handlers[type] = handler; },
    registration: { showNotification },
    navigator: { setAppBadge },
    clients: {
      claim: async () => {},
      matchAll: async () => windows,
      openWindow: vi.fn(async (_url: string) => null),
    },
    skipWaiting: async () => {},
    location: { origin: 'https://cartera.test' },
    ...more,
  };
  new Function('self', 'indexedDB', 'URL', 'fetch', swSource)(self, indexedDB, URL, fetchImpl);
  async function push(payload: object | string) {
    const waiting: Promise<unknown>[] = [];
    const data = typeof payload === 'string' ? payload : JSON.stringify(payload);
    handlers.push!({
      data: { json: () => JSON.parse(data), text: () => data },
      waitUntil: (promise: Promise<unknown>) => { waiting.push(promise); },
    });
    await Promise.all(waiting);
  }
  async function click(url: string) {
    const waiting: Promise<unknown>[] = [];
    handlers.notificationclick!({
      notification: { close: () => {}, data: { url } },
      waitUntil: (promise: Promise<unknown>) => { waiting.push(promise); },
    });
    await Promise.all(waiting);
  }
  /** Pide una página o un recurso; undefined si el service worker no responde (va a la red tal cual). */
  async function request(mode: string, method = 'GET', path = '/lista/4'): Promise<Response | undefined> {
    let answer: Promise<Response> | undefined;
    handlers.fetch!({ request: { mode, method, url: `https://cartera.test${path}` }, preloadResponse: Promise.resolve(undefined), respondWith: (p: Promise<Response>) => { answer = p; } });
    return answer;
  }
  return { push, click, request, showNotification, setAppBadge, windows, openWindow: self.clients.openWindow };
}

const aviso = { title: 'ACME', body: 'Ha tocado tu nivel', tag: 'a1', url: '/lista', accountId: 'cuenta-1' };

describe('service worker: avisos push', () => {
  beforeEach(async () => { await forgetPushAccount(); });

  it('enseña el aviso si la sesión abierta es la de la cuenta del aviso', async () => {
    await rememberPushAccount('cuenta-1');
    const sw = loadServiceWorker();
    await sw.push(aviso);
    expect(sw.showNotification).toHaveBeenCalledTimes(1);
    expect(sw.showNotification).toHaveBeenCalledWith('ACME', expect.objectContaining({
      body: 'Ha tocado tu nivel', tag: 'a1', data: { url: '/lista' },
    }));
  });

  it('no lo enseña si la sesión abierta es de otra cuenta', async () => {
    await rememberPushAccount('cuenta-2');
    const sw = loadServiceWorker();
    await sw.push(aviso);
    expect(sw.showNotification).not.toHaveBeenCalled();
  });

  it('no lo enseña sin sesión (no hay cuenta anotada o se ha cerrado)', async () => {
    const sw = loadServiceWorker();
    await sw.push(aviso);
    expect(sw.showNotification).not.toHaveBeenCalled();

    await rememberPushAccount('cuenta-1');
    await forgetPushAccount();
    await sw.push(aviso);
    expect(sw.showNotification).not.toHaveBeenCalled();
  });

  it('no lo enseña si el aviso no trae cuenta', async () => {
    await rememberPushAccount('cuenta-1');
    const sw = loadServiceWorker();
    await sw.push({ title: 'ACME', body: 'x' });
    expect(sw.showNotification).not.toHaveBeenCalled();
  });
});

describe('service worker: número en el icono', () => {
  beforeEach(async () => { await forgetPushAccount(); });

  it('cuenta los avisos distintos hasta que se abre la app', async () => {
    await rememberPushAccount('cuenta-1');
    const sw = loadServiceWorker();
    await sw.push(aviso);
    await sw.push(aviso);
    await sw.push({ ...aviso, tag: 'a2' });
    expect(sw.setAppBadge.mock.calls.map(([n]) => n)).toEqual([1, 1, 2]);
    await clearBadge();
    await sw.push({ ...aviso, tag: 'a3' });
    expect(sw.setAppBadge).toHaveBeenLastCalledWith(1);
  });

  it('con la app delante no suma, y lo de otra cuenta tampoco', async () => {
    await rememberPushAccount('cuenta-1');
    const sw = loadServiceWorker();
    await sw.push({ ...aviso, accountId: 'cuenta-2' });
    sw.windows.push({ url: 'https://cartera.test/', visibilityState: 'visible', focus: async () => null, postMessage: vi.fn() });
    await sw.push(aviso);
    expect(sw.showNotification).toHaveBeenCalledTimes(1);
    expect(sw.setAppBadge).not.toHaveBeenCalled();
  });

  it('si el número falla, el aviso sale igual', async () => {
    await rememberPushAccount('cuenta-1');
    const sw = loadServiceWorker();
    sw.setAppBadge.mockRejectedValueOnce(new Error('no'));
    await sw.push(aviso);
    expect(sw.showNotification).toHaveBeenCalledTimes(1);
  });
});

describe('service worker: pulsar un aviso', () => {
  it('con la app abierta, la trae al frente y le pide ir a la dirección del aviso', async () => {
    const sw = loadServiceWorker();
    const postMessage = vi.fn();
    const win = { url: 'https://cartera.test/cartera', focus: async () => win, postMessage };
    sw.windows.push(win);
    await sw.click('/lista/4');
    expect(postMessage).toHaveBeenCalledWith({ type: 'notification-open', url: 'https://cartera.test/lista/4' });
    expect(sw.openWindow).not.toHaveBeenCalled();
  });

  it('la demo y las páginas legales no cuentan como app abierta', async () => {
    const sw = loadServiceWorker();
    const open = (url: string) => {
      const win = { url: `https://cartera.test${url}`, focus: async () => win, postMessage: vi.fn() };
      sw.windows.push(win);
      return win;
    };
    const others = ['/demo', '/demo/lista/4', '/privacidad.html'].map(open);
    await sw.click('/lista/4');
    expect(sw.openWindow).toHaveBeenCalledWith('https://cartera.test/lista/4');
    const app = open('/cartera');
    await sw.click('/lista/4');
    expect(app.postMessage).toHaveBeenCalledOnce();
    for (const win of others) expect(win.postMessage).not.toHaveBeenCalled();
  });

  it('sin la app abierta, la abre en esa dirección; nunca en otro sitio', async () => {
    const sw = loadServiceWorker();
    await sw.click('/lista/4');
    expect(sw.openWindow).toHaveBeenCalledWith('https://cartera.test/lista/4');
    await sw.click('https://otro.example/phishing');
    expect(sw.openWindow).toHaveBeenLastCalledWith('https://cartera.test/');
  });
});

describe('service worker: sin conexión', () => {
  it('con red, la página llega del servidor tal cual (no se guarda nada)', async () => {
    const sw = loadServiceWorker(async () => new Response('la app', { status: 200 }));
    const res = await sw.request('navigate');
    expect(await res!.text()).toBe('la app');
  });

  it('si falla la red al abrir una página, enseña el aviso de sin conexión con «Reintentar»', async () => {
    const sw = loadServiceWorker(async () => { throw new TypeError('Failed to fetch'); });
    const res = await sw.request('navigate');
    expect(res!.status).toBe(503);
    expect(await res!.text()).toContain('Reintentar');
  });

  it('sin red, los ficheros salen de lo guardado aunque el navegador haya parado antes el service worker', async () => {
    const caches = { open: async () => ({ match: async () => new Response('guardado') }) };
    const down = async () => { throw new TypeError('Failed to fetch'); };
    const off = loadServiceWorker(down, { caches, navigator: { onLine: false } });
    expect(await (await off.request('cors', 'GET', '/assets/a.js'))!.text()).toBe('guardado');
    const on = loadServiceWorker(down, { caches, navigator: { onLine: true } });
    expect(await on.request('cors', 'GET', '/assets/a.js')).toBeUndefined();
  });

  it('no toca las llamadas a la API ni los recursos', async () => {
    const sw = loadServiceWorker();
    expect(await sw.request('cors')).toBeUndefined();
    expect(await sw.request('navigate', 'POST')).toBeUndefined();
  });
});

describe('service worker: la app guardada', () => {
  const PAGE = (entry: string) => `<script type="module" src="${entry}"></script>`;
  /** Una caché con lo justo: guarda por ruta. */
  function fakeCaches(full = false) {
    const store = new Map<string, string>();
    const path = (r: unknown) => new URL(typeof r === 'string' ? r : (r as { url: string }).url, 'https://cartera.test').pathname;
    const cache = {
      match: async (r: unknown) => (store.has(path(r)) ? new Response(store.get(path(r))) : undefined),
      put: async (r: unknown, res: Response) => { if (full) throw new Error('lleno'); store.set(path(r), await res.text()); },
      delete: async (r: unknown) => store.delete(path(r)),
      keys: async () => [...store.keys()].map((p) => ({ url: `https://cartera.test${p}` })),
    };
    return { store, caches: { open: async () => cache } };
  }
  /** `Response` de verdad no deja decir su tipo. */
  const reply = (body: string, type: string, more: object = {}) => Object.assign(Object.create(null) as Response, {
    status: 200, type: 'basic', redirected: false, headers: new Headers({ 'Content-Type': type }), text: async () => body, ...more,
  }, { clone() { return this; } });
  async function save(sw: { message: (data: unknown) => Promise<void> }, entry: string, ...urls: string[]) {
    await sw.message({ type: 'save-shell', entry, urls: [entry, ...urls] });
  }
  function load(net: (url: string) => Response | Promise<Response>, full = false) {
    const box = fakeCaches(full);
    const handlers: Record<string, (e: unknown) => void> = {};
    const self = {
      addEventListener: (type: string, h: (e: unknown) => void) => { handlers[type] = h; }, caches: box.caches,
      registration: {}, navigator: {}, clients: {}, skipWaiting: async () => {}, location: { origin: 'https://cartera.test' },
    };
    new Function('self', 'indexedDB', 'URL', 'fetch', swSource)(self, indexedDB, URL, async (r: string | { url: string }) => net(typeof r === 'string' ? r : r.url));
    return {
      store: box.store,
      message: async (data: unknown) => { let work: Promise<unknown> | undefined; handlers.message!({ data, waitUntil: (p: Promise<unknown>) => { work = p; } }); await work; },
      open: async (path: string, cache = 'default') => {
        let answer: Promise<Response> | undefined;
        handlers.fetch!({ request: { mode: 'navigate', method: 'GET', cache, url: `https://cartera.test${path}` }, resultingClientId: 'c', preloadResponse: Promise.resolve(undefined), respondWith: (p: Promise<Response>) => { answer = p; } });
        return (await answer!).text();
      },
      asset: async (path: string) => {
        let answer: Promise<Response> | undefined;
        handlers.fetch!({ clientId: 'c', request: { mode: 'cors', method: 'GET', url: `https://cartera.test${path}` }, respondWith: (p: Promise<Response>) => { answer = p; } });
        return (await answer!).text();
      },
    };
  }
  describe('con una red que no contesta', () => {
    afterEach(() => { vi.useRealTimers(); });
    /** Guarda la app y deja la red colgada; `wait` pasa el tiempo. */
    async function hang(edit: (store: Map<string, string>) => void = () => undefined) {
      await rememberPushAccount('cuenta-1');
      const net = { stuck: false, late: [] as ((r: Response) => void)[] };
      const ok = server({ entry: '/assets/a1.js' });
      const sw = load((url) => (net.stuck ? new Promise<Response>((done) => { net.late.push(done); }) : ok(url)));
      await save(sw, '/assets/a1.js', '/assets/ficha1.js');
      edit(sw.store);
      net.stuck = true;
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      return { sw, net };
    }
    const realTimeout = setTimeout;
    const soon = () => new Promise((done) => { realTimeout(done, 20); });

    it('a los cinco segundos abre con la app guardada, y sus ficheros salen sin pedirlos', async () => {
      const { sw } = await hang();
      let page: string | undefined;
      const opening = sw.open('/cartera').then((p) => { page = p; });
      vi.advanceTimersByTime(4_900);
      await soon();
      expect(page).toBeUndefined();
      vi.advanceTimersByTime(200);
      await opening;
      expect(page).toBe(PAGE('/assets/a1.js'));
      expect(await sw.asset('/assets/ficha1.js')).toBe('fichero /assets/ficha1.js');
    });

    it.each([
      ['le falta un fichero de arranque', '/cartera', 'default', (s: Map<string, string>) => { s.delete('/assets/a1.js'); }],
      ['se recarga a mano', '/cartera', 'no-cache', () => undefined],
      ['es una página legal', '/privacidad.html', 'default', () => undefined],
    ])('si %s, espera a la red como siempre', async (_, path, cache, edit) => {
      const { sw, net } = await hang(edit);
      let page: string | undefined;
      const opening = sw.open(path, cache).then((p) => { page = p; });
      vi.advanceTimersByTime(20_000);
      await soon();
      await soon();
      expect(page).toBeUndefined();
      net.late.forEach((done) => { done(reply('la de ahora', 'text/html')); });
      await opening;
      expect(page).toBe('la de ahora');
    });
  });

  const server = (state: { entry: string; down?: boolean; gone?: string[] }) => (url: string) => {
    if (state.down) throw new TypeError('sin red');
    const path = new URL(url, 'https://cartera.test').pathname;
    if (!path.startsWith('/assets/')) return reply(PAGE(state.entry), 'text/html');
    return state.gone?.includes(path) ? reply('', 'application/json', { status: 404 }) : reply(`fichero ${path}`, 'text/javascript');
  };

  it('con cuenta abierta y sin red, salen la página y sus ficheros; en la demo o sin cuenta, el aviso', async () => {
    await rememberPushAccount('cuenta-1');
    const state = { entry: '/assets/a1.js', down: false };
    const sw = load(server(state));
    await save(sw, '/assets/a1.js', '/assets/ficha1.js');
    state.down = true;
    expect(await sw.open('/cartera')).toBe(PAGE('/assets/a1.js'));
    expect(await sw.asset('/assets/ficha1.js')).toBe('fichero /assets/ficha1.js');
    expect(await sw.open('/demo/cartera')).toContain('Reintentar');
    await forgetPushAccount();
    expect(await sw.open('/cartera')).toContain('Reintentar');
  });

  it('sin red y con un fichero de arranque perdido, el aviso y no una pantalla en blanco', async () => {
    await rememberPushAccount('cuenta-1');
    const state = { entry: '/assets/a1.js', down: false };
    const sw = load(server(state));
    await save(sw, '/assets/a1.js');
    sw.store.delete('/assets/a1.js');
    state.down = true;
    expect(await sw.open('/cartera')).toContain('Reintentar');
  });

  it('lo abierto más tarde se añade a lo guardado de la misma versión', async () => {
    const sw = load(server({ entry: '/assets/a1.js' }));
    await save(sw, '/assets/a1.js');
    await save(sw, '/assets/a1.js', '/assets/ajustes1.js');
    expect([...sw.store.keys()].sort()).toEqual(['/', '/assets/a1.js', '/assets/ajustes1.js']);
  });

  it('versión nueva: sustituye a la anterior entera; una pestaña vieja o un trozo que ya no existe no la estropean', async () => {
    const state = { entry: '/assets/a1.js', gone: [] as string[] };
    const sw = load(server(state));
    await save(sw, '/assets/a1.js', '/assets/ficha1.js');
    state.entry = '/assets/a2.js';
    state.gone = ['/assets/ajustes1.js', '/assets/ficha2.js'];
    await save(sw, '/assets/a1.js', '/assets/ajustes1.js');
    await save(sw, '/assets/a2.js', '/assets/ficha2.js');
    expect(sw.store.get('/')).toBe(PAGE('/assets/a1.js'));
    expect(sw.store.has('/assets/ficha1.js')).toBe(true);
    state.gone = [];
    await save(sw, '/assets/a2.js', '/assets/ficha2.js');
    expect([...sw.store.keys()].sort()).toEqual(['/', '/assets/a2.js', '/assets/ficha2.js']);
  });

  it('la página de una wifi, un corte a mitad o el disco lleno no dejan una app a medias', async () => {
    const wifi = load((url) => reply('entra en la wifi', 'text/html', { redirected: !url.includes('assets') }));
    await save(wifi, '/assets/a1.js');
    expect(wifi.store.size).toBe(0);
    const cut = load((url) => { if (url === '/') throw new TypeError('corte'); return reply('x', 'text/javascript'); });
    await save(cut, '/assets/a1.js');
    expect(cut.store.has('/')).toBe(false);
    const full = load(server({ entry: '/assets/a1.js' }), true);
    await save(full, '/assets/a1.js');
    expect(full.store.size).toBe(0);
  });

  it('no guarda ficheros de fuera de la app', async () => {
    const sw = load(server({ entry: '/assets/a1.js' }));
    await save(sw, '/assets/a1.js', 'https://otro.test/x.js');
    await sw.message({ type: 'otra-cosa' });
    expect(sw.store.size).toBe(0);
  });
});

import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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

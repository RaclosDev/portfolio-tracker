import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/client.ts', () => ({
  api: {
    pushKey: vi.fn(async () => ({ publicKey: 'BBBB', enabled: true })),
    pushSubscribe: vi.fn(async () => ({ ok: true })),
    pushUnsubscribe: vi.fn(async () => ({ ok: true })),
  },
}));

import { api } from '../api/client.ts';
import { disablePush, notificationPath, rearmPush } from './push.ts';

// Sin DOM en las pruebas: almacenamiento, ventana y navegador mínimos.
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});
vi.stubGlobal('window', globalThis);
vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/140' });

let current: { endpoint: string; unsubscribe: () => Promise<boolean>; toJSON: () => unknown } | null;

function installBrowser(permission: NotificationPermission) {
  const pushManager = {
    getSubscription: vi.fn(async () => current),
    subscribe: vi.fn(async () => {
      current = sub('https://push.example/nuevo');
      return current;
    }),
  };
  const reg = { pushManager };
  Object.assign(navigator, {
    serviceWorker: { register: vi.fn(async () => reg), getRegistration: vi.fn(async () => reg), ready: Promise.resolve(reg) },
  });
  Object.assign(globalThis, {
    PushManager: function PushManager() {},
    Notification: { permission, requestPermission: vi.fn(async () => permission) },
    matchMedia: () => ({ matches: false }),
  });
}

const sub = (endpoint: string) => ({
  endpoint,
  unsubscribe: vi.fn(async () => {
    current = null;
    return true;
  }),
  toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
});

describe('avisos al cerrar sesión y volver a entrar', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });
  afterEach(() => localStorage.clear());

  it('el dispositivo que tenía los avisos los recupera solo al volver a entrar', async () => {
    installBrowser('granted');
    current = sub('https://push.example/viejo');
    await disablePush({ rearm: true });
    expect(api.pushUnsubscribe).toHaveBeenCalledWith('https://push.example/viejo');
    expect(current).toBeNull();

    expect(await rearmPush()).toBe(true);
    expect(api.pushSubscribe).toHaveBeenCalledTimes(1);
    // Solo una vez: la marca se consume.
    expect(await rearmPush()).toBe(false);
  });

  it('no se reactivan si se quitaron a mano o el permiso ya no está concedido', async () => {
    installBrowser('granted');
    current = sub('https://push.example/viejo');
    await disablePush();
    expect(await rearmPush()).toBe(false);

    installBrowser('default');
    current = sub('https://push.example/otro');
    await disablePush({ rearm: true });
    expect(await rearmPush()).toBe(false);
    expect(api.pushSubscribe).not.toHaveBeenCalled();
  });
});

describe('aviso pulsado con la app abierta', () => {
  const origin = 'https://cartera.test';
  it('va a la ruta del aviso dentro de la app', () => {
    expect(notificationPath({ type: 'notification-open', url: `${origin}/lista/4` }, origin)).toBe('/lista/4');
  });
  it('ignora otros mensajes y direcciones de otro sitio', () => {
    expect(notificationPath({ type: 'otra-cosa', url: `${origin}/lista/4` }, origin)).toBeNull();
    expect(notificationPath({ type: 'notification-open', url: 'https://otro.example/x' }, origin)).toBeNull();
    expect(notificationPath(null, origin)).toBeNull();
  });
});

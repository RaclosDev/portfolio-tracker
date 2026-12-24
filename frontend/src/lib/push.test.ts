import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/client.ts', () => ({
  api: {
    pushKey: vi.fn(async () => ({ publicKey: 'BBBB', enabled: true })),
    pushSubscribe: vi.fn(async () => ({ ok: true })),
    pushUnsubscribe: vi.fn(async () => ({ ok: true })),
    pushDeviceHere: vi.fn(async (): Promise<{ id: number | null }> => ({ id: 1 })),
    removeDevice: vi.fn(async () => undefined),
  },
}));

import { api } from '../api/client.ts';
import { activeSubscription, disablePush, enablePush, notificationPath, pausePush, rearmPush, removePushDevice } from './push.ts';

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

/** Lo que hace `signOut` cuando la sesión se cierra bien. */
const signedOut = async () => (await pausePush())?.drop();

describe('avisos al cerrar sesión y volver a entrar', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });
  afterEach(() => localStorage.clear());

  it('el dispositivo que tenía los avisos los recupera solo al volver a entrar', async () => {
    installBrowser('granted');
    current = sub('https://push.example/viejo');
    await signedOut();
    expect(api.pushUnsubscribe).toHaveBeenCalledWith('https://push.example/viejo');
    expect(current).toBeNull();

    expect(await rearmPush()).toBe(true);
    expect(api.pushSubscribe).toHaveBeenCalledTimes(1);
    // Solo una vez: la marca se consume.
    expect(await rearmPush()).toBe(false);
  });

  it('si la sesión no se cierra, sigue recibiéndolos con la misma suscripción', async () => {
    installBrowser('granted');
    current = sub('https://push.example/viejo');
    await (await pausePush())!.restore();
    expect(current?.endpoint).toBe('https://push.example/viejo');
    expect(vi.mocked(api.pushSubscribe).mock.lastCall![0].endpoint).toBe('https://push.example/viejo');
    // No queda apuntado para reactivarse: si luego los quita a mano, no vuelven.
    expect(await rearmPush()).toBe(false);
  });

  it('no se reactivan si se quitaron a mano o el permiso ya no está concedido', async () => {
    installBrowser('granted');
    current = sub('https://push.example/viejo');
    await disablePush();
    expect(await rearmPush()).toBe(false);

    installBrowser('default');
    current = sub('https://push.example/otro');
    await signedOut();
    expect(await rearmPush()).toBe(false);
    expect(api.pushSubscribe).not.toHaveBeenCalled();
  });
});

describe('el servidor ya no tiene este navegador en la cuenta', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    installBrowser('granted');
    current = sub('https://push.example/viejo');
  });

  it('no cuenta como activo, y sin poder preguntar se queda como estaba', async () => {
    expect((await activeSubscription())?.endpoint).toBe('https://push.example/viejo');
    vi.mocked(api.pushDeviceHere).mockResolvedValueOnce({ id: null });
    expect(await activeSubscription()).toBeNull();
    vi.mocked(api.pushDeviceHere).mockRejectedValueOnce(new Error('sin red'));
    expect((await activeSubscription())?.endpoint).toBe('https://push.example/viejo');
  });

  it('activar pide una suscripción nueva, y si seguía apuntado aprovecha la que hay', async () => {
    expect(await enablePush()).toBeNull();
    expect(vi.mocked(api.pushSubscribe).mock.lastCall![0].endpoint).toBe('https://push.example/viejo');
    vi.mocked(api.pushDeviceHere).mockResolvedValueOnce({ id: null });
    expect(await enablePush()).toBeNull();
    expect(vi.mocked(api.pushSubscribe).mock.lastCall![0].endpoint).toBe('https://push.example/nuevo');
  });

  it('al salir no se apunta para volver solo', async () => {
    vi.mocked(api.pushDeviceHere).mockResolvedValueOnce({ id: null });
    await signedOut();
    expect(await rearmPush()).toBe(false);
  });

  it('quitarlo de la lista da de baja el navegador solo si es este', async () => {
    await removePushDevice(2);
    expect(current).not.toBeNull();
    await removePushDevice(1);
    expect(current).toBeNull();
    expect(api.removeDevice).toHaveBeenCalledTimes(2);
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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * La web dentro de la app de Android de Google Play: lo que la app manda en la URL al abrirla
 * (androidApp.ts), el acceso con Google nativo (androidGoogleSignIn.ts) y los avisos nativos
 * (nativePush.ts). Los tests corren en Node: se simula lo justo del navegador.
 */

const api = vi.hoisted(() => ({
  nativeSubscribe: vi.fn(async () => ({ ok: true })),
  nativeUnsubscribe: vi.fn(async () => ({ ok: true })),
  nativeProbe: vi.fn(async () => ({ probe: 'p1' })),
  nativeProbeResult: vi.fn(async () => ({ enabled: false as boolean | null })),
}));
vi.mock('../api/client.ts', () => ({ api }));
vi.mock('./push.ts', () => ({ disablePush: vi.fn(async () => {}) }));
vi.mock('./errorReporting.ts', () => ({ reportClientError: vi.fn() }));

const ORIGIN = 'https://cartera.raclos.es';
const APP_REFERRER = 'android-app://es.raclos.cartera.twa/';

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, String(value)),
    removeItem: (key: string) => void values.delete(key),
    clear: () => values.clear(),
  };
}

let current: URL;
const assign = vi.fn();
const dispatched: string[] = [];

/** Abre `path` como lo haría la app (o una pestaña de Chrome, según el referrer). */
function open(path: string, referrer = APP_REFERRER) {
  current = new URL(path, ORIGIN);
  vi.stubGlobal('document', { referrer });
}

beforeEach(() => {
  vi.resetModules();
  assign.mockClear();
  dispatched.length = 0;
  Object.values(api).forEach((fn) => fn.mockClear());
  vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('sessionStorage', storage());
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 15)' });
  vi.stubGlobal('window', {
    location: {
      get href() { return current.href; },
      get pathname() { return current.pathname; },
      get search() { return current.search; },
      get hash() { return current.hash; },
      get origin() { return current.origin; },
      assign,
    },
    history: { state: null, replaceState: (_s: unknown, _t: string, url: string) => { current = new URL(url, ORIGIN); } },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: (event: Event) => dispatched.push(event.type),
    matchMedia: () => ({ matches: false }),
  });
  open('/');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const where = () => current.pathname + current.search + current.hash;

describe('androidApp', () => {
  it('reconoce la app por la URL de arranque, guarda la versión y limpia la URL', async () => {
    const app = await import('./androidApp.ts');
    open('/?app=android&login=nativo&version=1');
    app.rememberAndroidApp();
    expect(app.isAndroidApp()).toBe(true);
    expect(app.androidAppVersion()).toBe(1);
    expect(localStorage.getItem(app.NATIVE_LOGIN_KEY)).toBe('1');
    expect(where()).toBe('/');
  });

  it('una pestaña normal de Chrome no es la app', async () => {
    const app = await import('./androidApp.ts');
    open('/cartera', '');
    app.rememberAndroidApp();
    expect(app.isAndroidApp()).toBe(false);
    expect(app.androidAppOutdated()).toBe(false);
  });

  it('avisa de una versión nueva solo a las versiones anteriores a la publicada', async () => {
    const app = await import('./androidApp.ts');
    open(`/?app=android&version=${app.LATEST_ANDROID_VERSION}`);
    app.rememberAndroidApp();
    expect(app.androidAppOutdated()).toBe(false);
    localStorage.setItem('watchlist.androidAppVersion', '0');
    expect(app.androidAppOutdated()).toBe(false); // 0 no es una versión
  });

  it('apunta la versión en la cuenta una vez por visita', async () => {
    const app = await import('./androidApp.ts');
    open('/?app=android&version=1');
    app.rememberAndroidApp();
    const send = vi.fn(async () => {});
    app.reportAndroidAppVersion('cuenta-1', send);
    app.reportAndroidAppVersion('cuenta-1', send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(1);
  });
});

function base64Url(text: string) {
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const idToken = (payload: object) => `${base64Url('{"alg":"RS256"}')}.${base64Url(JSON.stringify(payload))}.firma`;

describe('androidGoogleSignIn', () => {
  it('abre la pantalla nativa con nonce, cliente y ruta de vuelta', async () => {
    const google = await import('./androidGoogleSignIn.ts');
    open('/login?next=%2Fcartera');
    google.startNativeGoogleSignIn('123-abc.apps.googleusercontent.com');
    const url = String(assign.mock.calls[0]![0]);
    expect(url).toMatch(/^intent:\/\/google\?/);
    expect(url).toContain('scheme=cartera-app;package=es.raclos.cartera.twa;');
    const query = new URLSearchParams(url.slice('intent://google?'.length, url.indexOf('#Intent')));
    expect(query.get('client')).toBe('123-abc.apps.googleusercontent.com');
    expect(query.get('nonce')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(query.get('return')).toMatch(/^\/login\?next=%2Fcartera&vuelta=/);
  });

  it('acepta el token que vuelve con el nonce pedido y lo quita de la URL', async () => {
    const google = await import('./androidGoogleSignIn.ts');
    localStorage.setItem('watchlist.androidGoogleNonce', JSON.stringify({ nonce: 'n'.repeat(20), at: Date.now() }));
    const token = idToken({ nonce: 'n'.repeat(20), sub: '1' });
    open(`/login?vuelta=abc#google-credential=${encodeURIComponent(token)}`);
    google.initAndroidGoogleSignIn();
    expect(google.takeNativeGoogleResult()).toEqual({ credential: token });
    expect(where()).toBe('/login');
    expect(google.takeNativeGoogleResult()).toBeNull();
  });

  it('descarta un token con otro nonce: nadie puede meter a otro en su cuenta con un enlace', async () => {
    const google = await import('./androidGoogleSignIn.ts');
    localStorage.setItem('watchlist.androidGoogleNonce', JSON.stringify({ nonce: 'n'.repeat(20), at: Date.now() }));
    open(`/login#google-credential=${idToken({ nonce: 'otro-nonce-del-atacante' })}`);
    google.initAndroidGoogleSignIn();
    expect(google.takeNativeGoogleResult()).toEqual({ error: 'unexpected' });
  });

  it('si el selector no está disponible, la web vuelve a su botón de Google', async () => {
    const google = await import('./androidGoogleSignIn.ts');
    open('/login#google-error=unavailable');
    google.initAndroidGoogleSignIn();
    expect(google.takeNativeGoogleResult()).toEqual({ error: 'unavailable' });
  });
});

const TOKEN = 'dXk3:APA91bFakeTokenForTests_0123456789-abcdef';

describe('nativePush', () => {
  async function launch(path: string, referrer = APP_REFERRER) {
    const app = await import('./androidApp.ts');
    const push = await import('./nativePush.ts');
    open(path, referrer);
    push.captureNativePushLaunch();
    app.rememberAndroidApp();
    return push;
  }

  it('guarda el estado y el token que manda la app y limpia la URL', async () => {
    const push = await launch(`/?app=android&version=1&avisos=si#avisos-token=${TOKEN}`);
    expect(push.nativePermission()).toBe('granted');
    expect(push.nativeToken()).toBe(TOKEN);
    expect(where()).toBe('/');
    expect(push.nativePushActive(true)).toBe(true);
    // Sin FCM en el servidor, los avisos siguen por Chrome.
    expect(push.nativePushActive(false)).toBe(false);
  });

  it('no acepta un token que no llega desde la app', async () => {
    const push = await launch(`/?avisos=si#avisos-token=${TOKEN}`, 'https://otra.web/');
    expect(push.nativeToken()).toBeNull();
  });

  it('no acepta el token de otra app cuyo paquete solo empieza igual', async () => {
    for (const referrer of ['android-app://es.raclos.cartera.twa.falsa/', 'android-app://es.raclos.cartera.twafalsa']) {
      vi.resetModules();
      const push = await launch(`/?app=android&version=1&avisos=si#avisos-token=${TOKEN}`, referrer);
      expect(push.nativeToken()).toBeNull();
    }
    vi.resetModules();
    // El referrer de la app, con y sin barra final, sí vale.
    expect((await launch(`/?avisos=si#avisos-token=${TOKEN}`, 'android-app://es.raclos.cartera.twa')).nativeToken()).toBe(TOKEN);
  });

  it('una app compilada sin Firebase no cuenta nada: los avisos van por Chrome', async () => {
    const push = await launch('/?app=android&version=1');
    expect(push.nativePushActive(true)).toBe(false);
  });

  it('registra el móvil en el servidor una sola vez y lo olvida al cerrar sesión', async () => {
    const push = await launch(`/?app=android&version=1&avisos=si#avisos-token=${TOKEN}`);
    expect(await push.syncNativeDevice('ana')).toBe(true);
    expect(await push.syncNativeDevice('ana')).toBe(true);
    expect(api.nativeSubscribe).toHaveBeenCalledTimes(1);
    expect(push.nativeRegistered()).toBe(true);
    await push.forgetNativeDevice();
    expect(api.nativeUnsubscribe).toHaveBeenCalledWith(TOKEN);
    expect(push.nativeRegistered()).toBe(false);
  });

  it('si la sesión no se llega a cerrar, el móvil sigue registrado', async () => {
    const push = await launch(`/?app=android&version=1&avisos=si#avisos-token=${TOKEN}`);
    await push.syncNativeDevice('ana');
    await (await push.forgetNativeDevice())();
    expect(api.nativeSubscribe).toHaveBeenCalledTimes(2);
    expect(push.nativeRegistered()).toBe(true);
    // Sin red no se llegó a quitar del servidor: no hay nada que volver a registrar.
    api.nativeUnsubscribe.mockRejectedValueOnce(new Error('sin red'));
    await (await push.forgetNativeDevice())();
    expect(api.nativeSubscribe).toHaveBeenCalledTimes(2);
    expect(push.nativeRegistered()).toBe(true);
  });

  it('al entrar con otra cuenta sin haber cerrado la sesión, el móvil pasa a ella', async () => {
    let push = await launch(`/?app=android&version=1&avisos=si#avisos-token=${TOKEN}`);
    await push.syncNativeDevice('ana');
    vi.resetModules();
    push = await launch('/?app=android&version=1&avisos=si');
    expect(push.nativeRegistered()).toBe(false);
    expect(await push.syncNativeDevice('luis')).toBe(true);
    expect(api.nativeSubscribe).toHaveBeenCalledTimes(2);
  });

  it('un móvil quitado de la lista de dispositivos se vuelve a registrar al abrir la app', async () => {
    let push = await launch(`/?app=android&version=1&avisos=si#avisos-token=${TOKEN}`);
    await push.syncNativeDevice('ana');
    vi.resetModules(); // otra carga: el navegador recuerda el registro, pero en el servidor ya no está
    push = await launch('/?app=android&version=1&avisos=si');
    expect(await push.syncNativeDevice('ana')).toBe(true);
    expect(api.nativeSubscribe).toHaveBeenCalledTimes(2);
  });

  it('quitado en este mismo móvil, no se vuelve a registrar al abrir la app hasta que se pide', async () => {
    let push = await launch(`/?app=android&version=1&avisos=si#avisos-token=${TOKEN}`);
    await push.syncNativeDevice('ana');
    // Se quita otro dispositivo: este sigue registrado.
    expect(await push.noteDeviceRemoved('ana')).toBe(false);
    expect(push.nativeRemoved('ana')).toBe(false);
    api.nativeProbe.mockRejectedValueOnce(Object.assign(new Error('no'), { status: 404 }));
    expect(await push.noteDeviceRemoved('ana')).toBe(true);

    vi.resetModules();
    push = await launch('/?app=android&version=1&avisos=si');
    expect(await push.syncNativeDevice('ana')).toBe(false);
    expect(api.nativeSubscribe).toHaveBeenCalledTimes(1);
    // Solo vale para esa cuenta, y se deshace con el botón.
    expect(push.nativeRemoved('luis')).toBe(false);
    expect(await push.restoreNativeDevice('ana')).toBe(true);
    expect(api.nativeSubscribe).toHaveBeenCalledTimes(2);
    expect(push.nativeRemoved('ana')).toBe(false);
  });

  it('sin poder comprobar qué dispositivo se ha quitado, no se da este por quitado', async () => {
    const push = await launch(`/?app=android&version=1&avisos=si#avisos-token=${TOKEN}`);
    await push.syncNativeDevice('ana');
    api.nativeProbe.mockRejectedValueOnce(Object.assign(new Error('no'), { status: 503 }));
    await expect(push.noteDeviceRemoved('ana')).rejects.toThrow();
    expect(push.nativeRemoved('ana')).toBe(false);
  });

  it('cierra bien la sesión con el registro que guardaba la versión anterior (solo el token)', async () => {
    const push = await launch('/?app=android&version=1&avisos=si');
    localStorage.setItem('watchlist.avisosTokenRegistrado', TOKEN);
    await push.forgetNativeDevice();
    expect(api.nativeUnsubscribe).toHaveBeenCalledWith(TOKEN);
  });

  it('al volver de los ajustes pregunta a la app y avisa si ha cambiado', async () => {
    vi.useFakeTimers();
    try {
      const push = await launch(`/?app=android&version=1&avisos=si#avisos-token=${TOKEN}`);
      // Al registrarlo por primera vez ya se le pregunta, y con eso la app aprende qué cuenta hay abierta.
      await push.syncNativeDevice('ana');
      await vi.runAllTimersAsync();
      expect(api.nativeProbe).toHaveBeenCalledWith(TOKEN);
      expect(push.nativePermission()).toBe('denied');
      expect(dispatched).toContain(push.NATIVE_PUSH_CHANGED);
    } finally {
      vi.useRealTimers();
    }
  });

  const failWith = (status: number) => Object.assign(new Error('no'), { status });

  it('con el alta rechazada o sin token no dice que recibe los avisos, y lo dice cuando se registra', async () => {
    let push = await launch(`/?app=android&version=1&avisos=si#avisos-token=${TOKEN}`);
    api.nativeSubscribe.mockRejectedValueOnce(failWith(400));
    expect(push.nativeDelivery('ana')).toBe('granted'); // aún no se sabe
    await expect(push.syncNativeDevice('ana')).rejects.toThrow();
    expect(push.nativePermission()).toBe('granted');
    expect(push.nativeDelivery('ana')).toBe('default');
    expect(dispatched).toContain(push.NATIVE_PUSH_CHANGED);
    await push.syncNativeDevice('ana');
    expect(push.nativeDelivery('ana')).toBe('granted');
    expect(push.nativeDelivery('luis')).toBe('default');

    vi.resetModules();
    localStorage.clear();
    push = await launch('/?app=android&version=1&avisos=si');
    expect(await push.syncNativeDevice('ana')).toBe(false);
    expect(push.nativeDelivery('ana')).toBe('default');
  });

  it('sin red, cuenta el alta de la última vez; sin ninguna, no', async () => {
    let push = await launch(`/?app=android&version=1&avisos=si#avisos-token=${TOKEN}`);
    api.nativeSubscribe.mockRejectedValueOnce(failWith(0));
    await expect(push.syncNativeDevice('ana')).rejects.toThrow();
    expect(push.nativeDelivery('ana')).toBe('default');
    await push.syncNativeDevice('ana');
    vi.resetModules();
    push = await launch('/?app=android&version=1&avisos=si');
    api.nativeSubscribe.mockRejectedValueOnce(failWith(0));
    await expect(push.syncNativeDevice('ana')).rejects.toThrow();
    expect(push.nativeDelivery('ana')).toBe('granted');
  });

  it.each([404, 410])('si al volver el servidor no reconoce el móvil (%i), ofrece activarlo y no se registra solo', async (status) => {
    vi.useFakeTimers();
    try {
      const push = await launch(`/?app=android&version=1&avisos=si#avisos-token=${TOKEN}`);
      api.nativeProbeResult.mockResolvedValue({ enabled: true });
      await push.syncNativeDevice('ana');
      await vi.runAllTimersAsync();
      vi.advanceTimersByTime(10_000);
      api.nativeProbe.mockRejectedValueOnce(failWith(503));
      await expect(push.recheckNativeState()).rejects.toThrow();
      expect(push.nativeDelivery('ana')).toBe('granted');
      vi.advanceTimersByTime(10_000);
      api.nativeProbe.mockRejectedValueOnce(failWith(status));
      await expect(push.recheckNativeState()).rejects.toThrow();
      expect(push.nativeDelivery('ana')).toBe('default');
      expect(push.nativeRemoved('ana')).toBe(false);
      expect(api.nativeSubscribe).toHaveBeenCalledTimes(1);
    } finally {
      api.nativeProbeResult.mockResolvedValue({ enabled: false });
      vi.useRealTimers();
    }
  });

  it('dado de baja al cerrarse su sesión en otro sitio, se registra solo al volver a entrar', async () => {
    const push = await launch(`/?app=android&version=1&avisos=si#avisos-token=${TOKEN}`);
    await push.syncNativeDevice('ana');
    push.nativeSessionLost();
    expect(await push.syncNativeDevice('ana')).toBe(true);
    expect(api.nativeSubscribe).toHaveBeenCalledTimes(2);
  });

  it('al cerrar sesión solo abre la pantalla del widget en una app que sabe desconectarlo', async () => {
    const app = await import('./androidApp.ts');
    open('/?app=android&version=4');
    app.rememberAndroidApp();
    await app.disconnectWidget();
    expect(assign).not.toHaveBeenCalled();
    localStorage.setItem('watchlist.androidAppVersion', '5');
    await app.disconnectWidget();
    expect(assign).toHaveBeenCalledWith(expect.stringMatching(/^intent:\/\/widget\?desconectar=1#/));
  });

  it('activar los avisos abre la pantalla nativa con la vuelta a esta página', async () => {
    const push = await launch('/cartera?app=android&version=1&avisos=preguntar');
    push.startNativePush();
    const url = String(assign.mock.calls[0]![0]);
    expect(url).toMatch(/^intent:\/\/avisos-nativos\?return=%2Fcartera%3Fvuelta-avisos%3D/);
    expect(url).toContain('scheme=cartera-app;package=es.raclos.cartera.twa;');
  });
});

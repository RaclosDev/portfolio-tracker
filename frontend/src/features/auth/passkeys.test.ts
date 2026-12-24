import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Llaves de acceso y puerta única. Los tests corren en Node: se simula lo justo del navegador (localStorage,
 * navigator.credentials y PublicKeyCredential).
 */

const { api, FakeApiError } = vi.hoisted(() => ({
  api: {
    passkeyLoginOptions: vi.fn(),
    loginWithPasskey: vi.fn(),
    login: vi.fn(),
    register: vi.fn(),
  },
  FakeApiError: class extends Error {
    constructor(public status: number, message: string) { super(message); }
  },
}));
vi.mock('../../api/client.ts', () => ({ api, ApiError: FakeApiError }));

import {
  base64UrlToBuffer,
  bufferToBase64Url,
  cancelPendingPasskey,
  deviceName,
  getPasskey,
  isPasskeyCancel,
  MODAL_TIMEOUT_MS,
  passkeyButtonLabel,
  passkeysNeedTap,
} from './webauthn.ts';
import {
  DEVICE_KEY,
  deviceHasPasskey,
  markDeviceHasPasskey,
  notePasskeyAutoCancel,
  quickPasskeyWanted,
  shouldOpenPasskeyAutomatically,
} from './passkeyDevice.ts';
import { signInWithPasskey } from './passkeys.ts';
import { FRESH_MS, preparePasskeyTap, takePasskeyTap } from './passkeyOnTap.ts';
import { continueWithEmail } from './continueWithEmail.ts';
import { authBackground } from './authOverlay.ts';
import { offerConditionalPasskey, opensAutomatically } from './usePasskeys.ts';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const MAC_CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, String(value)),
    removeItem: (key: string) => void values.delete(key),
    clear: () => values.clear(),
  };
}

const buf = (text: string) => new TextEncoder().encode(text).buffer;
const ceremony = { requestId: 'r1', options: { publicKey: { challenge: 'AQID', rpId: 'cartera.raclos.es' } } };
const assertion = {
  type: 'public-key',
  id: 'cred',
  rawId: buf('cred'),
  response: { clientDataJSON: buf('{}'), authenticatorData: buf('a'), signature: buf('s'), userHandle: buf('u') },
  getClientExtensionResults: () => ({}),
};

/** `navigator.credentials.get` que no contesta hasta que se cancela (como Safari esperando un toque). */
function hangingGet() {
  return vi.fn((options: CredentialRequestOptions) => new Promise((_, reject) => {
    options.signal?.addEventListener('abort', () => reject(options.signal!.reason));
  }));
}

beforeEach(() => {
  vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('window', { PublicKeyCredential: function PublicKeyCredential() {} });
  vi.stubGlobal('navigator', { userAgent: ANDROID, credentials: { get: vi.fn(async () => assertion) } });
  for (const fn of Object.values(api)) fn.mockReset();
});

afterEach(() => {
  cancelPendingPasskey();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('webauthn', () => {
  it('convierte base64url a binario y de vuelta', () => {
    const bytes = new Uint8Array([0, 1, 250, 251, 252, 253, 254, 255]);
    const text = bufferToBase64Url(bytes.buffer);
    expect(text).not.toMatch(/[+/=]/);
    expect(new Uint8Array(base64UrlToBuffer(text))).toEqual(bytes);
  });

  it('en iPhone y Safari la llave solo se abre tras un toque; en Chrome y Android, sola', () => {
    expect(passkeysNeedTap(IPHONE)).toBe(true);
    expect(passkeysNeedTap(MAC_SAFARI)).toBe(true);
    expect(passkeysNeedTap(MAC_CHROME)).toBe(false);
    expect(passkeysNeedTap(ANDROID)).toBe(false);
  });

  it('el botón nombra lo que va a pedir el dispositivo', () => {
    expect(passkeyButtonLabel(IPHONE)).toBe('Entrar con Face ID o Touch ID');
    expect(passkeyButtonLabel(ANDROID)).toBe('Entrar con huella o llave de acceso');
    expect(passkeyButtonLabel(MAC_CHROME)).toBe('Entrar con Touch ID o llave de acceso');
    expect(passkeyButtonLabel(WINDOWS)).toBe('Entrar con Windows Hello o llave de acceso');
    expect(deviceName(IPHONE)).toBe('iPhone');
    expect(deviceName(WINDOWS)).toBe('Windows');
  });

  it('cerrar el diálogo del sistema no es un error', () => {
    expect(isPasskeyCancel(new DOMException('x', 'NotAllowedError'))).toBe(true);
    expect(isPasskeyCancel(new DOMException('x', 'AbortError'))).toBe(true);
    expect(isPasskeyCancel(new Error('red'))).toBe(false);
  });

  it('una petición nueva cancela la anterior: el navegador solo admite una a la vez', async () => {
    const get = hangingGet();
    vi.stubGlobal('navigator', { userAgent: IPHONE, credentials: { get } });
    const first = getPasskey(ceremony.options, { conditional: true });
    const second = getPasskey(ceremony.options);
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    expect(get.mock.calls[0]![0]).toMatchObject({ mediation: 'conditional' });
    expect(get.mock.calls[1]![0]).not.toHaveProperty('mediation');
    cancelPendingPasskey();
    await expect(second).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('si el sistema no llega a mostrar nada, la petición se rinde a los 2 minutos', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { userAgent: IPHONE, credentials: { get: hangingGet() } });
    const pending = getPasskey(ceremony.options);
    const settled = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(MODAL_TIMEOUT_MS);
    await settled;
  });
});

describe('llave en este dispositivo', () => {
  it('se abre sola hasta que la cierran dos veces seguidas, y vuelve tras entrar con ella', () => {
    expect(shouldOpenPasskeyAutomatically()).toBe(false);
    markDeviceHasPasskey();
    expect(deviceHasPasskey()).toBe(true);
    expect(quickPasskeyWanted()).toBe(true);
    notePasskeyAutoCancel();
    expect(shouldOpenPasskeyAutomatically()).toBe(true);
    notePasskeyAutoCancel();
    expect(shouldOpenPasskeyAutomatically()).toBe(false);
    expect(deviceHasPasskey()).toBe(true);
    markDeviceHasPasskey();
    expect(localStorage.getItem(DEVICE_KEY)).toBe('1');
  });

  it('en iPhone no se abre sola aunque el dispositivo tenga llave', () => {
    markDeviceHasPasskey();
    expect(opensAutomatically(ANDROID)).toBe(true);
    expect(opensAutomatically(IPHONE)).toBe(false);
  });
});

describe('signInWithPasskey', () => {
  it('con el reto ya pedido no espera al servidor antes de abrir la llave, y anota el dispositivo', async () => {
    api.loginWithPasskey.mockResolvedValue(undefined);
    expect(await signInWithPasskey({ ceremony })).toEqual({ ok: true });
    expect(api.passkeyLoginOptions).not.toHaveBeenCalled();
    expect(api.loginWithPasskey).toHaveBeenCalledWith('r1', expect.objectContaining({ id: 'cred' }));
    expect(deviceHasPasskey()).toBe(true);
  });

  it('sin reto, lo pide primero', async () => {
    api.passkeyLoginOptions.mockResolvedValue(ceremony);
    api.loginWithPasskey.mockResolvedValue(undefined);
    expect(await signInWithPasskey()).toEqual({ ok: true });
    expect(api.passkeyLoginOptions).toHaveBeenCalledOnce();
  });

  it('cerrar la llave abierta sola cuenta para dejar de abrirla', async () => {
    markDeviceHasPasskey();
    vi.stubGlobal('navigator', { userAgent: ANDROID, credentials: { get: vi.fn(async () => { throw new DOMException('x', 'NotAllowedError'); }) } });
    expect(await signInWithPasskey({ ceremony, automatic: true })).toEqual({ ok: false });
    expect(localStorage.getItem(DEVICE_KEY)).toBe('2');
  });

  it('una llave rechazada se cuenta aunque se abriera sola, y deja de pedirse', async () => {
    const error = 'No se ha podido entrar con esta llave de acceso.';
    api.loginWithPasskey.mockRejectedValue(new FakeApiError(401, error));
    for (const automatic of [false, true]) {
      markDeviceHasPasskey();
      expect(await signInWithPasskey({ ceremony, automatic })).toEqual({ ok: false, error });
      expect(deviceHasPasskey()).toBe(false);
    }
  });

  it('un fallo de red, un 429 o un 5xx no olvidan la llave ni se cuentan si se abrió sola', async () => {
    markDeviceHasPasskey();
    // Con la huella ya puesta, se dice.
    for (const [failure, error] of [[new FakeApiError(429, 'x'), 'x'], [new FakeApiError(503, 'x'), 'x'], [new TypeError('red'), 'No se ha podido entrar con la llave de acceso.']] as const) {
      api.loginWithPasskey.mockRejectedValue(failure);
      expect(await signInWithPasskey({ ceremony, automatic: true })).toEqual({ ok: false, error });
    }
    api.passkeyLoginOptions.mockRejectedValue(new FakeApiError(401, 'x'));
    expect(await signInWithPasskey({ automatic: true })).toEqual({ ok: false });
    expect(localStorage.getItem(DEVICE_KEY)).toBe('1');
  });

  it('ni la del autocompletado ni las que corta la app cuentan como cancelaciones', async () => {
    markDeviceHasPasskey();
    const get = vi.fn(async () => { throw new DOMException('x', 'NotAllowedError'); });
    vi.stubGlobal('navigator', { userAgent: IPHONE, credentials: { get } });
    await signInWithPasskey({ ceremony, automatic: true, conditional: true });
    vi.stubGlobal('navigator', { userAgent: ANDROID, credentials: { get: hangingGet() } });
    const replaced = signInWithPasskey({ ceremony, automatic: true });
    cancelPendingPasskey();
    await replaced;
    expect(localStorage.getItem(DEVICE_KEY)).toBe('1');
  });
});

describe('la llave en el autocompletado del correo', () => {
  let visible: string;
  let onVisibility: () => void;
  const offer = async (get: unknown) => {
    vi.useFakeTimers();
    visible = 'visible';
    vi.stubGlobal('document', {
      get visibilityState() { return visible; },
      addEventListener: (_: string, listener: () => void) => { onVisibility = listener; },
      removeEventListener: () => undefined,
    });
    vi.stubGlobal('navigator', { userAgent: IPHONE, credentials: { get } });
    api.passkeyLoginOptions.mockResolvedValue(ceremony);
    const controller = new AbortController();
    const onRejected = vi.fn();
    const onSignedIn = vi.fn();
    offerConditionalPasskey(controller.signal, onRejected, onSignedIn);
    await vi.advanceTimersByTimeAsync(0);
    return { controller, onRejected, onSignedIn };
  };

  it('renueva el reto cada 4 minutos con la pestaña a la vista, y al volver a ella', async () => {
    const { controller } = await offer(hangingGet());
    const asked = () => api.passkeyLoginOptions.mock.calls.length;
    expect(asked()).toBe(1);
    await vi.advanceTimersByTimeAsync(FRESH_MS + 10_000);
    expect(asked()).toBe(2);
    visible = 'hidden';
    await vi.advanceTimersByTimeAsync(5 * FRESH_MS);
    expect(asked()).toBe(2);
    visible = 'visible';
    onVisibility();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(asked()).toBe(3);
    controller.abort();
    await vi.advanceTimersByTimeAsync(5 * FRESH_MS);
    expect(asked()).toBe(3);
  });

  it('se vuelve a ofrecer tras un fallo, sin insistir sin fin', async () => {
    const { controller } = await offer(vi.fn(async () => { throw new DOMException('x', 'NotAllowedError'); }));
    await vi.advanceTimersByTimeAsync(FRESH_MS - 1_000);
    expect(api.passkeyLoginOptions).toHaveBeenCalledTimes(4);
    controller.abort();
  });

  it('una llave rechazada se cuenta y se puede elegir otra', async () => {
    api.loginWithPasskey.mockRejectedValueOnce(new FakeApiError(401, 'No vale')).mockResolvedValue(undefined);
    const { onRejected, onSignedIn } = await offer(vi.fn(async () => assertion));
    expect(onRejected).toHaveBeenCalledWith('No vale');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(onSignedIn).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(5 * FRESH_MS);
    expect(api.passkeyLoginOptions).toHaveBeenCalledTimes(2);
  });
});

describe('«Entrar» con llave en el mismo toque', () => {
  it('tiene un reto listo, lo gasta una vez y deja de valer pasados 4 minutos', async () => {
    vi.useFakeTimers();
    api.passkeyLoginOptions.mockResolvedValueOnce(ceremony).mockResolvedValue({ ...ceremony, requestId: 'r2' });
    const stop = preparePasskeyTap();
    await vi.advanceTimersByTimeAsync(0);
    expect(takePasskeyTap()).toBe(ceremony);
    expect(takePasskeyTap()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(0);
    vi.setSystemTime(Date.now() + FRESH_MS + 1);
    expect(takePasskeyTap()).toBeUndefined();
    stop();
  });
});

describe('continueWithEmail (puerta única)', () => {
  const unauthorized = () => new FakeApiError(401, 'Correo o contraseña incorrectos');

  it('con una cuenta existente, entra', async () => {
    api.login.mockResolvedValue(undefined);
    await continueWithEmail('a@b.es', 'una contraseña', true);
    expect(api.register).not.toHaveBeenCalled();
  });

  it('con un correo nuevo, crea la cuenta con esa contraseña', async () => {
    api.login.mockRejectedValue(unauthorized());
    api.register.mockResolvedValue(undefined);
    await continueWithEmail('nuevo@b.es', 'una frase bastante larga', true);
    expect(api.register).toHaveBeenCalledWith('nuevo@b.es', 'una frase bastante larga');
  });

  it('si el correo ya tenía cuenta, lo que fallaba era la contraseña', async () => {
    api.login.mockRejectedValue(unauthorized());
    api.register.mockRejectedValue(new FakeApiError(409, 'Ya existe una cuenta con ese correo. Inicia sesión.'));
    await expect(continueWithEmail('a@b.es', 'una frase bastante larga', true)).rejects.toThrow('Correo o contraseña incorrectos');
  });

  it('con una contraseña corta no intenta crear la cuenta y explica el mínimo', async () => {
    api.login.mockRejectedValue(unauthorized());
    await expect(continueWithEmail('nueva@b.es', 'corta', true)).rejects.toThrow(/al menos 12 caracteres/);
    expect(api.register).not.toHaveBeenCalled();
  });

  it('con otra contraseña mala para un correo que ya tiene cuenta no se vuelve a pedir el alta', async () => {
    api.login.mockRejectedValue(unauthorized());
    api.register.mockRejectedValue(new FakeApiError(409, 'Ya existe'));
    for (let i = 0; i < 6; i++) await expect(continueWithEmail('con-cuenta@b.es', 'una frase bastante larga', true)).rejects.toThrow('Correo o contraseña incorrectos');
    expect(api.register).toHaveBeenCalledTimes(1);
  });

  it('sin registro abierto o ante otro error, no crea nada', async () => {
    api.login.mockRejectedValue(unauthorized());
    await expect(continueWithEmail('a@b.es', 'una frase bastante larga', false)).rejects.toThrow('Correo o contraseña incorrectos');
    api.login.mockRejectedValue(new FakeApiError(429, 'Demasiados intentos'));
    await expect(continueWithEmail('a@b.es', 'una frase bastante larga', true)).rejects.toThrow('Demasiados intentos');
    expect(api.register).not.toHaveBeenCalled();
  });
});

describe('authBackground', () => {
  const at = (pathname: string, state: unknown = null) => ({ pathname, search: '', hash: '', state, key: 'k' });

  it('el acceso abierto desde la portada la deja debajo', () => {
    const home = at('/');
    expect(authBackground(at('/login', { background: home }))).toBe(home);
    expect(authBackground(at('/registro', { background: home }))).toBe(home);
  });

  it('entrando directamente en /login, o con el acceso de fondo, no hay página debajo', () => {
    expect(authBackground(at('/login'))).toBeUndefined();
    expect(authBackground(at('/login', { background: at('/registro') }))).toBeUndefined();
    expect(authBackground(at('/', { background: at('/') }))).toBeUndefined();
  });
});

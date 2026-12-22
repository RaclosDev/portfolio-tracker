/**
 * Bloqueo de la app en este dispositivo: al abrirla, o al volver a ella tras un rato, pide la huella, la cara o el PIN
 * del propio dispositivo. Usa WebAuthn (el mismo diálogo del sistema que las apps), con una llave que solo sirve para
 * esto: no abre sesión ni la conoce el servidor. Protege de quien coge el móvil desbloqueado; la cuenta la protege la
 * sesión, y por eso siempre se puede salir del bloqueo cerrándola.
 */
import { AUTH_CHANGED } from '../api/client.ts';
import type { AppLockSettings } from './appLockRules.ts';
import { base64UrlToBuffer, bufferToBase64Url, passkeysSupported } from '../features/auth/webauthn.ts';

const LOCK_KEY = 'cartera.bloqueo';
/** Última vez que se usó la app en esta ventana: recargar la página no vuelve a pedir la huella. */
const SEEN_KEY = 'cartera.bloqueo.visto';
export const LOCK_CHANGED = 'cartera:bloqueo';

export function readLock(): AppLockSettings | null {
  try {
    const v = JSON.parse(localStorage.getItem(LOCK_KEY) ?? 'null') as Partial<AppLockSettings> | null;
    if (!v || typeof v.credentialId !== 'string' || typeof v.minutes !== 'number' || v.account !== localStorage.getItem(AUTH_CHANGED)) return null;
    return v as AppLockSettings;
  } catch {
    return null;
  }
}

export function saveLock(lock: AppLockSettings | null) {
  if (lock) localStorage.setItem(LOCK_KEY, JSON.stringify(lock));
  else localStorage.removeItem(LOCK_KEY);
  window.dispatchEvent(new Event(LOCK_CHANGED));
}

export function markSeen(now = Date.now()) {
  try {
    sessionStorage.setItem(SEEN_KEY, String(now));
  } catch {
    // Sin almacenamiento se pide cada vez.
  }
}

export function lastSeen(): number | null {
  const v = Number(sessionStorage.getItem(SEEN_KEY));
  return v > 0 ? v : null;
}

/** El dispositivo tiene huella, cara o PIN que el navegador puede pedir. */
export async function lockAvailable(): Promise<boolean> {
  if (!passkeysSupported()) return false;
  try {
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

/** Crea la llave del bloqueo (pide la huella) y lo activa. */
export async function enableLock(account: string, minutes = 1): Promise<void> {
  const credential = (await navigator.credentials.create({
    publicKey: {
      rp: { name: 'Portfolio Tracker' },
      user: { id: random(16), name: 'Bloqueo de la app', displayName: 'Bloqueo de la app' },
      challenge: random(32),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      // Sin guardarla como llave de acceso (donde se puede): no tiene que salir al entrar en la cuenta.
      authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'discouraged', userVerification: 'required' },
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;
  if (!credential) throw new DOMException('Sin llave', 'NotAllowedError');
  markSeen();
  saveLock({ credentialId: bufferToBase64Url(credential.rawId), account, minutes });
}

/** Pide la huella. Falla si se cancela o si el dispositivo ya no la tiene. */
export async function verifyLock(lock: AppLockSettings, signal?: AbortSignal): Promise<void> {
  const credential = (await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      allowCredentials: [{ type: 'public-key', id: base64UrlToBuffer(lock.credentialId), transports: ['internal'] }],
      userVerification: 'required',
      timeout: 60_000,
    },
    signal,
  })) as PublicKeyCredential | null;
  // El byte 32 de los datos del autenticador lleva las marcas; el bit 2 dice que se ha verificado a la persona.
  const data = credential && new Uint8Array((credential.response as AuthenticatorAssertionResponse).authenticatorData);
  if (!data || !((data[32] ?? 0) & 0x04)) throw new DOMException('Sin verificar', 'NotAllowedError');
}

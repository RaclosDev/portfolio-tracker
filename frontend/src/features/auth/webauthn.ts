/**
 * Puente entre el JSON de WebAuthn del servidor (binarios en base64url) y la API del navegador (ArrayBuffer). Sin
 * dependencias: solo convierte los campos binarios que usa el servidor.
 */

type Json = Record<string, unknown>;

/** Opciones tal como las manda el servidor: `{ publicKey: {...} }`. */
export interface BrowserOptions {
  publicKey: Json;
}

export function base64UrlToBuffer(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export function bufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const withBinaryIds = (list: unknown) =>
  Array.isArray(list) ? list.map((item: Json) => ({ ...item, id: base64UrlToBuffer(item.id as string) })) : undefined;

/** El navegador admite llaves de acceso. */
export function passkeysSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential === 'function' &&
    typeof navigator.credentials?.get === 'function'
  );
}

/** Pide al dispositivo que cree una llave y devuelve su respuesta en JSON para el servidor. */
export async function createPasskey({ publicKey }: BrowserOptions): Promise<Json> {
  const user = publicKey.user as Json;
  const credential = (await navigator.credentials.create({
    publicKey: {
      ...publicKey,
      challenge: base64UrlToBuffer(publicKey.challenge as string),
      user: { ...user, id: base64UrlToBuffer(user.id as string) },
      excludeCredentials: withBinaryIds(publicKey.excludeCredentials),
    } as unknown as PublicKeyCredentialCreationOptions,
  })) as PublicKeyCredential | null;
  if (!credential) throw new DOMException('Sin llave', 'NotAllowedError');
  const response = credential.response as AuthenticatorAttestationResponse;
  return {
    type: credential.type,
    id: credential.id,
    rawId: bufferToBase64Url(credential.rawId),
    response: {
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      attestationObject: bufferToBase64Url(response.attestationObject),
      transports: response.getTransports?.() ?? [],
    },
    clientExtensionResults: credential.getClientExtensionResults(),
  };
}

/** El navegador puede ofrecer las llaves en el autocompletado del campo de correo (mediación condicional). */
export async function conditionalPasskeysAvailable(): Promise<boolean> {
  if (!passkeysSupported()) return false;
  try {
    return (await window.PublicKeyCredential.isConditionalMediationAvailable?.()) === true;
  } catch {
    return false;
  }
}

export interface GetPasskeyOptions {
  /** En el autocompletado del campo de correo, sin abrir ningún diálogo. */
  conditional?: boolean;
  /** Para cancelar la petición. */
  signal?: AbortSignal;
}

/** La petición de llave en curso: el navegador solo admite una a la vez. */
let pendingGet: AbortController | null = null;
/** Si el sistema no llega a mostrar su diálogo, la petición no se queda colgada más de esto. */
export const MODAL_TIMEOUT_MS = 2 * 60_000;

/** Cancela la petición de llave en curso (la del autocompletado, la abierta sola o la del botón). */
export function cancelPendingPasskey(): void {
  pendingGet?.abort(new DOMException('Sustituida por otra', 'AbortError'));
  pendingGet = null;
}

/**
 * Pide al dispositivo que firme con una de sus llaves y devuelve la respuesta en JSON. Antes cancela la que hubiera
 * en curso: si no, Safari deja la nueva esperando sin mostrar nada.
 */
export async function getPasskey(
  { publicKey }: BrowserOptions,
  { conditional = false, signal }: GetPasskeyOptions = {},
): Promise<Json> {
  cancelPendingPasskey();
  const controller = new AbortController();
  pendingGet = controller;
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = conditional
    ? undefined
    : setTimeout(() => controller.abort(new DOMException('Sin respuesta', 'AbortError')), MODAL_TIMEOUT_MS);
  try {
    const credential = (await navigator.credentials.get({
      publicKey: {
        ...publicKey,
        challenge: base64UrlToBuffer(publicKey.challenge as string),
        allowCredentials: withBinaryIds(publicKey.allowCredentials),
      } as unknown as PublicKeyCredentialRequestOptions,
      ...(conditional ? { mediation: 'conditional' as CredentialMediationRequirement } : {}),
      signal: controller.signal,
    })) as PublicKeyCredential | null;
    if (!credential) throw new DOMException('Sin llave', 'NotAllowedError');
    const response = credential.response as AuthenticatorAssertionResponse;
    return {
      type: credential.type,
      id: credential.id,
      rawId: bufferToBase64Url(credential.rawId),
      response: {
        clientDataJSON: bufferToBase64Url(response.clientDataJSON),
        authenticatorData: bufferToBase64Url(response.authenticatorData),
        signature: bufferToBase64Url(response.signature),
        userHandle: response.userHandle ? bufferToBase64Url(response.userHandle) : null,
      },
      clientExtensionResults: credential.getClientExtensionResults(),
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    if (pendingGet === controller) pendingGet = null;
  }
}

/**
 * Safari (y todos los navegadores del iPhone y el iPad, que usan su motor) solo abre Face ID o Touch ID tras un
 * toque: pedir la llave sola al abrir la pantalla deja la petición colgada.
 */
export function passkeysNeedTap(userAgent = navigator.userAgent): boolean {
  return (
    /iPhone|iPad|iPod/.test(userAgent) ||
    (/Version\/[\d.]+ .*Safari\//.test(userAgent) && !/Chrome\/|Chromium|Edg\/|Android/.test(userAgent))
  );
}

/** Texto del botón según lo que el dispositivo va a pedir. */
export function passkeyButtonLabel(userAgent = navigator.userAgent): string {
  if (/iPhone|iPad|iPod/.test(userAgent)) return 'Entrar con Face ID o Touch ID';
  if (/Android/.test(userAgent)) return 'Entrar con huella o llave de acceso';
  if (/Macintosh/.test(userAgent)) return 'Entrar con Touch ID o llave de acceso';
  if (/Windows/.test(userAgent)) return 'Entrar con Windows Hello o llave de acceso';
  return 'Entrar con huella o llave de acceso';
}

/** La persona canceló el diálogo del sistema o se agotó el tiempo: no es un error que mostrar. */
export function isPasskeyCancel(error: unknown): boolean {
  return error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'AbortError');
}

/** Nombre por defecto de una llave nueva, según el dispositivo. */
export function deviceName(userAgent = navigator.userAgent): string {
  if (/iPhone/.test(userAgent)) return 'iPhone';
  if (/iPad/.test(userAgent)) return 'iPad';
  if (/Android/.test(userAgent)) return 'Android';
  if (/Macintosh/.test(userAgent)) return 'Mac';
  if (/Windows/.test(userAgent)) return 'Windows';
  return 'Llave de acceso';
}

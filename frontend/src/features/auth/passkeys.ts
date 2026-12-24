/** Entrar con una llave de acceso y añadir una en este dispositivo. */
import { ApiError, api, type PasskeyCeremony, type PasskeySummary } from '../../api/client.ts';
import { forgetDevicePasskey, markDeviceHasPasskey, notePasskeyAutoCancel } from './passkeyDevice.ts';
import { createPasskey, deviceName, getPasskey, isPasskeyCancel } from './webauthn.ts';

export interface PasskeySignInArgs {
  /** La abre la app sola (al abrir el acceso o al tocar «Entrar»): solo se cuenta si el servidor rechaza la llave. */
  automatic?: boolean;
  /** Se ofrece en el autocompletado del campo de correo. */
  conditional?: boolean;
  signal?: AbortSignal;
  /** Reto ya pedido: así Face ID se abre en el mismo toque (Safari no lo abre si antes hay que esperar al servidor). */
  ceremony?: PasskeyCeremony;
}

/** Resultado de intentar entrar con una llave: entró, se canceló (no es un error) o falló con un mensaje. */
export type PasskeySignInResult = { ok: true } | { ok: false; error?: string };

/** Entra con una llave de acceso del dispositivo (Face ID, huella, Windows Hello…). */
export async function signInWithPasskey(
  { automatic = false, conditional = false, signal, ceremony }: PasskeySignInArgs = {},
): Promise<PasskeySignInResult> {
  let signed = false;
  try {
    const { requestId, options } = ceremony ?? (await api.passkeyLoginOptions());
    if (signal?.aborted) return { ok: false };
    const credential = await getPasskey(options, { conditional, signal });
    signed = true;
    await api.loginWithPasskey(requestId, credential);
    // La próxima vez la llave se ofrece la primera y se abre sola.
    markDeviceHasPasskey();
    return { ok: true };
  } catch (error) {
    // Ya se ha puesto la huella: si la llave no vale hay que decirlo, y no pedirla en cada visita.
    if (signed && error instanceof ApiError && error.status === 401) {
      forgetDevicePasskey();
      return { ok: false, error: error.message };
    }
    if (isPasskeyCancel(error) || signal?.aborted) {
      // Solo si la ha cerrado la persona: ni la del autocompletado, que no abre nada, ni las que corta la app.
      const closed = error instanceof DOMException && error.name === 'NotAllowedError' && !signal?.aborted;
      if (automatic && !conditional && closed) notePasskeyAutoCancel();
      return { ok: false };
    }
    // Sin huella puesta, un fallo de algo que se abre solo no es asunto de quien mira.
    if (automatic && !signed) return { ok: false };
    return {
      ok: false,
      error: error instanceof ApiError ? error.message : 'No se ha podido entrar con la llave de acceso.',
    };
  }
}

/** El dispositivo tiene Face ID, Touch ID, huella o Windows Hello para guardar una llave. */
export async function platformPasskeyAvailable(): Promise<boolean> {
  try {
    return (await window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable?.()) === true;
  } catch {
    return false;
  }
}

/**
 * Crea una llave en este dispositivo y la guarda en la cuenta con el nombre del dispositivo. `confirmation`: la
 * contraseña (o Google, sin contraseña) con la que el servidor comprueba quién la añade.
 */
export async function addPasskeyOnThisDevice(confirmation: { password?: string; credential?: string }): Promise<PasskeySummary> {
  const { requestId, options } = await api.passkeyRegistrationOptions(confirmation);
  const credential = await createPasskey(options);
  const saved = await api.addPasskey(requestId, credential, deviceName());
  markDeviceHasPasskey();
  return saved;
}

/** El dispositivo ya tenía una llave de esta cuenta: el navegador se niega a crear otra. */
export function isDuplicatePasskey(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'InvalidStateError';
}

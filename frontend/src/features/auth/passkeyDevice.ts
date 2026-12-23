/**
 * Si este dispositivo tiene una llave de acceso de Portfolio Tracker. Sin dependencias: lo lee también la cabecera
 * de la portada, que no carga el código del acceso hasta que hace falta.
 */
export const DEVICE_KEY = 'cartera.llaveEnDispositivo';
/** Cancelaciones seguidas de la llave abierta sola tras las que se deja de abrir sola. */
const MAX_AUTO_CANCELS = 2;

/** En `state` del acceso: por qué no valió la llave pedida al tocar «Entrar». */
export const PASSKEY_ERROR_STATE = 'passkeyError';
/** En `state` del acceso: ya se pidió la llave al tocar «Entrar», no se vuelve a pedir. */
export const PASSKEY_TRIED_STATE = 'passkeyTried';

function stored(): number {
  try {
    return Number(localStorage.getItem(DEVICE_KEY));
  } catch {
    return 0;
  }
}

/** Este dispositivo ya entró o añadió una llave: su botón va el primero. */
export function deviceHasPasskey(): boolean {
  return stored() > 0;
}

/**
 * Este dispositivo tiene una llave de esta web (se añadió o se entró con ella aquí) y no la han cerrado varias veces
 * seguidas: la pantalla de acceso puede pedir la huella nada más abrirse, sin pulsar nada.
 */
export function shouldOpenPasskeyAutomatically(): boolean {
  const value = stored();
  // 1 = tiene llave; cada cancelación de la llave abierta sola suma uno.
  return value > 0 && value <= MAX_AUTO_CANCELS;
}

/** El navegador admite llaves y este dispositivo ya entró con una. */
export function quickPasskeyWanted(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential === 'function' &&
    shouldOpenPasskeyAutomatically()
  );
}

export function markDeviceHasPasskey(): void {
  try {
    localStorage.setItem(DEVICE_KEY, '1');
  } catch {
    // Sin almacenamiento, el botón sigue estando; solo no va el primero.
  }
}

/** La llave de este dispositivo ya no vale (se ha borrado de la cuenta): no se vuelve a pedir sola. */
export function forgetDevicePasskey(): void {
  try {
    localStorage.removeItem(DEVICE_KEY);
  } catch {
    // Sin almacenamiento no había nada apuntado.
  }
}

/**
 * Cerraron la llave que se abrió sola: quizá prefieren otra forma de entrar, o la llave ya no existe. Tras varias
 * seguidas deja de abrirse sola hasta que vuelvan a entrar con una llave.
 */
export function notePasskeyAutoCancel(): void {
  const value = stored();
  if (value > 0) localStorage.setItem(DEVICE_KEY, String(value + 1));
}

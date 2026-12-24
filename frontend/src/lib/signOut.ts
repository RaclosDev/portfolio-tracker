/** Salir de la cuenta en este dispositivo: lo mismo desde Ajustes, desde la pantalla de bloqueo y al borrar la cuenta. */
import { api, reloadSession } from '../api/client.ts';
import { disconnectWidget } from './androidApp.ts';
import { saveLock } from './appLock.ts';
import { forgetNativeDevice } from './nativePush.ts';
import { disablePush } from './push.ts';

/** Los avisos ya recibidos llevan valores y precios de la cuenta: no se quedan a la vista. */
async function closeNotifications(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration('/');
    const notifications = await registration?.getNotifications();
    notifications?.forEach((notification) => notification.close());
  } catch { /* La sesión ya está cerrada aunque el navegador no permita limpiar avisos. */ }
}

/** Con la sesión ya cerrada (o la cuenta borrada): quita de aquí lo que queda de ella y vuelve a la entrada. */
export async function leaveAccount(): Promise<void> {
  await closeNotifications();
  // Quitar el bloqueo destapa la pantalla: justo antes de salir.
  saveLock(null);
  await disconnectWidget();
  reloadSession();
}

/**
 * Cierra la sesión (`everywhere`: en todos los dispositivos; el token de aquí aún vale para quitar los avisos de este).
 * Lanza si el servidor no la cierra: sigue abierta y no se quita nada más, tampoco el bloqueo.
 */
export async function signOut({ everywhere = false } = {}): Promise<void> {
  if (everywhere) await api.closeAllSessions();
  await disablePush({ rearm: true }).catch(() => undefined);
  await forgetNativeDevice().catch(() => undefined);
  // Con todas cerradas ya no queda sesión que cerrar: solo falta olvidar la de este navegador.
  await (everywhere ? api.logout().catch(() => undefined) : api.logout());
  await leaveAccount();
}

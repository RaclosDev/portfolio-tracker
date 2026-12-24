/** Salir de la cuenta en este dispositivo: lo mismo desde Ajustes, desde la pantalla de bloqueo y al borrar la cuenta. */
import { api, DEMO, reloadSession } from '../api/client.ts';
import { stopUnloadGuard } from '../components/unsaved.ts';
import { disconnectWidget } from './androidApp.ts';
import { saveLock } from './appLock.ts';
import { forgetNativeDevice } from './nativePush.ts';
import { pausePush } from './push.ts';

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
  // La demo no tiene cuenta: el bloqueo, los avisos y la copia guardada de este navegador son de la de verdad.
  if (DEMO) return;
  await closeNotifications();
  stopUnloadGuard();
  await disconnectWidget();
  // Lo último: sin él, volver a abrir la app enseñaría la copia guardada. La pantalla de bloqueo, si está puesta, no se
  // quita con esto (ver AppLock.tsx): sigue tapando hasta que la página se va.
  saveLock(null);
  reloadSession();
}

/**
 * Cierra la sesión (`everywhere`: en todos los dispositivos; el token de aquí aún vale para quitar los avisos de este).
 * Lanza si el servidor no la cierra: sigue abierta, con el bloqueo puesto y los avisos de este dispositivo como estaban.
 */
export async function signOut({ everywhere = false } = {}): Promise<void> {
  if (DEMO) return;
  if (everywhere) await api.closeAllSessions();
  const push = await pausePush().catch(() => undefined);
  const restoreNative = await forgetNativeDevice();
  try {
    await api.logout();
  } catch (e) {
    // Con todas cerradas ya no queda sesión que cerrar: solo falta olvidar la de este navegador.
    if (!everywhere) {
      await Promise.allSettled([push?.restore(), restoreNative()]);
      throw e;
    }
  }
  await push?.drop().catch(() => undefined);
  await leaveAccount();
}

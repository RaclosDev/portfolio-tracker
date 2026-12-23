import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useSession } from '../api/hooks.ts';
import { api } from '../api/client.ts';
import { androidAppOutdated, isAndroidApp, openAndroidStoreListing, reportAndroidAppVersion } from '../lib/androidApp.ts';
import {
  NATIVE_PUSH_CHANGED,
  installNativePushRecheck,
  nativeDelivery,
  nativePermission,
  nativePushActive,
  nativeSessionLost,
  syncNativeDevice,
} from '../lib/nativePush.ts';

const subscribeNative = (onChange: () => void) => {
  window.addEventListener(NATIVE_PUSH_CHANGED, onChange);
  return () => window.removeEventListener(NATIVE_PUSH_CHANGED, onChange);
};

/**
 * Avisos de la app de Android: `null` si los muestra el navegador (web, o app sin FCM); si no, el
 * permiso de la app, que se actualiza al volver de los ajustes del móvil. Con el permiso concedido
 * pero sin recibirlos (ver `nativeDelivery`), `default`: hay que volver a activarlos.
 */
export function useNativePush(): NotificationPermission | null {
  const accountId = useSession().data?.user?.id;
  return useNativeValue(() => nativeDelivery(accountId));
}

function useNativeValue(read: () => NotificationPermission): NotificationPermission | null {
  const key = useQuery({ queryKey: ['push-key'], queryFn: api.pushKey, staleTime: Infinity });
  const permission = useSyncExternalStore(subscribeNative, read, () => 'default' as NotificationPermission);
  return nativePushActive(key.data?.nativeEnabled) ? permission : null;
}

/**
 * Lo que hace la web dentro de la app de Google Play con la sesión abierta: apunta en la cuenta la
 * versión de la app, registra el móvil para los avisos nativos (y lo vuelve a comprobar al volver a
 * la app) y, si hay una versión más nueva en Play, lo dice con un botón a la ficha.
 */
export function AndroidAppBanner() {
  const qc = useQueryClient();
  const [inApp] = useState(isAndroidApp);
  const session = useSession();
  const userId = session.data?.user?.id;
  const signedIn = session.data?.authenticated === true;
  const native = useNativeValue(nativePermission);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (userId) reportAndroidAppVersion(userId, api.androidAppVersion);
  }, [userId]);

  useEffect(() => {
    // Con la sesión caducada la app puede seguir montada debajo del aviso para volver a entrar (ver Gate).
    if (!signedIn) return nativeSessionLost();
    if (native !== 'granted' || !userId) return;
    void syncNativeDevice(userId)
      .then(async (registered) => { if (registered) await qc.invalidateQueries({ queryKey: ['push-devices'] }); })
      .catch(() => undefined);
  }, [native, signedIn, userId, qc]);

  const active = native !== null;
  useEffect(() => (active ? installNativePushRecheck() : undefined), [active]);

  if (!inApp || dismissed || !androidAppOutdated()) return null;
  return (
    <div className="update-banner" role="status">
      <span>
        <strong>Hay una versión nueva de la app.</strong> Actualízala en Google Play para tener las últimas mejoras.
      </span>
      <span className="push-banner__actions">
        <button type="button" className="btn btn--primary btn--small" onClick={openAndroidStoreListing}>
          Actualizar
        </button>
        <button type="button" className="btn btn--small" onClick={() => setDismissed(true)}>
          Ahora no
        </button>
      </span>
    </div>
  );
}

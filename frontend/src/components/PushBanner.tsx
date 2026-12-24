import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, type Session } from '../api/client.ts';
import { activeSubscription, enablePush, needsHomeScreen, pushSupported, rearmPush } from '../lib/push.ts';
import { ANDROID_NOTIFICATION_STEPS, isAndroidApp, openAndroidNotificationSettings } from '../lib/androidApp.ts';
import { startNativePush } from '../lib/nativePush.ts';
import { useNativePush } from './AndroidAppBanner.tsx';

const DISMISS_KEY = 'watchlist.avisoNotificaciones';
const DISMISS_DAYS = 14;

type State = 'checking' | 'off' | 'blocked' | 'homeScreen' | 'hidden' | 'nativeOff' | 'nativeBlocked';

/**
 * Si este dispositivo no recibe los avisos, lo dice y ofrece activarlos con un toque.
 * «Ahora no» lo oculta dos semanas en este dispositivo. En la app de Android con avisos nativos, el
 * permiso es el de la app (ver lib/nativePush.ts) y se activa con el diálogo o los ajustes de Android.
 */
export function PushBanner() {
  const qc = useQueryClient();
  const key = useQuery({ queryKey: ['push-key'], queryFn: api.pushKey, staleTime: Infinity });
  const [state, setState] = useState<State>('checking');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const native = useNativePush();
  const [inApp] = useState(isAndroidApp);

  useEffect(() => {
    if (!key.data) return;
    const data = key.data;
    let alive = true;
    void (async () => {
      // Al volver a entrar, el dispositivo que tenía los avisos al salir los recupera solo, sin preguntar.
      const web = !native && data.enabled && pushSupported() && !needsHomeScreen();
      const account = qc.getQueryData<Session>(['session'])?.user?.id;
      if (web && account && (await rearmPush(account))) await qc.invalidateQueries({ queryKey: ['push-devices'] });
      if (!alive) return;
      const dismissed = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
      if (Date.now() < dismissed) return setState('hidden');
      if (native) return setState(native === 'granted' ? 'hidden' : native === 'denied' ? 'nativeBlocked' : 'nativeOff');
      if (!data.enabled) return setState('hidden');
      if (needsHomeScreen()) return setState('homeScreen');
      if (!pushSupported()) return setState('hidden');
      if (Notification.permission === 'denied') return setState('blocked');
      const sub = await activeSubscription();
      if (alive) setState(sub ? 'hidden' : 'off');
    })();
    return () => {
      alive = false;
    };
  }, [key.data, native, qc]);

  if (state === 'checking' || state === 'hidden') return null;

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, String(Date.now() + DISMISS_DAYS * 86_400_000));
    setState('hidden');
  };

  const enable = async () => {
    setBusy(true);
    setError(null);
    try {
      const err = await enablePush();
      if (err) {
        setError(err);
        if (Notification.permission === 'denied') setState('blocked');
      } else {
        setState('hidden');
        await qc.invalidateQueries({ queryKey: ['push-devices'] });
      }
    } catch {
      setError('No se pudieron activar. Vuelve a intentarlo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="update-banner push-banner" role="status">
      <span>
        {state === 'off' && (
          <>
            <strong>Este dispositivo no recibe los avisos.</strong> Actívalos para enterarte cuando un valor llegue a tu
            precio, aunque no tengas la web abierta.
          </>
        )}
        {state === 'blocked' && (inApp ? (
          <>
            <strong>Las notificaciones de la app están desactivadas.</strong> {ANDROID_NOTIFICATION_STEPS}
          </>
        ) : (
          <>
            <strong>Las notificaciones están bloqueadas en este navegador.</strong> Pulsa el candado junto a la dirección →
            Notificaciones → Permitir, y recarga la página.
          </>
        ))}
        {state === 'nativeOff' && (
          <>
            <strong>Activa los avisos de la app</strong> para enterarte cuando un valor llegue a tu precio, aunque no la
            tengas abierta.
          </>
        )}
        {state === 'nativeBlocked' && (
          <>
            <strong>Las notificaciones de la app están desactivadas.</strong> Actívalas en los ajustes del móvil para
            recibir los avisos de precio.
          </>
        )}
        {state === 'homeScreen' && (
          <>
            <strong>Para recibir avisos en el iPhone o iPad</strong>, añade la web a la pantalla de inicio (Compartir →
            Añadir a pantalla de inicio) y ábrela desde ese icono.
          </>
        )}
        {error && <span className="push-banner__error"> {error}</span>}
      </span>
      <span className="push-banner__actions">
        {state === 'off' && (
          <button type="button" className="btn btn--primary btn--small" onClick={enable} disabled={busy}>
            {busy ? 'Activando…' : 'Activar avisos'}
          </button>
        )}
        {state === 'blocked' && inApp && (
          <button type="button" className="btn btn--primary btn--small" onClick={openAndroidNotificationSettings}>
            Abrir ajustes
          </button>
        )}
        {(state === 'nativeOff' || state === 'nativeBlocked') && (
          <button type="button" className="btn btn--primary btn--small" onClick={startNativePush}>
            {state === 'nativeOff' ? 'Activar avisos' : 'Abrir ajustes'}
          </button>
        )}
        <button type="button" className="btn btn--small" onClick={dismiss}>
          Ahora no
        </button>
      </span>
    </div>
  );
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, reloadSession } from '../../api/client.ts';
import { lastSeen, LOCK_CHANGED, markSeen, readLock, saveLock, verifyLock } from '../../lib/appLock.ts';
import { shouldLock } from '../../lib/appLockRules.ts';
import { disconnectWidget } from '../../lib/androidApp.ts';
import { forgetNativeDevice } from '../../lib/nativePush.ts';
import { disablePush } from '../../lib/push.ts';

const due = () => {
  const lock = readLock();
  return lock !== null && shouldLock(lock, lastSeen());
};

/** Tapa la app mientras está bloqueada. Debajo sigue montada: al desbloquear, lo que se estaba escribiendo sigue ahí. */
export function AppLock() {
  const [locked, setLocked] = useState(due);
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (due()) setLocked(true);
      } else if (!document.documentElement.hasAttribute('data-locked')) markSeen();
    };
    const onLeave = () => { if (!document.documentElement.hasAttribute('data-locked')) markSeen(); };
    const onChange = () => { if (!readLock()) setLocked(false); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onLeave);
    window.addEventListener(LOCK_CHANGED, onChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onLeave);
      window.removeEventListener(LOCK_CHANGED, onChange);
    };
  }, []);
  return locked ? createPortal(<LockScreen onUnlock={() => { markSeen(); setLocked(false); }} />, document.body) : null;
}

function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<'idle' | 'asking' | 'failed' | 'leaving'>('idle');
  const asking = useRef<AbortController | null>(null);

  const unlock = useCallback(async () => {
    const lock = readLock();
    if (!lock) return onUnlock();
    asking.current?.abort();
    const controller = (asking.current = new AbortController());
    setState('asking');
    try {
      await verifyLock(lock, controller.signal);
      onUnlock();
    } catch {
      if (asking.current === controller) setState('failed');
    }
  }, [onUnlock]);

  const signOut = async () => {
    setState('leaving');
    await disablePush({ rearm: true }).catch(() => undefined);
    await forgetNativeDevice().catch(() => undefined);
    // Sin red la sesión sigue abierta en el servidor: no se quita el bloqueo, que dejaría la cartera a la vista.
    try {
      await api.logout();
    } catch {
      setState('failed');
      return;
    }
    saveLock(null);
    await disconnectWidget();
    reloadSession();
  };

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-locked', '');
    const el = ref.current!;
    const open = () => { if (!el.open) el.showModal(); };
    open();
    // «Atrás» en Android acaba cerrando cualquier diálogo: mientras siga bloqueada, vuelve a salir.
    el.addEventListener('close', open);
    return () => {
      el.removeEventListener('close', open);
      root.removeAttribute('data-locked');
      asking.current?.abort();
    };
  }, []);
  // Se pide sola al aparecer; si el navegador exige un toque, queda el botón.
  useEffect(() => {
    if (document.visibilityState === 'visible') void Promise.resolve().then(unlock);
  }, [unlock]);

  return (
    <dialog ref={ref} className="app-lock" aria-labelledby="app-lock-title" onCancel={(e) => e.preventDefault()}>
      <h1 id="app-lock-title">Portfolio Tracker está bloqueada</h1>
      <p className="muted">Usa la huella, la cara o el PIN de este dispositivo.</p>
      <button type="button" className="btn btn--primary" disabled={state === 'leaving'} onClick={() => void unlock()}>
        {state === 'asking' ? 'Esperando al dispositivo…' : 'Desbloquear'}
      </button>
      <p role="status" className="muted small">{state === 'failed' ? 'No se ha podido desbloquear. Vuelve a intentarlo o cierra la sesión y entra de nuevo.' : ''}</p>
      <button type="button" className="btn btn--ghost" disabled={state === 'leaving'} onClick={() => void signOut()}>
        {state === 'leaving' ? 'Cerrando sesión…' : 'Cerrar sesión'}
      </button>
    </dialog>
  );
}

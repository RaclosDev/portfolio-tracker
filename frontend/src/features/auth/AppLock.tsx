import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useBackClose } from '../../components/backClose.ts';
import { hasUnsaved } from '../../components/unsaved.ts';
import { lastSeen, markSeen, readLock, verifyLock } from '../../lib/appLock.ts';
import { shouldLock, type AppLockSettings } from '../../lib/appLockRules.ts';
import { savedInTime } from '../../lib/saving.ts';
import { signOut } from '../../lib/signOut.ts';

const due = () => {
  const lock = readLock();
  return lock && shouldLock(lock, lastSeen()) ? lock : null;
};

/**
 * Tapa la app mientras está bloqueada. Debajo sigue montada: al desbloquear, lo que se estaba escribiendo sigue ahí.
 * Solo se destapa con la huella: quitar el bloqueo guardado (al cerrar sesión, aquí o en otra pestaña) no la abre,
 * porque la página puede tardar en irse o quedarse.
 *
 * `children`: lo que sale encima de la app (el aviso de sesión caducada). Espera a que se desbloquee: un diálogo abierto
 * después que este lo dejaba sin responder.
 */
export function AppLock({ children }: { children?: ReactNode }) {
  const [locked, setLocked] = useState(due);
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        const lock = due();
        if (lock) setLocked((now) => now ?? lock);
      } else if (!document.documentElement.hasAttribute('data-locked')) markSeen();
    };
    // Una versión nueva recarga la app estando detrás: eso no es haberla usado.
    const onLeave = () => { if (document.visibilityState === 'visible' && !document.documentElement.hasAttribute('data-locked')) markSeen(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onLeave);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onLeave);
    };
  }, []);
  return locked ? createPortal(<LockScreen lock={locked} onUnlock={() => { markSeen(); setLocked(null); }} />, document.body) : children;
}

function LockScreen({ lock, onUnlock }: { lock: AppLockSettings; onUnlock: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<'idle' | 'asking' | 'failed' | 'leaving' | 'unsaved' | 'stuck'>('idle');
  const asking = useRef<AbortController | null>(null);
  // «Atrás» no llega a lo que hay debajo: cerraba un diálogo sin verlo, o preguntaba encima del bloqueo.
  useBackClose(() => undefined);

  const unlock = useCallback(async () => {
    asking.current?.abort();
    const controller = (asking.current = new AbortController());
    setState('asking');
    try {
      await verifyLock(lock, controller.signal);
      onUnlock();
    } catch {
      if (asking.current === controller) setState('failed');
    }
  }, [lock, onUnlock]);

  const leave = async () => {
    const warned = state === 'unsaved';
    setState('leaving');
    if (!warned && (!await savedInTime() || hasUnsaved())) return setState('unsaved');
    // Sin red la sesión sigue abierta en el servidor: no se quita el bloqueo, que dejaría la cartera a la vista.
    try {
      await signOut();
    } catch {
      setState('stuck');
    }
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
      <p role="status" className="muted small">{state === 'failed' ? 'No se ha podido desbloquear. Vuelve a intentarlo o cierra la sesión y entra de nuevo.' : state === 'stuck' ? 'No se ha podido cerrar la sesión. Vuelve a intentarlo.' : state === 'unsaved' ? 'Hay cambios sin guardar que se perderán.' : ''}</p>
      <button type="button" className="btn btn--ghost" disabled={state === 'leaving'} onClick={() => void leave()}>
        {state === 'leaving' ? 'Cerrando sesión…' : state === 'unsaved' ? 'Cerrar sesión sin guardar' : 'Cerrar sesión'}
      </button>
    </dialog>
  );
}

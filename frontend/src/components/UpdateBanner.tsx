import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { healthQuery } from './healthQuery.ts';
import { APP_NAME } from '../routes.ts';
import { isWriting } from '../api/userData.ts';
import { isSaving, reloadWhenSaved, trackSaving } from '../lib/saving.ts';
import { serverPage } from '../lib/serverPage.ts';
import { hasUnsaved } from './unsaved.ts';

trackSaving(isWriting);

const RECHECK_MS = 10_000;
/** Si no se ha podido saber si la app abierta es la de ahora, cuándo se vuelve a mirar. */
const UNKNOWN_MS = [15_000, 60_000, 5 * 60_000];

/** Hay algo a medio hacer (un diálogo abierto, un campo con el cursor dentro o un aviso con su botón): no se recarga sola. */
function busy() {
  const el = document.activeElement;
  return (
    !!document.querySelector('dialog[open], [role="dialog"], .toast__action') ||
    (el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)))
  );
}

/** Nadie la está usando y recargar no pierde nada. */
const canReload = () => document.visibilityState === 'hidden' && navigator.onLine !== false && !busy() && !hasUnsaved() && !isSaving();

/** El servidor ya da otra app: su página no nombra el fichero principal de esta. `null`: no se ha podido saber. */
async function isOutdated(): Promise<boolean | null> {
  const entry = document.querySelector('script[type="module"][src^="/assets/"]')?.getAttribute('src');
  const page = await serverPage();
  return page === null ? null : !!entry && !page.includes(entry);
}

/** La página ha tardado tanto que puede ser la app guardada (public/sw.js deja de esperar a los cinco segundos). */
const openedSlowly = () => ((performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.responseStart ?? 0) > 4_000;

/**
 * Versión nueva: cada publicación cambia la versión del servidor. Instalada como app (PWA, en el
 * móvil o en Windows) la ventana puede pasar días abierta, así que se comprueba cada 5 minutos y al
 * volver a ella. Si no estás usándola (ventana en segundo plano, con red y sin nada a medio
 * hacer ni por guardar) se actualiza sola; si estás delante, se ofrece recargar.
 */
export function UpdateBanner() {
  const health = useQuery({
    ...healthQuery,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: 'always',
    staleTime: 60_000,
  });
  const first = useRef<string | null>(null);
  if (health.data && first.current == null) first.current = health.data.version;
  // Abierta sin conexión sale la app guardada, y la primera versión que se conoce puede ser ya la siguiente.
  const late = useRef(navigator.onLine === false || openedSlowly());
  if (!health.data && health.failureCount > 0) late.current = true;
  const [outdated, setOutdated] = useState(false);
  const arrived = !!health.data;
  useEffect(() => {
    if (!arrived || !late.current) return;
    let timer: number | undefined;
    let tries = 0;
    const look = async () => {
      const is = await isOutdated();
      if (is === null && tries < UNKNOWN_MS.length) timer = window.setTimeout(look, UNKNOWN_MS[tries++]);
      setOutdated(!!is);
    };
    void look();
    return () => window.clearTimeout(timer);
  }, [arrived]);
  const changed = outdated || !!health.data && first.current != null && health.data.version !== first.current;

  useEffect(() => {
    if (!changed) return;
    let asking = false;
    let stopped = false;
    const reloadIfAway = async () => {
      if (asking || !canReload()) return;
      asking = true;
      // Con una wifi sin salida el navegador dice que hay red: antes de soltar la pantalla se comprueba.
      const reachable = await serverPage() !== null;
      asking = false;
      if (reachable && !stopped && canReload()) location.reload();
    };
    const check = () => void reloadIfAway();
    check();
    document.addEventListener('visibilitychange', check);
    // Lo que faltaba por guardar puede terminar con la app ya en segundo plano.
    const timer = window.setInterval(check, RECHECK_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [changed]);

  if (!changed) return null;
  return (
    <div className="update-banner" role="status">
      <span>
        <strong>Hay una versión nueva de {APP_NAME}.</strong> Recarga para usarla.
      </span>
      <button type="button" className="btn btn--primary btn--small" onClick={() => void reloadWhenSaved()}>
        Recargar
      </button>
    </div>
  );
}

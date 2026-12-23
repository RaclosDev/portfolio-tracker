import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { healthQuery } from './healthQuery.ts';
import { APP_NAME } from '../routes.ts';

/** Hay algo a medio hacer (un diálogo abierto o un campo con el cursor dentro): no se recarga sola. */
function busy() {
  const el = document.activeElement;
  return (
    !!document.querySelector('dialog[open], [role="dialog"]') ||
    (el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)))
  );
}

/** El servidor ya da otra app: su página no nombra el fichero principal de esta. */
async function isOutdated(): Promise<boolean> {
  const entry = document.querySelector('script[type="module"][src^="/assets/"]')?.getAttribute('src');
  const res = await fetch('/', { cache: 'no-cache' });
  const page = res.ok ? await res.text() : '';
  return !!entry && page.includes('src="/assets/') && !page.includes(entry);
}

/**
 * Versión nueva: cada publicación cambia la versión del servidor. Instalada como app (PWA, en el
 * móvil o en Windows) la ventana puede pasar días abierta, así que se comprueba cada 5 minutos y al
 * volver a ella. Si no estás usándola (ventana en segundo plano, sin nada a medio hacer) se
 * actualiza sola; si estás delante, se ofrece recargar. Los datos están en el servidor: no se pierde nada.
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
  const late = useRef(navigator.onLine === false);
  if (!health.data && health.failureCount > 0) late.current = true;
  const [outdated, setOutdated] = useState(false);
  const arrived = !!health.data;
  useEffect(() => {
    if (arrived && late.current) void isOutdated().then(setOutdated, () => undefined);
  }, [arrived]);
  const changed = outdated || !!health.data && first.current != null && health.data.version !== first.current;

  useEffect(() => {
    if (!changed) return;
    const reloadIfAway = () => {
      if (document.visibilityState === 'hidden' && !busy()) location.reload();
    };
    reloadIfAway();
    document.addEventListener('visibilitychange', reloadIfAway);
    return () => document.removeEventListener('visibilitychange', reloadIfAway);
  }, [changed]);

  if (!changed) return null;
  return (
    <div className="update-banner" role="status">
      <span>
        <strong>Hay una versión nueva de {APP_NAME}.</strong> Recarga para usarla.
      </span>
      <button type="button" className="btn btn--primary btn--small" onClick={() => location.reload()}>
        Recargar
      </button>
    </div>
  );
}

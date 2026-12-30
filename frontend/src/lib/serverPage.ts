/** Menos de lo que espera el service worker (public/sw.js) para abrir con la app guardada: si no, recargar daría la misma. */
const LIMIT_MS = 4_000;

/**
 * La página que da ahora el servidor; `null` si no llega o no es la de la app (la de acceso de una wifi). El navegador
 * dice que hay red aunque no salga nada: antes de soltar la pantalla se comprueba con esto.
 */
export async function serverPage(): Promise<string | null> {
  try {
    const res = await fetch('/', { cache: 'no-cache', signal: AbortSignal.timeout(LIMIT_MS) });
    const page = res.ok ? await res.text() : '';
    return page.includes('src="/assets/') ? page : null;
  } catch {
    return null;
  }
}

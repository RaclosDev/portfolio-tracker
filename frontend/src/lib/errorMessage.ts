/**
 * Qué texto de un error se le puede enseñar al usuario. Los mensajes de la API («La lista ya existe») y los de la
 * propia app («El archivo está vacío») se leen tal cual; los técnicos no dicen nada útil: sin red el navegador da
 * «Failed to fetch» o «Load failed», un tiempo agotado da «signal timed out» y un fallo del servidor llega como
 * «Error 502». Esos se cambian por el texto genérico de quien llama.
 */
export function readableError(e: unknown): string | null {
  if (!(e instanceof Error) || !e.message) return null;
  // fetch sin red (Chrome, Firefox y Safari lanzan TypeError) y peticiones cortadas por tiempo.
  if (e.name === 'TypeError' || e.name === 'TimeoutError' || e.name === 'AbortError') return null;
  // «Error 502» y similares: no hubo texto del servidor (un proxy con su página de error, una caída). Los textos que
  // sí escribe el servidor se enseñan aunque sean 5xx («Las notificaciones no están configuradas en el servidor.»).
  if (/^Error \d{3}$/.test(e.message)) return null;
  return e.message;
}

/** El navegador sabe que no hay red: el texto genérico lo dice para que no se reintente a ciegas. */
export function offlineHint(fallback: string): string {
  return typeof navigator !== 'undefined' && navigator.onLine === false ? `${fallback} No hay conexión a internet.` : fallback;
}

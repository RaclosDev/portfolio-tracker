/**
 * Versión (ETag) con la que se leyeron o guardaron por última vez los dibujos de cada valor; el guardado la manda en
 * `If-Match` y el servidor responde 409 si otro dispositivo los cambió entre medias.
 *
 * Una lectura que salió antes de un guardado no puede dejar su versión al terminar: si llega después, la versión
 * vieja haría fallar el siguiente guardado y, si llega antes de que acabe el guardado, la lista vieja que trae
 * acabaría pisando la buena (ver `features/watchlist/drawingsQuery.ts`).
 */
export function createDrawingsVersions() {
  const versions = new Map<string, string>();
  /** Guardados empezados por valor: una lectura solo deja su versión si no ha empezado ninguno desde que salió. */
  const writes = new Map<string, number>();
  const set = (symbol: string, version: string | null) => {
    if (version) versions.set(symbol, version);
    else versions.delete(symbol);
  };
  return {
    get: (symbol: string) => versions.get(symbol),
    /** Al salir una lectura: lo que hay que pasar a `readDone`. */
    readStart: (symbol: string) => writes.get(symbol) ?? 0,
    readDone: (symbol: string, startedAt: number, version: string | null) => {
      if ((writes.get(symbol) ?? 0) === startedAt) set(symbol, version);
    },
    writeStart: (symbol: string) => {
      writes.set(symbol, (writes.get(symbol) ?? 0) + 1);
    },
    writeDone: set,
  };
}

import type { QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * Qué consultas deja viejas un cambio del usuario. Va aparte de `bootstrap.ts` para poder probarlo sin `window`.
 */

/**
 * Claves que un cambio del usuario (guardar un valor, una operación, restaurar una copia…) no puede dejar viejas:
 * la sesión, el arranque conjunto (sus datos ya se piden cada uno por su clave) y lo que viene del mercado, que
 * tiene su propio ritmo de refresco.
 */
export const NOT_USER_DATA = new Set([
  'session', 'bootstrap', 'health', 'push-key', 'push-devices', 'passkeys',
  'candles', 'dividends', 'fx', 'history', 'live', 'quote', 'quotes', 'import-quotes',
  'search', 'market-search', 'instruments', 'listings', 'targets', 'composition', 'sparks',
  // Su clave lleva la huella de las operaciones: al cambiar una ya es otra consulta (ver `savedHistory.ts`).
  'portfolio-history',
]);

/**
 * Lo que cambia con cada tipo de guardado (primera parte de la clave). Guardar un valor no toca la cartera ni los
 * dibujos, y una operación no toca las listas (el servidor monta la lista sin mirar las operaciones). Antes cada
 * guardado volvía a pedir todo lo del usuario y el formulario esperaba, por ejemplo, a la cartera entera (166 kB) tras
 * cambiar una nota, y a los dibujos del gráfico abierto. Lo que no está aquí (ajustes, copias, importaciones) sigue
 * refrescando todo: cambia de todo.
 */
export const USER_DATA = {
  items: ['watchlist', 'items', 'lists', 'touchedOrders'],
  // Borrar una lista se lleva sus valores, y con ellos sus órdenes tocadas.
  lists: ['watchlist', 'items', 'lists', 'touchedOrders'],
  operations: ['portfolio', 'portfolio-composition', 'portfolio-dividends', 'sparklines-1y', 'portfolio-symbol'],
} as const satisfies Record<string, readonly string[]>;

/** ¿Hay que volver a pedir la consulta cuya clave empieza por `key`? Sin `only`, todo lo del usuario. */
export const isAffected = (key: unknown, only?: readonly string[]) =>
  only ? only.includes(String(key)) : !NOT_USER_DATA.has(String(key));

/** Lo que cambia cada ruta de guardado; las que no están (importar, restaurar, deshacer…) cambian de todo. */
const ROUTES: readonly (readonly [string, readonly string[]])[] = [
  ['/api/prefs', ['prefs']],
  ['/api/settings/price-alerts', ['settings']],
  ['/api/items', USER_DATA.items],
  ['/api/lists', USER_DATA.lists],
  ['/api/orders/touched', ['touchedOrders']],
  ['/api/visited', ['visited', 'watchlist']],
  ['/api/operations', USER_DATA.operations],
  ['/api/instruments', USER_DATA.operations],
  ['/api/drawings', ['drawings']],
];
/** No guardan nada del usuario: el acceso, lo del propio móvil (la app de Android lo manda justo al volver) y las comprobaciones. */
const NOT_A_SAVE = /^\/api\/(auth\/|push\/|client-errors|users\/me\/android-app|alerts\/check|orders\/touched\/check)/;

/** Recargar no los pierde: se quedan en el navegador hasta que el servidor contesta. Lo visitado no lo escribe nadie. */
const KEPT = /^\/api\/(prefs|drawings|visited)/;

interface Save { only?: readonly string[]; open: boolean; kept: boolean }
/** Guardados de esta visita, los que aún no han contestado incluidos. Los apunta `client.ts`, así que no se escapa ninguno. */
const saves: Save[] = [];
/** ¿Hay alguno sin contestar? */
export const isWriting = () => saves.some((s) => s.open);
/** ¿Y que se pueda perder al recargar? */
export const isLosing = () => saves.some((s) => s.open && !s.kept);

/** Apunta un guardado que sale ahora; devuelve cómo decir que ya ha contestado. */
export function noteSave(method: string, url: string): () => void {
  if (method === 'GET' || NOT_A_SAVE.test(url)) return () => undefined;
  const save: Save = { only: ROUTES.find(([route]) => url.startsWith(route))?.[1], open: true, kept: KEPT.test(url) };
  saves.push(save);
  return () => { save.open = false; };
}

/**
 * La única regla para poner en la caché una respuesta que puede llegar tarde. Se llama ANTES de pedirla y devuelve cómo
 * ponerla, clave a clave: si desde entonces ha habido un guardado que toca esa clave (o había uno sin contestar), la
 * respuesta puede ser de antes: no pisa lo que hay y esa clave se vuelve a pedir. Se espera a que quede al día.
 *
 * `own`: guardados propios (la respuesta de un guardado no es vieja por él mismo). `newest`: tampoco pisa lo que haya
 * llegado o se haya cambiado aquí después de pedirla.
 */
export function beforeAsking(qc: QueryClient, { own = 0, newest = false } = {}) {
  const since = Date.now();
  const from = saves.length;
  const open = saves.filter((s) => s.open);
  /** Devuelve si la ha puesto; si no, `settled` avisa cuando se ha vuelto a pedir. */
  return (queryKey: QueryKey, data: unknown): { put: boolean; settled: Promise<void> } => {
    const now = qc.getQueryState(queryKey);
    if (now?.data !== undefined) {
      if (newest && now.dataUpdatedAt > since && !now.isInvalidated) return { put: false, settled: Promise.resolve() };
      const touching = [...open, ...saves.slice(from)].filter((s) => isAffected(queryKey[0], s.only)).length;
      if (touching > own) return { put: false, settled: qc.invalidateQueries({ queryKey, exact: true }) };
    }
    qc.setQueryData(queryKey, data);
    return { put: true, settled: Promise.resolve() };
  };
}

/** Quien no pudo traerlas: se le piden otra vez con la cartera siguiente. */
const owesPrefs = new WeakSet<QueryClient>();

/**
 * Las preferencias nombran operaciones por su número. Si falta alguna que había (borrada, o todas con otro número tras
 * restaurar una copia en otro dispositivo), se vuelven a pedir antes de enseñar la cartera nueva: con las de antes, el
 * efectivo volvía a contar compras que ya contaba.
 */
export async function withItsPrefs<T extends { operations: readonly { id: number }[] }>(qc: QueryClient, before: T | undefined, next: T, askPrefs: () => Promise<unknown>): Promise<T> {
  const ids = new Set(next.operations.map((o) => o.id));
  if (owesPrefs.has(qc) || before?.operations.some((o) => !ids.has(o.id))) {
    owesPrefs.add(qc);
    await qc.fetchQuery({ queryKey: ['prefs'], queryFn: askPrefs, staleTime: 0 }).then(() => owesPrefs.delete(qc), () => undefined);
  }
  return next;
}

/** «Actualizar»: la petición que se salta la caché del servidor. Va aparte de la consulta: guardar algo no la cancela. */
export async function forceRefresh<T>(qc: QueryClient, queryKey: QueryKey, ask: () => Promise<T>): Promise<void> {
  const put = beforeAsking(qc);
  await put(queryKey, await ask()).settled;
}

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

/** Guardados de esta visita, cada uno con lo que cambia. */
const saves: (readonly string[] | undefined)[] = [];
export const noteSave = (only?: readonly string[]) => void saves.push(only);

/**
 * «Actualizar»: la petición que se salta la caché del servidor. Va aparte de la consulta, así que guardar algo no la
 * cancela: si entretanto se ha guardado algo que la toca, su respuesta es de antes (volvía a enseñar lo borrado) y se
 * pide otra vez.
 */
export async function forceRefresh<T>(qc: QueryClient, queryKey: QueryKey, ask: () => Promise<T>): Promise<void> {
  const from = saves.length;
  const data = await ask();
  if (saves.slice(from).some((only) => isAffected(queryKey[0], only))) await qc.invalidateQueries({ queryKey, exact: true });
  else qc.setQueryData(queryKey, data);
}

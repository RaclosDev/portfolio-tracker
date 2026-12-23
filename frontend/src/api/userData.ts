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

/** Margen al comparar el precio de la operación con el nivel: una orden se ejecuta a veces un pelo antes o después. */
const NEAR = 0.01;

/** ¿La operación ha cumplido este nivel? Compra: a ese precio o más abajo. Venta: a ese precio o más arriba. */
export const levelDone = (level: number, traded: number, side: 'buy' | 'sell') =>
  side === 'sell' ? traded >= level * (1 - NEAR) : traded <= level * (1 + NEAR);

/**
 * Niveles tras la operación: se quita el que se ha cumplido y los demás suben. Si hay varios cumplidos, el más cercano
 * al precio; si ninguno (se ha cumplido solo la orden), se quedan como están.
 */
export function shiftLevels(levels: number[], traded: number, side: 'buy' | 'sell' = 'buy') {
  const done = levels.filter((l) => levelDone(l, traded, side));
  if (!done.length) return levels;
  const target = done.reduce((a, l) => (Math.abs(l - traded) < Math.abs(a - traded) ? l : a));
  const at = levels.indexOf(target);
  return levels.filter((_, i) => i !== at);
}

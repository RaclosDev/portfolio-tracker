import { MAX_BUY_LEVELS, type LevelStatus } from '@/shared';

/**
 * Nombre de un estado de venta. «En zona» a secas se confundiría con la zona de compra; el resto (muy cerca, cerca,
 * lejos) dice lo mismo en los dos sentidos y lleva el nombre que cada uno haya puesto en Ajustes.
 */
export function sellStatusName(st: LevelStatus, names: Record<string, string>): string {
  if (st === 'reached') return 'En zona de venta';
  return names[st] ?? '';
}

/**
 * Precios tras cambiar (o quitar, con null) el de la posición `index` desde la tabla, para compra o venta: sin huecos
 * (añadir el 3 sin tener el 2 lo deja en el 2) y como mucho tres. Un hueco llegaba al servidor como null y lo rechazaba.
 */
export function nextLevels(current: readonly number[], index: number, value: number | null): number[] {
  const next = [...current];
  if (value == null) next.splice(index, 1);
  else next[index] = value;
  return next.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0).slice(0, MAX_BUY_LEVELS);
}

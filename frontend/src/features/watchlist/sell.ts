import type { LevelStatus } from '@/shared';

/**
 * Nombre de un estado de venta. «En zona» a secas se confundiría con la zona de compra; el resto (muy cerca, cerca,
 * lejos) dice lo mismo en los dos sentidos y lleva el nombre que cada uno haya puesto en Ajustes.
 */
export function sellStatusName(st: LevelStatus, names: Record<string, string>): string {
  if (st === 'reached') return 'En zona de venta';
  return names[st] ?? '';
}

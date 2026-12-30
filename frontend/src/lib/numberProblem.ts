import { parseDecimal, parseMoney } from './format.ts';

/** Tope de acciones y precios: por encima es un error al teclear, y las cuentas salían como «9,99e+30». */
export const MAX_NUMBER = 1e9;
/** Tope de los importes en euros. */
export const MAX_AMOUNT = 1e12;

/** Qué le pasa a una cifra escrita, para decirlo junto a su campo; null si vale o si está vacía. `money`: es un importe (ver `parseMoney`). */
export function numberProblem(raw: string, { zero = false, negative = false, integer = false, money = false, max = MAX_NUMBER } = {}): string | null {
  if (!raw.trim()) return null;
  const n = money ? parseMoney(raw) : parseDecimal(raw);
  if (n == null) return 'Número no válido';
  if (!negative && (zero ? n < 0 : n <= 0)) return zero ? 'No puede ser negativo' : 'Tiene que ser mayor que 0';
  if (Math.abs(n) > max) return 'Demasiado grande';
  if (integer && !Number.isInteger(n)) return 'Sin decimales';
  return null;
}

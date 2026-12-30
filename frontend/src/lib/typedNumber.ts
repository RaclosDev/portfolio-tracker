import { importRatio } from '@/shared';
import { LOCALE } from './locale.ts';

/**
 * Cuando el número escrito lleva punto o coma, cómo se ha entendido. «1.500» se lee 1,5 a propósito (el punto es la
 * tecla decimal del teclado numérico; ver `parseDecimal`), así que el formulario lo enseña antes de guardar: quien
 * quería mil quinientos lo ve. Lo que se lee igual que se escribe («64,2», «1.500» en un importe) no se aclara.
 */
export function understood(raw: string, n: number | null): string {
  if (n == null || !/[.,]/.test(raw)) return '';
  const t = raw.replace(/[\s€$]/g, '');
  if (/^(\d+|\d{1,3}(\.\d{3})+)(,\d+)?$/.test(t) && Number(t.replace(/\./g, '').replace(',', '.')) === n) return '';
  return `= ${n.toLocaleString(LOCALE, { maximumFractionDigits: 6, useGrouping: 'always' as unknown as boolean })}`;
}

/** Una cantidad que se va a escribir en un campo, sin los restos de sumar decimales: 61,476 y no 61,47599999999999. */
export const tidy = (v: number) => Number(v.toFixed(8));

/**
 * La parte `f` (de 0 a 1) de una posición, para venderla: en acciones enteras si se tienen enteras y, si no, con hasta
 * ocho decimales. Con 1, justo lo que hay.
 */
export function positionPart(held: number, f: number): number {
  if (f >= 1) return held;
  return Number.isInteger(held) ? Math.max(1, Math.round(held * f)) : tidy(held * f);
}

/** Una cantidad de acciones escrita en un campo: con coma y sin exponente (0,0000005 y no 5e-7). */
export const typedShares = (v: number) => v.toFixed(8).replace(/\.?0+$/, '').replace('.', ',');

/**
 * Proporción de un split escrita a mano: un número (2, 0,5) o «nuevas:antiguas» («1:3» o «1/3» en un contrasplit de
 * 3 a 1), con la misma función que la importación (`importRatio`). Escrita con decimales (0,3333), 300 acciones se
 * quedaban en 99,99 y la venta de las 100 de verdad no cuadraba.
 */
export function splitRatio(raw: string): { value: number | null; error?: string } {
  if (!raw.trim()) return { value: null };
  try {
    const value = importRatio(raw.trim(), 'auto');
    return value != null && value > 0 ? { value } : { value: null, error: 'Escribe acciones nuevas por cada antigua: 2, 0,5 o 1:3.' };
  } catch (e) {
    return { value: null, error: e instanceof Error ? e.message : 'Proporción no válida.' };
  }
}

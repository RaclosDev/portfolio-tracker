import type { HoldingRow } from '@/shared';
import type { Slice } from './Donut.tsx';

/**
 * Reparto del valor por la divisa en la que cotiza cada posición (de mayor a menor). Los peniques (GBp) van con la
 * libra. Es la divisa del valor, no la de lo que hay dentro: un fondo en euros puede invertir en dólares. El país
 * no se reparte: solo se sabe el del ISIN, que en un fondo es dónde está domiciliado (Irlanda, Luxemburgo).
 */
export function mixByCurrency(open: Pick<HoldingRow, 'currency' | 'valueEur'>[]): Slice[] {
  const sums = new Map<string, number>();
  for (const r of open) {
    if (!r.valueEur) continue;
    const cur = r.currency === 'GBp' || r.currency === 'GBX' ? 'GBP' : r.currency.toUpperCase();
    sums.set(cur, (sums.get(cur) ?? 0) + r.valueEur);
  }
  return [...sums].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
}

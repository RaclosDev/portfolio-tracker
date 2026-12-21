import { parseDecimal } from '../../lib/format.ts';
import { LOCALE } from '../../lib/locale.ts';

/** Precio de un aviso, como el resto de los que se teclean: un punto solo es decimal («17.50» es 17,5, no 1.750). */
export function parseAlertPrice(text: string): number | null {
  const n = parseDecimal(text);
  return n != null && n > 0 ? n : null;
}

/** El precio propuesto tal como se teclea: sin puntos de miles, que al leerlo serían decimales. */
export const typedPrice = (v: number) => v.toLocaleString(LOCALE, { maximumFractionDigits: 4, useGrouping: false });

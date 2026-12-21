import type { Quote } from '@/shared';

/**
 * ¿Pinta lo mismo la fila? Para el `memo` de las filas de la tabla.
 *
 * Con los precios en directo cada sondeo (2 s) trae un `fetchedAt` nuevo en cada cotización aunque el precio no se
 * haya movido (el servidor lo pone al pedirla a la fuente), y con él la comparación normal de `memo` daba siempre
 * «distinta» y se repintaban todas las filas. TanStack Query ya conserva los objetos que llegan iguales (structural
 * sharing): basta comparar por referencia cada parte de la fila y, en la cotización, cada campo menos `fetchedAt`.
 * Con la cotización guardada (`stale`) sí cuenta: la celda enseña de cuándo es.
 */
export function sameQuote(a: Quote | null | undefined, b: Quote | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.stale || b.stale) return false;
  return sameShallow(a as unknown as Record<string, unknown>, b as unknown as Record<string, unknown>, (k) => k === 'fetchedAt');
}

export function sameRow<R extends { quote?: Quote | null }>(a: R, b: R): boolean {
  if (a === b) return true;
  if (!sameQuote(a.quote, b.quote)) return false;
  return sameShallow(a as Record<string, unknown>, b as Record<string, unknown>, (k) => k === 'quote');
}

/** Mismas claves y mismos valores por referencia, saltando las que diga `skip`. */
export function sameShallow(a: Record<string, unknown>, b: Record<string, unknown>, skip: (key: string) => boolean = () => false): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => skip(k) || (k in b && Object.is(a[k], b[k])));
}

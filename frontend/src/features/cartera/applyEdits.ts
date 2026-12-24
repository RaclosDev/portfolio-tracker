import { plain, type CashBalances, type Target } from '@/shared';

/**
 * Efectivo y pesos objetivo se guardan enteros. Lo que se toca en su diálogo se pone sobre lo que haya ahora en la
 * cuenta: con él abierto puede llegar lo cambiado en otro dispositivo, y guardar no debe devolverlo a como estaba.
 */

/** `edits`: solo los brókeres tocados (null: sin apuntar). `lastOpId`: la última operación que había al abrir. */
export function cashAfter(now: CashBalances, edits: ReadonlyMap<string, number | null>, date: string, lastOpId: number): CashBalances {
  const next = { ...now };
  for (const [broker, eur] of edits) {
    // Una operación recuperada con el diálogo abierto ya estaba en el saldo que se veía.
    const included = now[broker]?.included?.filter((id) => id > lastOpId);
    if (eur == null) delete next[broker];
    else next[broker] = { eur, date, lastOpId, ...(included?.length ? { included } : {}) };
  }
  return next;
}

const same = (a: Target, b: Target) => a.ticker === b.ticker || plain(a.ticker) === plain(b.ticker) || plain(a.name) === plain(b.name);

/** `before`: los pesos al abrir; `mine`: los del formulario. */
export function targetsAfter(now: readonly Target[], before: readonly Target[], mine: readonly Target[]): Target[] {
  const was = new Map(before.map((t) => [t.ticker, t]));
  const kept = new Set(mine.map((t) => t.ticker));
  const edits = mine.filter((t) => was.get(t.ticker)?.weight !== t.weight);
  const rest = now.filter((t) => !was.has(t.ticker) || kept.has(t.ticker));
  return [
    ...rest.map((t) => edits.find((e) => same(e, t)) ?? t),
    ...edits.filter((e) => !rest.some((t) => same(e, t))),
  ];
}

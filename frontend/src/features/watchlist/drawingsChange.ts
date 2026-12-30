import type { ChartDrawing } from '@/shared';

/**
 * Un cambio en los dibujos de un valor, sin la lista entera: qué se añade, qué se retoca y qué se quita. El servidor
 * guarda la lista completa, así que con dos dispositivos reenviar «mi lista» borraba lo del otro; un cambio se puede
 * volver a aplicar sobre la lista que haya en el servidor sin tocar lo demás (también al deshacer y rehacer).
 */
export interface DrawingsChange {
  before: ChartDrawing[];
  after: ChartDrawing[];
  /** De deshacer o rehacer: lo retocado que otro dispositivo ha quitado se queda quitado. */
  undo?: true;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const byId = (list: readonly ChartDrawing[]) => new Map(list.map((d) => [d.id, d]));

/** Retoca en `current` solo los campos que cambian de `from` a `to` (mover una línea no deshace el color del otro). */
function patch(current: ChartDrawing, from: ChartDrawing, to: ChartDrawing): ChartDrawing {
  const out: Record<string, unknown> = { ...current };
  const a = from as unknown as Record<string, unknown>;
  const b = to as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (same(a[key], b[key])) continue;
    if (b[key] === undefined) delete out[key];
    else out[key] = b[key];
  }
  return out as unknown as ChartDrawing;
}

export const isNoop = ({ before, after }: DrawingsChange) => same(before, after);

/**
 * El mismo cambio sin los dibujos que no toca: es lo que se guarda en el navegador mientras espera. Si cambia el orden,
 * hacen falta todos.
 */
export function slim(change: DrawingsChange): DrawingsChange {
  const { before, after } = change;
  const was = byId(before);
  const will = byId(after);
  const firstNew = after.findIndex((d) => !was.has(d.id));
  const newInside = firstNew >= 0 && after.slice(firstNew).some((d) => was.has(d.id));
  if (newInside || !same(after.filter((d) => was.has(d.id)).map((d) => d.id), before.filter((d) => will.has(d.id)).map((d) => d.id))) return change;
  const touched = (d: ChartDrawing) => !same(was.get(d.id), will.get(d.id));
  return { ...change, before: before.filter(touched), after: after.filter(touched) };
}

/** El cambio contrario, para deshacer. */
export const inverse = ({ before, after }: DrawingsChange): DrawingsChange => ({ before: after, after: before });

/**
 * Lo que queda por hacer de un cambio que se deshace o se rehace sobre lo que hay ahora: lo que otro dispositivo ha quitado
 * mientras tanto no vuelve. Vacío (`isNoop`) si ya no queda nada.
 */
export function undoOn(current: readonly ChartDrawing[], { before, after }: DrawingsChange): DrawingsChange {
  const here = byId(current);
  const was = byId(before);
  return { before: before.filter((d) => here.has(d.id)), after: after.filter((d) => here.has(d.id) || !was.has(d.id)), undo: true };
}

/**
 * Aplica un cambio sobre la lista que haya. Sobre `before` da exactamente `after`; sobre otra (la de otro dispositivo),
 * respeta lo que el cambio no toca. Aplicarlo dos veces da lo mismo que una: si el guardado llegó y se perdió la
 * respuesta, repetirlo no duplica nada.
 */
export function applyChange(list: readonly ChartDrawing[], { before, after, undo }: DrawingsChange): ChartDrawing[] {
  const was = byId(before);
  const will = byId(after);
  const here = byId(list);
  const kept = list.filter((d) => !was.has(d.id) || will.has(d.id));
  const out = kept.map((d) => {
    const from = was.get(d.id);
    const to = will.get(d.id);
    return to && from ? patch(d, from, to) : to ?? d;
  });
  // Lo nuevo, y lo retocado aquí que el otro dispositivo ha quitado: se queda, que es lo que se ve en pantalla.
  for (const d of after) {
    if (here.has(d.id)) continue;
    const from = was.get(d.id);
    if (!from || (!undo && !same(from, d))) out.push(d);
  }
  // El orden (qué se pinta encima) solo se toca si el cambio lo toca: traer al frente, o deshacer un borrado.
  const common = after.filter((d) => was.has(d.id)).map((d) => d.id);
  const order = before.filter((d) => will.has(d.id)).map((d) => d.id);
  const firstNew = after.findIndex((d) => !was.has(d.id));
  if (same(common, order) && (firstNew < 0 || after.slice(firstNew).every((d) => !was.has(d.id)))) return out;
  const rank = new Map(after.map((d, i) => [d.id, i]));
  const mine = out.filter((d) => rank.has(d.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  // Los míos se reparten por los huecos que ya ocupaban; los del otro dispositivo no se mueven.
  return out.map((d) => (rank.has(d.id) ? mine.shift()! : d));
}

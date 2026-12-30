import { MAX_BUY_LEVELS, type Item, type ItemPatch } from '@/shared';

/** Qué nivel de `to` es cada uno de `from`: el mismo precio o, si se ha cambiado, el que ocupa su sitio; -1, quitado. */
function pairs(from: readonly number[], to: readonly number[]): number[] {
  const walk = (i: number, j: number): { cost: number; at: number[] } => {
    if (i === from.length) return { cost: to.length - j, at: [] };
    const gone = walk(i + 1, j);
    const options = [{ cost: gone.cost + 1, at: [-1, ...gone.at] }];
    for (let k = j; k < to.length; k++) {
      const rest = walk(i + 1, k + 1);
      options.push({ cost: rest.cost + k - j + (from[i] === to[k] ? 0 : 1 + Math.abs(Math.log(to[k]! / from[i]!))), at: [k, ...rest.at] });
    }
    return options.reduce((a, b) => (b.cost < a.cost ? b : a));
  };
  return walk(0, 0).at;
}

/**
 * Precios de compra (o de venta) que hay que guardar cuando otro dispositivo ha podido cambiarlos: lo que va de `seen` (lo
 * que se vio) a `mine` (lo que se ha puesto), hecho sobre `now`. El servidor sustituye la lista entera, y mandar la de aquí
 * deshacía el nivel que había tocado el otro. Si los dos han tocado el mismo, queda el de aquí;
 * quitar uno que el otro ha cambiado lo deja. Repetirlo no cambia nada.
 *
 * `undo`: al deshacer, lo que ya no está como se dejó no se toca.
 */
export function mergeLevels(seen: readonly number[], mine: readonly number[], now: readonly number[], undo = false): number[] {
  const toMine = pairs(seen, mine);
  const toNow = pairs(seen, now);
  /** Los que se han añadido justo detrás del nivel `i` de `seen` (con -1, delante de todos). */
  const added = (list: readonly number[], at: number[], i: number) => {
    if (at[i] === -1) return [];
    const from = Math.max(-1, ...at.slice(0, i + 1)) + 1;
    const to = at.slice(i + 1).find((k) => k >= 0) ?? list.length;
    return list.slice(from, to);
  };
  let out: { price: number; from?: 'mine' | 'now' }[] = [];
  for (let i = -1; i < seen.length; i++) {
    if (i >= 0) {
      const my = mine[toMine[i]!];
      const its = now[toNow[i]!];
      const touched = my !== seen[i] && (my === undefined || undo ? its === seen[i] : !now.includes(my));
      const price = touched ? my : its;
      if (price !== undefined) out.push({ price });
    }
    const theirs = added(now, toNow, i);
    out.push(...theirs.map((price) => ({ price, from: 'now' as const })));
    out.push(...added(mine, toMine, i).map((price) => ({ price, from: 'mine' as const })));
  }
  out = out.filter((l, i) => out.findIndex((x) => x.price === l.price) === i);
  // Los dos han llenado el mismo hueco y no caben todos.
  while (out.length > MAX_BUY_LEVELS) out.splice(out.findLastIndex((l) => l.from === (undo ? 'mine' : 'now')), 1);
  return out.map((l) => l.price);
}

const SIDES = [
  ['buyPrices', 'orderActive', 'orderPrice', 'orderUntil'],
  ['sellPrices', 'sellOrderActive', 'sellOrderPrice', 'sellOrderUntil'],
] as const;

/** Un cambio pensado sobre `seen`, hecho sobre `now`: los niveles, uno a uno; de una orden que sigue puesta, solo lo cambiado. */
export function mergeItem(seen: Partial<Item>, patch: ItemPatch, now: Partial<Item>, undo = false): ItemPatch {
  const out: ItemPatch = { ...patch };
  for (const [levels, active, ...rest] of SIDES) {
    const mine = patch[levels];
    if (mine) out[levels] = mergeLevels(seen[levels] ?? [], mine, now[levels] ?? [], undo);
    if (!patch[active] || !seen[active] || !now[active]) continue;
    for (const key of rest) if ((patch[key] ?? null) === (seen[key] ?? null)) Object.assign(out, { [key]: now[key] ?? null });
  }
  return out;
}

/** ¿Depende de lo que haya ahora en la cuenta? */
export const needsNow = (patch: ItemPatch) => SIDES.some(([levels, active]) => patch[levels] || patch[active]);

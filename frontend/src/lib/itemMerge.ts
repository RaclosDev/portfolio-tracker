import { MAX_BUY_LEVELS, type Item, type ItemPatch } from '@/shared';

/** Qué nivel de `to` es cada uno de `from`: el mismo precio o, si se ha cambiado, el que ocupa su sitio; -1, quitado. */
function pairs(from: readonly number[], to: readonly number[]): number[] {
  const walk = (i: number, j: number): { cost: number; at: number[] } => {
    if (i === from.length) return { cost: to.length - j, at: [] };
    const gone = walk(i + 1, j);
    let best = { cost: gone.cost + 1, at: [-1, ...gone.at] };
    for (let k = j; k < to.length; k++) {
      const [a, b] = [from[i]!, to[k]!];
      // El que sigue en la otra lista no es otro cambiado: ha cambiado de puesto.
      if (a !== b && (to.includes(a) || from.includes(b))) continue;
      const rest = walk(i + 1, k + 1);
      const cost = rest.cost + k - j + (a === b ? 0 : 1 + Math.min(0.9, Math.abs(Math.log(b / a)) / 10));
      if (cost < best.cost) best = { cost, at: [k, ...rest.at] };
    }
    return best;
  };
  return walk(0, 0).at;
}

/**
 * Precios de compra (o de venta) que hay que guardar cuando otro dispositivo ha podido cambiarlos: `mine` (lo que se ha
 * puesto, partiendo de `seen`), con lo que el otro haya hecho en los demás (`now`). El servidor sustituye la lista entera, y
 * mandar la de aquí deshacía el nivel que había tocado el otro. Sin nadie más es `mine` tal cual, en su orden; lo escrito
 * aquí está siempre, y si los dos han tocado el mismo nivel, queda. Quitar uno que el otro ha cambiado lo deja.
 *
 * `undo`: al deshacer, lo que ya no está como se dejó no se toca.
 */
export function mergeLevels(seen: readonly number[], mine: readonly number[], now: readonly number[], undo = false): number[] {
  const toMine = pairs(seen, mine);
  const toNow = pairs(seen, now);
  /** `at`: su puesto en `now`. `extra`: el que se va si no caben todos. */
  const out: { price: number; at: number; extra?: boolean }[] = [];
  mine.forEach((price, i) => {
    const was = seen.includes(price) ? seen.indexOf(price) : toMine.indexOf(i);
    const at = toNow[was] ?? -1;
    const written = !seen.includes(price) || (seen.length === mine.length && seen[i] !== price);
    if (now.includes(price)) out.push({ price, at: now.indexOf(price) });
    else if (written && (!undo || was < 0 || now.includes(seen[was]!))) out.push({ price, at, extra: undo && was < 0 });
    else if (at >= 0 && !mine.includes(now[at]!)) out.push({ price: now[at]!, at });
  });
  now.forEach((price, at) => {
    if (seen.includes(price) || out.some((l) => l.price === price)) return;
    // Los dos han cambiado el mismo.
    if (out.some((l) => l.at === at)) return;
    out.splice(out.findLastIndex((l) => l.at >= 0 && l.at < at) + 1, 0, { price, at, extra: !undo });
  });
  while (out.length > MAX_BUY_LEVELS) out.splice(out.findLastIndex((l) => l.extra), 1);
  return out.map((l) => l.price);
}

const SIDES = [
  ['buyPrices', 'orderActive', 'orderPrice', 'orderUntil'],
  ['sellPrices', 'sellOrderActive', 'sellOrderPrice', 'sellOrderUntil'],
] as const;

/** Un cambio pensado sobre `seen`, hecho sobre `now`: los niveles, uno a uno; de una orden que sigue puesta, solo lo cambiado. */
export function mergeItem(seen: Partial<Item>, patch: ItemPatch, now: Partial<Item>, undo = false): ItemPatch {
  const out: ItemPatch = { ...patch };
  // Al deshacer, lo que se ha vuelto a cambiar se queda como esté.
  if (undo) for (const key of Object.keys(patch) as (keyof Item & keyof ItemPatch)[]) if (!Array.isArray(patch[key]) && (now[key] ?? null) !== (seen[key] ?? null)) delete out[key];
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

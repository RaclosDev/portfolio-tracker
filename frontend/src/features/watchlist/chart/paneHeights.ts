import { MAIN_PANE } from '../indicators.ts';

/**
 * Altos de los paneles tras arrastrar un separador, relativos al del precio. Se apuntan los de los paneles abiertos; los
 * plegados y los ocultos conservan el suyo, y los que ya no existen se olvidan. `null` si no hay nada nuevo que guardar.
 *
 * `order` y `factors`: clave y alto de cada panel a la vista, el del precio primero. `known`: los que hay, también ocultos.
 * `usual`: el de un panel que nadie ha tocado; tocar el gráfico sin tirar de nada no lo guarda.
 */
export function heightsAfterDrag(
  saved: Readonly<Record<string, number>>,
  order: readonly string[],
  factors: readonly number[],
  { collapsed, maxPane, known, usual }: { collapsed: readonly string[]; maxPane: string | null; known: ReadonlySet<string>; usual: number },
): Record<string, number> | null {
  const main = factors[0];
  // Con uno maximizado los demás no tienen alto propio.
  if (!main || (maxPane && order.includes(maxPane))) return null;
  const now = order.flatMap((k, i): [string, number][] => (i > 0 && !collapsed.includes(k) ? [[k, Math.round((factors[i]! / main) * 1000) / 1000]] : []));
  if (!now.some(([k, v]) => Math.abs((saved[k] ?? usual) - v) > 0.01)) return null;
  return { ...Object.fromEntries(Object.entries(saved).filter(([k]) => known.has(k))), ...Object.fromEntries(now) };
}

/** Si el panel maximizado se queda así al cambiar los indicadores a la vista (id → panel): sigue estando y nada nuevo queda detrás. */
export function staysMaximized(max: string, before: ReadonlyMap<string, string>, now: ReadonlyMap<string, string>): boolean {
  const entries = [...now];
  return (max === MAIN_PANE || entries.some(([, pane]) => pane === max)) && entries.every(([id, pane]) => pane === max || before.get(id) === pane);
}

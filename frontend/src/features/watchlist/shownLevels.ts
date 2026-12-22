import type { LevelView, WatchlistRow } from '@/shared';
import type { Side } from './side.ts';

/** Un precio de los que caben en la fila de una pantalla estrecha: de compra o de venta y cuál de los tres es. */
export interface ShownLevel {
  side: 'buy' | 'sell';
  /** 0 para «Compra 1» o «Venta 1». */
  index: number;
  level: LevelView;
}

/** Lo que le falta a la cotización para llegar (0 si ya está en zona); sin cotización, lo último. */
const gap = ({ level }: ShownLevel) => (level.status === 'reached' ? 0 : level.distancePct == null ? Infinity : Math.abs(level.distancePct));

/**
 * Los dos precios que enseña la fila del móvil: los que el valor tenga. Con solo compras, las dos primeras; con solo
 * ventas (lo normal en lo que ya está en cartera), las dos primeras; con ambas, una de cada y delante la más cercana.
 * Si la lista mira un solo lado, solo los de ese lado.
 */
export function shownLevels({ metrics }: Pick<WatchlistRow, 'metrics'>, view: Side = 'all'): (ShownLevel | undefined)[] {
  const of = (side: ShownLevel['side'], levels: LevelView[] = []) => levels.map((level, index): ShownLevel => ({ side, index, level }));
  const buys = of('buy', metrics.levels);
  const sells = of('sell', metrics.sellLevels);
  if (view === 'buy' || (view === 'all' && !sells.length)) return [buys[0], buys[1]];
  if (view === 'sell' || !buys.length) return [sells[0], sells[1]];
  return gap(sells[0]!) < gap(buys[0]!) ? [sells[0], buys[0]] : [buys[0], sells[0]];
}

/** Título de las dos columnas: «Compra 1» o «Venta 1» si toda la lista es de un lado y, mezclada, «Nivel 1». */
export function shownTitle(rows: readonly Pick<WatchlistRow, 'metrics'>[], column: number, view: Side = 'all'): string {
  if (view !== 'all') return `${view === 'buy' ? 'Compra' : 'Venta'} ${column + 1}`;
  const buys = rows.some((r) => r.metrics.levels.length > 0);
  const sells = rows.some((r) => (r.metrics.sellLevels?.length ?? 0) > 0);
  return `${!sells ? 'Compra' : !buys ? 'Venta' : 'Nivel'} ${column + 1}`;
}

/** Para ordenar por la segunda columna: lo más cerca del precio que se ve en ella, arriba (como `nearestGap`). */
export function secondGap(row: Pick<WatchlistRow, 'metrics'>, view: Side = 'all'): number | null {
  const second = shownLevels(row, view)[1];
  const g = second && gap(second);
  return g == null || g === Infinity ? null : -g || 0;
}

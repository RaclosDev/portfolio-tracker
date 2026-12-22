import { describe, expect, it } from 'vitest';
import type { LevelView, WatchlistRow } from '@/shared';
import { secondGap, shownLevels, shownTitle } from './shownLevels.ts';

const level = (price: number, distancePct: number | null, status: LevelView['status'] = 'far') => ({ price, distancePct, status }) as LevelView;
const row = (levels: LevelView[], sellLevels: LevelView[] = []) => ({ metrics: { levels, sellLevels } }) as unknown as WatchlistRow;
const names = (r: WatchlistRow) => shownLevels(r).map((l) => l && `${l.side}${l.index + 1}`);

describe('precios que enseña la fila del móvil', () => {
  const buys = [level(90, -0.1), level(80, -0.2), level(70, -0.3)];
  const sells = [level(120, 0.2), level(140, 0.4)];

  it('enseña los que tiene el valor: solo compras, solo ventas o ninguno', () => {
    expect(names(row(buys))).toEqual(['buy1', 'buy2']);
    expect(names(row([], sells))).toEqual(['sell1', 'sell2']);
    expect(names(row([], sells.slice(0, 1)))).toEqual(['sell1', undefined]);
    expect(names(row([]))).toEqual([undefined, undefined]);
  });

  it('con compra y venta enseña una de cada, la más cercana delante', () => {
    expect(names(row(buys, sells))).toEqual(['buy1', 'sell1']);
    expect(names(row(buys, [level(105, 0.05)]))).toEqual(['sell1', 'buy1']);
    expect(names(row([level(99, -0.01)], [level(95, -0.05, 'reached')]))).toEqual(['sell1', 'buy1']);
    expect(names(row([level(99, null, 'unknown')], [level(95, null, 'unknown')]))).toEqual(['buy1', 'sell1']);
  });

  it('mirando solo compras o solo ventas, enseña y ordena por ese lado', () => {
    const both = row(buys, sells);
    expect(shownLevels(both, 'buy').map((l) => `${l!.side}${l!.index + 1}`)).toEqual(['buy1', 'buy2']);
    expect(shownLevels(both, 'sell').map((l) => `${l!.side}${l!.index + 1}`)).toEqual(['sell1', 'sell2']);
    expect(shownTitle([both], 0, 'sell')).toBe('Venta 1');
    expect(secondGap(both, 'sell')).toBe(-0.4);
  });

  it('titula las columnas según lo que haya en la lista', () => {
    expect(shownTitle([row(buys), row([])], 0)).toBe('Compra 1');
    expect(shownTitle([row([], sells)], 1)).toBe('Venta 2');
    expect(shownTitle([row(buys), row([], sells)], 0)).toBe('Nivel 1');
  });

  it('ordena la segunda columna por lo que se ve en ella', () => {
    expect(secondGap(row(buys, sells))).toBe(-0.2);
    expect(secondGap(row([], [sells[0]!, level(95, -0.05, 'reached')]))).toBe(0);
    expect(secondGap(row(buys.slice(0, 1)))).toBeNull();
  });
});

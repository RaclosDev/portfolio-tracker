/** Velas: Heikin Ashi, historia antigua delante de la reciente y fechas estables entre precios en directo. */
import type { Candle } from '@/shared';
import { useMemo, useRef } from 'react';

/** Velas Heikin Ashi: cada una promedia la anterior, como en TradingView (los indicadores siguen con las reales). */
export function heikinAshi(bars: Candle[]): Candle[] {
  const out: Candle[] = [];
  for (const b of bars) {
    const prev = out.at(-1);
    const c = (b.o + b.h + b.l + b.c) / 4;
    const o = prev ? (prev.o + prev.c) / 2 : (b.o + b.c) / 2;
    out.push({ ...b, o, c, h: Math.max(b.h, o, c), l: Math.min(b.l, o, c) });
  }
  return out;
}

/** Antepone a las velas recientes (las que se actualizan en directo) las más antiguas que traiga la historia. */
export function prependOlder(older: Candle[] | undefined, recent: Candle[]): Candle[] {
  const first = recent[0]?.t;
  if (!older?.length || !first) return recent;
  const before = older.filter((c) => c.t < first);
  return before.length ? [...before, ...recent] : recent;
}

/**
 * Fechas de las velas que solo cambian de identidad cuando cambia alguna fecha: el precio en directo cambia `bars`
 * cada dos segundos, pero lo que solo depende de las fechas (marcas, dividendos, comparación) no tiene que rehacerse.
 */
export function useStableDates(bars: readonly Candle[]): string[] {
  const ref = useRef<string[]>([]);
  return useMemo(() => {
    const prev = ref.current;
    if (prev.length === bars.length && bars.every((b, i) => b.t === prev[i])) return prev;
    return (ref.current = bars.map((b) => b.t));
  }, [bars]);
}

export const sameBar = (a: Candle, b: Candle) => a.t === b.t && a.o === b.o && a.h === b.h && a.l === b.l && a.c === b.c;

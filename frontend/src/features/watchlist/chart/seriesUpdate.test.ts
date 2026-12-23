import type { Candle } from '@/shared';
import type { Time } from 'lightweight-charts';
import { describe, expect, it, vi } from 'vitest';
import { computeAll, defaultParams, INDICATOR_DEFS, type IndKind, type Indicator } from '../indicators.ts';
import { linePoints, loadPoints, tailUpdate, type Point } from './seriesUpdate.ts';

/** Lo que hace `update()` de la librería: sustituye el último punto si es de la misma fecha o añade uno detrás. */
function applyUpdate(prev: Point[], tail: Point[]): Point[] {
  const out = [...prev];
  for (const p of tail) {
    const last = out.at(-1);
    if (last && last.time === p.time) out[out.length - 1] = p;
    else if (!last || p.time > last.time) out.push(p);
    else throw new Error('update() no admite puntos anteriores al último');
  }
  return out;
}

const day = (i: number) => new Date(Date.UTC(2024, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
function series(len: number): Candle[] {
  let p = 100;
  return Array.from({ length: len }, (_, i) => {
    const o = p;
    p = Math.max(1, p + Math.sin(i / 3) * 2 + (i % 7) - 3);
    return { t: day(i), o, h: Math.max(o, p) + 1, l: Math.min(o, p) - 1, c: p, v: 1000 + (i % 13) * 100 };
  });
}

/** Puntos de todas las líneas de los indicadores, como los carga el gráfico. */
function allPoints(bars: Candle[], inds: Indicator[]) {
  const data = computeAll(bars, inds);
  const timeAt = (i: number) => day(i) as Time;
  const out = new Map<string, Point[]>();
  for (const ind of inds) {
    const def = INDICATOR_DEFS[ind.kind];
    for (const l of def.lines) out.set(`${ind.id}:${l.key}`, linePoints(data.get(ind.id)![l.key] ?? [], bars, l, timeAt));
  }
  return out;
}

const KINDS: IndKind[] = ['sma', 'ema', 'wma', 'hma', 'rsi', 'macd', 'volume', 'bb', 'ao', 'stoch', 'atr', 'obv', 'ichimoku', 'aroon', 'lsma'];
const inds: Indicator[] = KINDS.map((kind) => ({ id: kind, kind, params: defaultParams(kind), color: '#2962FF' }));

describe('precio en directo: actualizar el último punto da lo mismo que recargar (F3)', () => {
  const base = series(300);
  const before = allPoints(base, inds);
  // Tick: cambia el cierre (y el máximo) de la última vela.
  const tick = [...base.slice(0, -1), { ...base.at(-1)!, c: base.at(-1)!.c + 3, h: base.at(-1)!.h + 3 }];
  // Se cierra la vela y se abre otra: la anterior queda con su cierre final y entra una nueva.
  const next = [...tick, { t: day(300), o: tick.at(-1)!.c, h: tick.at(-1)!.c + 1, l: tick.at(-1)!.c - 1, c: tick.at(-1)!.c + 0.5, v: 400 }];

  for (const [name, bars, prev] of [['tick', tick, before], ['vela nueva', next, allPoints(tick, inds)]] as const) {
    it(`mismo resultado en cada línea (${name})`, () => {
      const after = allPoints(bars, inds);
      let incremental = 0;
      for (const [key, want] of after) {
        const had = prev.get(key)!;
        const tail = tailUpdate(had, want);
        // Lo que acaba teniendo la serie por cualquiera de los dos caminos es lo mismo que setData(want).
        expect(tail ? applyUpdate(had, tail) : want, key).toEqual(want);
        if (tail) {
          incremental++;
          expect(tail.length, key).toBeLessThanOrEqual(2);
        }
      }
      // Las medias, osciladores y el volumen se actualizan sin recargar (solo Ichimoku tiene que recargar).
      for (const kind of ['sma', 'ema', 'rsi', 'macd', 'volume', 'bb', 'atr']) {
        for (const l of INDICATOR_DEFS[kind as IndKind].lines) expect(tailUpdate(prev.get(`${kind}:${l.key}`), after.get(`${kind}:${l.key}`)!), `${kind}:${l.key}`).not.toBeNull();
      }
      expect(incremental).toBeGreaterThan(20);
    });
  }

  it('recarga entera si cambia algo anterior al último punto o si hay menos puntos', () => {
    const p = (t: string, value: number): Point => ({ time: t as Time, value });
    const had = [p('a', 1), p('b', 2), p('c', 3)];
    expect(tailUpdate(had, [p('a', 1), p('b', 9), p('c', 3)])).toBeNull();
    expect(tailUpdate(had, [p('a', 1), p('b', 2)])).toBeNull();
    expect(tailUpdate(had, [p('a', 1), p('b', 2), p('d', 3)])).toBeNull();
    expect(tailUpdate(undefined, had)).toBeNull();
    expect(tailUpdate(had, had)).toEqual([]);
    expect(tailUpdate(had, [...had.slice(0, 2), p('c', 4), p('d', 5)])).toEqual([p('c', 4), p('d', 5)]);
  });

  it('varios precios seguidos: solo se recarga la primera vez, aunque la librería cambie el punto que recibe', () => {
    const all = (Object.keys(INDICATOR_DEFS) as IndKind[]).map((kind) => ({ id: kind, kind, params: defaultParams(kind), color: '#2962FF' }));
    const shown = new Map<string, { data: Point[]; prev?: Point[]; setData: (d: Point[]) => void; update: (p: Point) => void }>();
    const reloads = vi.fn<(key: string) => void>();
    for (const bars of [base, tick, [...tick.slice(0, -1), { ...tick.at(-1)!, c: tick.at(-1)!.c - 1 }], next]) {
      for (const [key, want] of allPoints(bars, all)) {
        const se = shown.get(key) ?? {
          data: [] as Point[],
          prev: undefined as Point[] | undefined,
          setData(d: Point[]) { reloads(key); this.data = d.map((q) => ({ ...q })); },
          update(q: Point) {
            this.data = applyUpdate(this.data, [{ ...q }]);
            // Como la de verdad: «2026-12-22» pasa a ser { year, month, day } en el propio objeto.
            q.time = { year: 2026, month: 12, day: 22 };
          },
        };
        shown.set(key, se);
        loadPoints(se, se.prev, want);
        se.prev = want;
        expect(se.data, key).toEqual(allPoints(bars, all.filter((x) => key.startsWith(`${x.id}:`))).get(key));
      }
    }
    for (const kind of ['sma', 'ema', 'rsi', 'macd', 'volume', 'bb', 'atr'] as const) {
      for (const l of INDICATOR_DEFS[kind].lines) expect(reloads.mock.calls.filter(([k]) => k === `${kind}:${l.key}`), `${kind}:${l.key}`).toHaveLength(1);
    }
  }, 30_000); // calcula todos los indicadores cuatro veces: con la máquina ocupada pasaba de los 5 s
});

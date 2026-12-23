import type { SeriesAttachedParameter, SeriesType, Time } from 'lightweight-charts';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DrawingsPrimitive } from './DrawingsPrimitive.ts';

const make = () => {
  const prim = new DrawingsPrimitive();
  prim.dates = ['2026-11-13', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19'];
  prim.attached({
    chart: { timeScale: () => ({ logicalToCoordinate: (l: number) => l * 10 }) },
    series: { priceToCoordinate: (p: number) => 100 - p },
    requestUpdate: () => {},
  } as unknown as SeriesAttachedParameter<Time, SeriesType>);
  return prim;
};

describe('DrawingsPrimitive', () => {
  beforeAll(() => { vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) }); });
  it('un dibujo oculto en este intervalo no deja su etiqueta en los ejes', () => {
    const prim = make();
    const labels = () => {
      prim.update();
      return [prim.priceAxisViews().length, prim.timeAxisViews().length];
    };
    prim.drawings = (['hline', 'hray', 'vline'] as const).map((type) => ({ id: type, type, points: [{ t: '2026-11-17', p: 10 }] }));
    expect(labels()).toEqual([2, 1]);
    prim.drawings = prim.drawings.map((d) => ({ ...d, hideOn: ['D'] }));
    expect(labels()).toEqual([0, 0]);
    prim.step = 'W';
    expect(labels()).toEqual([2, 1]);
  });

  it('la línea de información dice variación, porcentaje, velas y días', () => {
    const prim = make();
    expect(prim.info({ t: '2026-11-13', p: 10 }, { t: '2026-11-17', p: 11 })).toBe('+1,00 (10,00 %) · 2 velas · 4 días');
    expect(prim.info({ t: '2026-11-16', p: 10 }, { t: '2026-11-17', p: 9.5 })).toMatch(/^[-−]0,50 \([-−]5,00 %\) · 1 vela · 1 día$/);
  });

  it('en velas de varios días un dibujo se pinta en la que contiene su fecha', () => {
    const prim = make();
    prim.dates = ['2026-11-02', '2026-11-09', '2026-11-16'];
    prim.mult = 5;
    expect(prim.x('2026-11-12')).toBe(10);
    expect(prim.x('2026-11-19')).toBe(20);
  });

  /** Pinta en un lienzo de mentira de `width` × 200 y devuelve los textos y los círculos (las asas). */
  const paint = (prim: DrawingsPrimitive, width: number) => {
    const texts: { text: string; x: number; color: string }[] = [];
    let arcs = 0;
    const ctx: Record<string, unknown> = {
      measureText: (t: string) => ({ width: t.length * 6 }),
      fillText(this: { fillStyle: string }, text: string, x: number) { texts.push({ text, x, color: this.fillStyle }); },
      arc: () => { arcs++; },
    };
    const context = new Proxy(ctx, { get: (o, k) => o[k as string] ?? (() => {}), set: (o, k, v) => { o[k as string] = v; return true; } });
    const target = { useMediaCoordinateSpace: (cb: (s: unknown) => void) => cb({ context, mediaSize: { width, height: 200 } }) };
    prim.paneViews()[0]!.renderer()!.draw(target as never);
    return { texts, arcs };
  };
  const scrolled = (by: number) => {
    const prim = make();
    prim.attached({
      chart: { timeScale: () => ({ logicalToCoordinate: (l: number) => l * 10 - by }) },
      series: { priceToCoordinate: (p: number) => 100 - p },
      requestUpdate: () => {},
    } as unknown as SeriesAttachedParameter<Time, SeriesType>);
    return prim;
  };

  it('las zonas horarias de Fibonacci conservan número y color al salir la primera por la izquierda', () => {
    const drawings = [{ id: 'f', type: 'fibtime' as const, points: [{ t: '2026-11-13', p: 10 }, { t: '2026-11-17', p: 10 }] }];
    const all = scrolled(0);
    all.drawings = drawings;
    const some = scrolled(30);
    some.drawings = drawings;
    const before = paint(all, 400).texts;
    const after = paint(some, 400).texts;
    expect(after.length).toBeGreaterThan(0);
    expect(after[0]!.text).not.toBe(before[0]!.text);
    for (const t of after) expect(before.find((b) => b.text === t.text)?.color ?? t.color).toBe(t.color);
    expect(after.map((t) => t.x - 3 + 30)).toEqual(after.map((t) => Number(t.text) * 20));
  });

  it('la etiqueta de la regla y de los rangos no se corta por los lados', () => {
    const prim = make();
    const points = [{ t: '2026-11-13', p: 10 }, { t: '2026-11-16', p: 12 }];
    prim.drawings = (['pricerange', 'daterange', 'datepricerange'] as const).map((type) => ({ id: type, type, points }));
    prim.measure = { a: points[0]!, b: points[1]!, done: true };
    const { texts } = paint(prim, 300);
    expect(texts).toHaveLength(4);
    for (const t of texts) expect(t.x - (t.text.length * 6) / 2).toBeGreaterThanOrEqual(0);
  });

  it('el emoji elegido no lleva asa encima', () => {
    const prim = make();
    prim.drawings = [{ id: 'e', type: 'emoji', text: '👍', points: [{ t: '2026-11-16', p: 10 }] }];
    prim.selected = 'e';
    expect(paint(prim, 300).arcs).toBe(0);
    prim.drawings = [{ id: 'e', type: 'note', points: [{ t: '2026-11-16', p: 10 }] }];
    expect(paint(prim, 300).arcs).toBeGreaterThan(0);
  });

  it('el texto anclado no se sale del panel, ni al arrastrarlo ni si se guardó fuera', () => {
    const prim = make();
    prim.width = 300;
    prim.height = 200;
    const d = { id: 'a', type: 'anchoredtext' as const, text: 'Mi nota', points: [{ t: '2026-11-16', p: 10 }], levels: [0.98, 0.98] };
    const inside = (x: typeof d | ReturnType<typeof prim.moveAnchored>) => {
      const [[x0, y0], , [x1, y1]] = prim.geo(x).areas[0]! as unknown as [number[], number[], number[]];
      expect(x0).toBeGreaterThanOrEqual(-4);
      expect(y0).toBeGreaterThanOrEqual(0);
      expect(x1).toBeLessThanOrEqual(300);
      expect(y1).toBeLessThanOrEqual(200);
      return y1!;
    };
    const y = inside(d);
    // Desde donde se ve: subir 10 px se nota aunque lo guardado estuviera más abajo.
    expect(inside(prim.moveAnchored(d, 0, -10))).toBeCloseTo(y - 10, 3);
    inside(prim.moveAnchored(d, 500, 500));
    inside(prim.moveAnchored(d, -500, -500));
  });
});

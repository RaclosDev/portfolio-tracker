import type { SeriesAttachedParameter, SeriesType, Time } from 'lightweight-charts';
import { describe, expect, it } from 'vitest';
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
});

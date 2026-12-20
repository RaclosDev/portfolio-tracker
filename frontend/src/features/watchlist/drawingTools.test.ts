import { describe, expect, it } from 'vitest';
import { chartDrawingSchema } from '@/shared';
import { lineBreak, parseLevels, regression, TOOL_CLICKS } from './chartDrawing.ts';

describe('herramientas de dibujo nuevas', () => {
  it('recta de regresión: pendiente exacta y sin desviación en una recta', () => {
    const r = regression([1, 2, 3, 4, 5], 0, 4)!;
    expect(r.b).toBeCloseTo(1);
    expect(r.a).toBeCloseTo(1);
    expect(r.sd).toBeCloseTo(0);
  });

  it('niveles de Fibonacci escritos a mano, con coma decimal', () => {
    expect(parseLevels('0; 0,382 1.618;0,5')).toEqual([0, 0.382, 0.5, 1.618]);
    expect(parseLevels('0; abc')).toBeNull();
  });

  it('clics de cada herramienta: el pincel y la trayectoria no tienen tope', () => {
    expect(TOOL_CLICKS.xabcd).toBe(5);
    expect(TOOL_CLICKS.hs).toBe(7);
    expect(TOOL_CLICKS.path).toBe(Infinity);
  });

  it('el esquema acepta los nuevos dibujos y comprueba sus puntos', () => {
    const pt = { t: '2026-12-01', p: 10 };
    expect(chartDrawingSchema.safeParse({ id: 'a', type: 'pitchfork', points: [pt, pt, pt] }).success).toBe(true);
    expect(chartDrawingSchema.safeParse({ id: 'a', type: 'pitchfork', points: [pt, pt] }).success).toBe(false);
    expect(chartDrawingSchema.safeParse({ id: 'a', type: 'brush', points: Array(50).fill(pt) }).success).toBe(true);
    expect(chartDrawingSchema.safeParse({ id: 'a', type: 'fib', points: [pt, pt], levels: [0, 0.5, 1], hideOn: ['1m'] }).success).toBe(true);
  });

  it('ruptura de línea: solo las velas que rompen las tres últimas líneas', () => {
    const bar = (i: number, c: number) => ({ t: `2026-01-${String(i + 1).padStart(2, '0')}`, o: c, h: c, l: c, c });
    const closes = [10, 11, 12, 11.5, 13, 9, 8];
    const out = lineBreak(closes.map((c, i) => bar(i, c)));
    // 11,5 no rompe nada; 9 baja del mínimo de las tres últimas líneas y el giro empieza en la base de la última (12).
    expect(out.map((b) => b.c)).toEqual([10, 11, 12, 13, 9, 8]);
    expect(out.at(-2)).toMatchObject({ o: 12, c: 9 });
  });
});

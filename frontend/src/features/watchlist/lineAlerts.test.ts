import type { ChartDrawing } from '@/shared';
import { describe, expect, it } from 'vitest';
import { alertWins, followLines, onLine } from './lineAlerts.ts';

const flat = (id: string, p: number, type: ChartDrawing['type'] = 'hline'): ChartDrawing => ({ id, type, points: [{ t: '2026-12-01', p }] });
const a = (id: string, price: number) => ({ id, price });

describe('avisos puestos sobre una horizontal', () => {
  it('son los que están a su precio, redondeado como al crearlos', () => {
    expect(onLine(flat('l', 49.49832), a('x', 49.5))).toBe(true);
    expect(onLine(flat('l', 49.49832, 'hray'), a('x', 49.5))).toBe(true);
    expect(onLine(flat('l', 49.49832), a('x', 49.6))).toBe(false);
    expect(onLine({ id: 't', type: 'trend', points: [{ t: '2026-12-01', p: 49.5 }, { t: '2026-12-10', p: 51 }] }, a('x', 49.5))).toBe(false);
  });

  it('van con la línea, todos los que tenga, y los demás se quedan', () => {
    const change = { before: [flat('l', 49.49832), flat('m', 60)], after: [flat('l', 50.12345), flat('m', 60)] };
    expect([...followLines(change, [a('x', 49.5), a('y', 49.5), a('suelto', 49.6), a('m', 60)])]).toEqual([['x', 50.12], ['y', 50.12]]);
  });

  it('al deshacer vuelven los que se movieron, no otro que ya estuviera a ese precio', () => {
    const back = { before: [flat('l', 50.12)], after: [flat('l', 49.5)] };
    expect([...followLines(back, [a('x', 50.12), a('otro', 50.12)], ['x'])]).toEqual([['x', 49.5]]);
  });

  it('borrar la línea, crearla o clonarla no toca los avisos', () => {
    expect(followLines({ before: [flat('l', 49.5)], after: [] }, [a('x', 49.5)]).size).toBe(0);
    expect(followLines({ before: [flat('l', 49.5)], after: [flat('l', 49.5), flat('copia', 48)] }, [a('x', 49.5)]).size).toBe(0);
  });
});

it('se coge lo más cercano; a la misma altura, el dibujo; dentro de un relleno, el aviso', () => {
  expect(alertWins(0, null)).toBe(true);
  expect(alertWins(1, 2)).toBe(false);
  expect(alertWins(0, 5)).toBe(true);
  expect(alertWins(5, 0)).toBe(false);
  expect(alertWins(3, Infinity)).toBe(true);
});

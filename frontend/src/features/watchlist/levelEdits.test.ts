import { DEFAULT_SETTINGS, computeMetrics, type Item, type Quote, type WatchlistRow } from '@/shared';
import { describe, expect, it } from 'vitest';
import { redoLevel, undoLevel } from './sell.ts';
import { createLevelSaver, withLevelEdits, type LevelEdits } from './levelEdits.ts';

const item = { id: 7, buyPrices: [10, 9], sellPrices: [20] } as unknown as Item;
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  const sent: { data: LevelEdits[number]; ok: () => void; fail: () => void }[] = [];
  let edits: LevelEdits = {};
  const save = createLevelSaver(
    (_id, data) => new Promise<void>((resolve, reject) => sent.push({ data, ok: resolve, fail: () => reject(new Error('red')) })),
    (e) => { edits = e; },
  );
  return { sent, save, edits: () => edits };
}

describe('precios cambiados en la tabla', () => {
  it('dos cambios seguidos con la red lenta se suman, y el segundo espera al primero', async () => {
    const t = setup();
    // La fila es la misma en las dos llamadas: el servidor aún no ha contestado al primero.
    void t.save(item, 'buy', 0, 11);
    void t.save(item, 'buy', 1, 8);
    expect(t.edits()[7]).toEqual({ buyPrices: [11, 8] });
    await flush();
    expect(t.sent.map((s) => s.data)).toEqual([{ buyPrices: [11, 9] }]);
    t.sent[0]!.ok();
    await flush();
    expect(t.sent[1]!.data).toEqual({ buyPrices: [11, 8] });
    expect(t.edits()[7]).toEqual({ buyPrices: [11, 8] });
    t.sent[1]!.ok();
    await flush();
    expect(t.edits()).toEqual({});
  });

  it('si uno falla, el siguiente se envía igual y lo pintado vuelve a lo del servidor', async () => {
    const t = setup();
    const first = t.save(item, 'buy', 0, 11).catch((e: Error) => e.message);
    void t.save(item, 'sell', 1, 25);
    await flush();
    t.sent[0]!.fail();
    expect(await first).toBe('red');
    await flush();
    expect(t.sent[1]!.data).toEqual({ sellPrices: [20, 25] });
    t.sent[1]!.ok();
    await flush();
    expect(t.edits()).toEqual({});
  });

  it('las filas cambiadas llevan sus distancias rehechas y las demás son el mismo objeto', () => {
    const quote = { price: 10, currency: 'EUR' } as Quote;
    const row = (id: number): WatchlistRow => {
      const it = { ...item, id };
      return { item: it, quote, targets: null, metrics: computeMetrics({ item: it, quote, targets: null, fxRate: 1, settings: DEFAULT_SETTINGS, today: '2026-12-22' }) };
    };
    const rows = [row(7), row(8)];
    expect(withLevelEdits(rows, {}, DEFAULT_SETTINGS)).toBe(rows);
    const out = withLevelEdits(rows, { 7: { buyPrices: [5] } }, DEFAULT_SETTINGS);
    expect(out[0]!.metrics.levels).toHaveLength(1);
    expect(out[0]!.metrics.levels[0]!.distancePct).toBeCloseTo(-0.5);
    expect(out[1]).toBe(rows[1]);
  });
});

describe('deshacer un precio cambiado en la tabla', () => {
  it('devuelve solo ese, sin tocar los que se han cambiado después', () => {
    // 8,19 y 7,70 → 8 y 7: se deshacen los dos, en cualquier orden.
    expect(undoLevel([8, 7], 0, 8.19, 8)).toEqual([8.19, 7]);
    expect(undoLevel([8.19, 7], 1, 7.7, 7)).toEqual([8.19, 7.7]);
  });
  it('uno quitado vuelve a su sitio, y los demás a los suyos', () => {
    expect(undoLevel([7.7], 0, 8.19, null)).toEqual([8.19, 7.7]);
  });
});

describe('repetir un precio que no se pudo guardar', () => {
  it('cambia solo ese, sobre los precios de ahora', () => {
    expect(redoLevel([10, 8], 0, 10, 11)).toEqual([11, 8]);
    // Otro dispositivo ha puesto uno delante: sigue siendo el mismo.
    expect(redoLevel([12, 10, 8], 0, 10, 11)).toEqual([12, 11, 8]);
    expect(redoLevel([10, 8], 2, null, 7)).toEqual([10, 8, 7]);
  });
  it('si ya se había guardado y se perdió la respuesta, no quita ni repite nada', () => {
    expect(redoLevel([11, 8], 0, 10, 11)).toEqual([11, 8]);
    expect(redoLevel([10, 7], 1, null, 7)).toEqual([10, 7]);
    // Quitado el 10: el 8 ocupa su sitio y no se va con él.
    expect(redoLevel([10, 8], 0, 10, null)).toEqual([8]);
    expect(redoLevel([8], 0, 10, null)).toEqual([8]);
  });
});

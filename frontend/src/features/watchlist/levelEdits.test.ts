import { DEFAULT_SETTINGS, computeMetrics, type Item, type Quote, type WatchlistRow } from '@/shared';
import { describe, expect, it } from 'vitest';
import { mergeLevels } from '../../lib/itemMerge.ts';
import { nextLevels } from './sell.ts';
import { createLevelSaver, withLevelEdits, type LevelChange, type LevelEdits } from './levelEdits.ts';

const item = { id: 7, buyPrices: [10, 9], sellPrices: [20] } as unknown as Item;
const put = (index: number, value: number) => (from: readonly number[]) => ({ from, to: nextLevels(from, index, value) });
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  const sent: { field: string; change: LevelChange; ok: () => void; fail: () => void }[] = [];
  let edits: LevelEdits = {};
  const save = createLevelSaver(
    (_id, field, change) => new Promise<void>((resolve, reject) => sent.push({ field, change, ok: resolve, fail: () => reject(new Error('red')) })),
    (e) => { edits = e; },
  );
  return { sent, save, edits: () => edits };
}

describe('precios cambiados en la tabla', () => {
  it('dos cambios seguidos con la red lenta se suman, y el segundo espera al primero', async () => {
    const t = setup();
    // La fila es la misma en las dos llamadas: el servidor aún no ha contestado al primero.
    void t.save(item, 'buy', put(0, 11));
    void t.save(item, 'buy', put(1, 8));
    expect(t.edits()[7]).toEqual({ buyPrices: [11, 8] });
    await flush();
    expect(t.sent.map((s) => s.change)).toEqual([{ from: [10, 9], to: [11, 9] }]);
    t.sent[0]!.ok();
    await flush();
    expect(t.sent[1]!.change).toEqual({ from: [11, 9], to: [11, 8] });
    expect(t.edits()[7]).toEqual({ buyPrices: [11, 8] });
    t.sent[1]!.ok();
    await flush();
    expect(t.edits()).toEqual({});
  });

  it('si uno falla, el siguiente se envía igual y lo pintado vuelve a lo del servidor', async () => {
    const t = setup();
    const first = t.save(item, 'buy', put(0, 11)).catch((e: Error) => e.message);
    void t.save(item, 'sell', put(1, 25));
    await flush();
    t.sent[0]!.fail();
    expect(await first).toBe('red');
    await flush();
    expect(t.sent[1]).toMatchObject({ field: 'sellPrices', change: { from: [20], to: [20, 25] } });
    t.sent[1]!.ok();
    await flush();
    expect(t.edits()).toEqual({});
  });

  /** La cuenta tenía 48,36 y 45,46; la primera petición se pierde, llegue (`arrives`) o no, y detrás van las demás. */
  it.each([false, true])('una errata corregida enseguida, con el primer envío perdido (llegó: %s): queda lo último, sin precios de más', async (arrives) => {
    for (const [steps, expected] of [
      [[4.7, 47], [47, 45.46]],
      [[4.7, 470, 47], [47, 45.46]],
      [[46, null], [45.46]],
      [[4.7, 46, null], [45.46]],
    ] as const) {
      let account = [48.36, 45.46];
      let sent = 0;
      const lose = steps.length - 1;
      const save = createLevelSaver(async (_id, _field, c) => {
        const next = mergeLevels(c.known ?? c.from, c.to, account, c.undo);
        if (sent++ < lose) { if (arrives) account = next; throw new Error('red'); }
        account = next;
      }, () => undefined);
      const row = { id: 7, buyPrices: account, sellPrices: [] } as unknown as Item;
      const changes: LevelChange[] = [];
      const all = steps.map((v) => save(row, 'buy', (from) => { const c = { from, to: nextLevels(from, 0, v) }; changes.push(c); return c; }).catch(() => undefined));
      await Promise.all(all);
      expect(account, `${steps}`).toEqual(expected);
      // No se dice que ha fallado uno que ya tiene otro detrás, y deshacer vuelve al que había, no a la errata.
      expect(changes.map((c) => !!c.over)).toEqual(steps.map((_, i) => i < lose));
      const last = changes.at(-1)!;
      await save({ ...row, buyPrices: account }, 'buy', () => ({ from: last.to, to: last.from, undo: true }));
      expect(account, `deshacer ${steps}`).toEqual([48.36, 45.46]);
    }
  });

  it('un cambio que falla en otro nivel no se da por hecho', async () => {
    const t = setup();
    let first!: LevelChange;
    void t.save(item, 'buy', (from) => (first = put(0, 11)(from))).catch(() => undefined);
    void t.save(item, 'buy', put(1, 8));
    await flush();
    t.sent[0]!.fail();
    await flush();
    expect(first.over).toBeUndefined();
    expect(t.sent[1]!.change).toEqual({ from: [11, 9], to: [11, 8] });
    expect(mergeLevels([11, 9], [11, 8], [10, 9])).toEqual([10, 8]);
  });

  it('reintentar o deshacer se ve al momento, y sobre los precios de ahora', () => {
    const t = setup();
    const now = { ...item, buyPrices: [10, 8] };
    void t.save(now, 'buy', () => ({ from: [10, 9], to: [11, 9] }));
    expect(t.edits()[7]).toEqual({ buyPrices: [11, 8] });
    void t.save(now, 'buy', () => ({ from: [11, 9], to: [10, 9], undo: true }));
    expect(t.edits()[7]).toEqual({ buyPrices: [10, 8] });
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

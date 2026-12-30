import { describe, expect, it } from 'vitest';
import type { Candle, IntradayInterval } from '@/shared';
import { settingsSchema } from '@/shared';
import DATA from './velas-reales.json?raw';
import { alertLine, trendValueAt, type LineChart, type TrendLine } from './trendLine.ts';
import { chartGrid } from '../../lib/barGrid.ts';
import { aggregate, fromLogical, groupBars, toLogical, type Step } from '../watchlist/chartDrawing.ts';

/*
 * Con las velas de verdad de Yahoo (15 de noviembre a 23 de diciembre de 2026): bolsas que no están en la tabla, pausa de
 * mediodía, futuros y valores con huecos. Los mismos casos los calcula `TrendTimeTest.java` (`lineas-velas-reales.json`, que
 * se rehace con `vitest -u`).
 */
const CASES_FILE = '../../../../backend/src/test/resources/lineas-velas-reales.json';

const iso = (minutes: number) => `${new Date(minutes * 60_000).toISOString().slice(0, 16)}Z`;
const MINUTES: Record<string, number> = { '1h': 60, '5m': 5 };
const candle = (t: string): Candle => ({ t, o: 1, h: 1, l: 1, c: 1 });

/** Los tramos guardados (minuto en que empieza y cuántas velas seguidas), vela a vela. */
const unpack = (runs: number[], step: number) =>
  runs.flatMap((m, i) => (i % 2 ? [] : Array.from({ length: runs[i + 1]! }, (_, k) => candle(iso(m + k * step)))));

function chartOf(symbol: string, bars: Candle[], step: IntradayInterval): LineChart & { dates: string[]; grid: ReturnType<typeof chartGrid> } {
  const dates = bars.map((b) => b.t);
  const grid = chartGrid(symbol, MINUTES[step]!, bars);
  return { bars, dates, grid, at: (t) => toLogical(dates, t, step, 1, grid), step, n: 1 };
}

/** Los que no negocian en todas las velas: no se puede saber cuántas tendrán mañana. */
const UNEVEN = ['AIR.F 1h', 'SAP.F 1h', 'TUB.MC 5m'];
/** La fuente da de vez en cuando una vela de más o de menos (Tokio 5 min, el cierre del viernes en divisas…). */
const LOOSE: Record<string, number> = { '7203.T 5m': 1, 'ES=F 1h': 1, 'EURUSD=X 1h': 1, 'PETR4.SA 1h': 1, 'AAPL 1h': 1 };

const series = Object.entries(JSON.parse(DATA) as Record<string, number[]>).map(([key, runs]) => {
  const [symbol, step] = key.split(' ') as [string, IntradayInterval];
  return { key, symbol, step, all: unpack(runs, MINUTES[step]!) };
});

describe('con velas de verdad', () => {
  const saved: { name: string; symbol: string; line: TrendLine; values: [string, number][] }[] = [];

  it.each(series)('$key: el aviso vale lo pintado al crearlo y al llegar velas', ({ key, symbol, step, all }) => {
    const min = MINUTES[step]!;
    const closeOf = (t: string) => new Date(Date.parse(t) + (min - 1) * 60_000).toISOString();
    const n = chartOf(symbol, all, step).grid.slots.length;
    for (const back of [n * 6 + 1, n * 5 - 2, n * 4 + (n >> 1)]) {
      const z = all.length - 1 - back;
      const chart = chartOf(symbol, all.slice(0, z + 1), step);
      // Hacia el futuro, dos sesiones: sube uno por vela y vale 105 en la última.
      const points = [{ t: chart.dates[z - 5]!, p: 100 }, { t: fromLogical(chart.dates, z + 2 * n, step, 1, chart.grid), p: 105 + 2 * n }];
      const line = alertLine(points, symbol, chart, closeOf(chart.dates[z]!));
      expect(trendValueAt(symbol, line, closeOf(chart.dates[z]!)), chart.dates[z]).toBeCloseTo(105, 6);
      const values: [string, number][] = [[closeOf(chart.dates[z]!), 105]];
      for (let i = z + 1; i <= z + 3 * n && i < all.length; i++) {
        const value = trendValueAt(symbol, line, closeOf(all[i]!.t))!;
        if (i % Math.ceil(n / 4) === 0) values.push([closeOf(all[i]!.t), value]);
        // Con huecos, nunca más de lo que se desvíen de lo corriente las sesiones que pasen.
        if (!UNEVEN.includes(key)) expect(Math.abs(value - (105 + i - z)), `${chart.dates[z]} → ${all[i]!.t}`).toBeLessThanOrEqual((LOOSE[key] ?? 0) + 1e-6);
      }
      // El punto de la derecha, en la vela que le toca cuando llega.
      if (!UNEVEN.includes(key)) {
        const later = chartOf(symbol, all.slice(0, z + 2 * n + 3), step);
        expect(Math.abs(later.at(points[1]!.t) - (z + 2 * n))).toBeLessThanOrEqual(LOOSE[key] ?? 0);
      }
      saved.push({ name: `${key}, ${chart.dates[z]}`, symbol, line, values });
    }
  });

  it.each(series.filter((s) => UNEVEN.includes(s.key)))('$key: con huecos, el paso es el que lleva y no cambia dentro del día', ({ symbol, step, all }) => {
    const sizes: number[] = [];
    let day = '';
    let grid = '';
    for (let i = all.length - 150; i < all.length; i++) {
      const g = chartOf(symbol, all.slice(0, i + 1), step).grid;
      const d = all[i]!.t.slice(0, 10);
      if (d === day) expect(g.slots.join()).toBe(grid);
      day = d;
      grid = g.slots.join();
      sizes.push(g.slots.length);
    }
    const days = new Set(all.map((b) => b.t.slice(0, 10))).size;
    // La media de velas por sesión, y de un día a otro casi quieta.
    expect(Math.abs(sizes.at(-1)! / (all.length / days) - 1)).toBeLessThan(0.2);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(Math.ceil(sizes[0]! * 0.15));
  });

  it('los casos del servidor son estos', async () => {
    const text = `[\n${saved.map((c) => JSON.stringify({ ...c, values: c.values.map(([t, v]) => [t, Number(v.toFixed(6))]) })).join(',\n')}\n]\n`;
    await expect(text).toMatchFileSnapshot(CASES_FILE);
  });

  it('lo que se guarda en el aviso pasa la validación entera', () => {
    const line = saved.find((c) => c.symbol === 'ES=F')!.line;
    expect(line.grid).toEqual({ tz: 'America/New_York', slots: [0, 17, 1080, 6] });
    const alert = { id: 'a', symbol: 'ES=F', name: 'ES', op: 'above' as const, price: 0, kind: 'line' as const, line };
    expect(settingsSchema.shape.priceAlerts.parse([alert])[0]!.line).toEqual(line);
    // Si las velas son las del horario, el aviso va como siempre.
    expect(saved.filter((c) => c.symbol === 'CBA.AX').every((c) => c.line.grid === undefined && c.line.ext === undefined)).toBe(true);
  });
});

describe('sin velas bastantes, el horario de la bolsa', () => {
  const hours = [540, 600, 660, 720, 780, 840, 900, 960, 1020];
  it('recién salido a bolsa, un solo día o sin velas', () => {
    expect(chartGrid('SAN.MC', 60, []).slots).toEqual(hours);
    expect(chartGrid('SAN.MC', 60, ['2026-12-22T08:00Z', '2026-12-22T09:00Z', '2026-12-23T08:00Z'].map((t) => ({ t }))).slots).toEqual(hours);
  });
  const at = (day: string, hours: string[]) => hours.map((h) => ({ t: `${day}T${h}Z` }));
  it('recién salido a bolsa con horario ampliado, también las velas de fuera de la sesión que ya ha tenido', () => {
    const first = at('2026-12-22', ['12:00', '13:00', '14:30', '15:30']);
    expect(chartGrid('AAPL', 60, first).slots).toEqual([420, 480, 570, 630, 690, 750, 810, 870, 930]);
    // La vela suelta con la hora del último precio no cuenta.
    expect(chartGrid('AAPL', 60, [...first, { t: '2026-12-22T15:47Z' }]).slots).toEqual(chartGrid('AAPL', 60, first).slots);
  });
  it('recién salido a una bolsa sin horario conocido, las de su primera sesión y no las 24 horas', () => {
    const day = ['00:00', '01:00', '02:00', '03:00', '04:00', '05:00', '06:00'];
    expect(chartGrid('005930.KS', 60, [...at('2026-12-22', day), ...at('2026-12-23', ['00:00'])]).slots).toEqual([540, 600, 660, 720, 780, 840, 900]);
    expect(chartGrid('005930.KS', 60, at('2026-12-22', day)).slots).toHaveLength(24);
  });
  it('una media jornada no cambia las velas de las demás', () => {
    const all = series.find((s) => s.key === 'AAPL 1h')!.all;
    // El 27 de noviembre Nueva York cerró a las 13:00.
    expect(chartGrid('AAPL', 60, all.filter((b) => b.t < '2026-12-02')).slots).toHaveLength(7);
  });
});

describe('en semanas y en velas de varios días, el aviso avanza al empezar la vela, como el dibujo', () => {
  const days = (everyDay: boolean) => Array.from({ length: 260 }, (_, i) => new Date(Date.UTC(2026, 5, 1 + i)))
    .filter((d) => everyDay || (d.getUTCDay() !== 0 && d.getUTCDay() !== 6)).map((d) => candle(d.toISOString().slice(0, 10)));
  const cases: [string, Step, number][] = [['SAN.MC', 'W', 1], ['SAN.MC', 'W', 2], ['SAN.MC', 'D', 5], ['SAN.MC', 'D', 3], ['BTC-EUR', 'W', 1], ['BTC-EUR', 'D', 4]];
  it.each(cases)('%s %s×%s', (symbol, step, n) => {
    const all = days(symbol === 'BTC-EUR');
    const chart = (to: number): LineChart => {
      const bars = groupBars(aggregate(all.slice(0, to), step), n, false);
      const dates = bars.map((b) => b.t);
      const grid = chartGrid(symbol, 1440, bars);
      return { bars, at: (t) => toLogical(dates, t, step, n, grid), step, n };
    };
    for (const from of [100, 101, 103, 106]) {
      const known = chart(from);
      const z = known.bars.length - 1;
      const points = [{ t: known.bars[z - 5]!.t, p: 100 }, { t: known.bars[z]!.t, p: 105 }];
      const line = alertLine(points, symbol, known, all[from - 1]!.t);
      for (let i = from; i < from + 40; i++) {
        expect(trendValueAt(symbol, line, all[i - 1]!.t), `${from} → ${all[i - 1]!.t}`).toBeCloseTo(105 + chart(i).bars.length - 1 - z, 6);
      }
    }
  });
});

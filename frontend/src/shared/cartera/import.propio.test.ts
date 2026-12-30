import { describe, expect, it } from 'vitest';
import { registroSheet } from '../../lib/excel.ts';
import { detectImportColumns, discoverImportInstruments, importOptionsSchema, ownFileDoubts, previewImport, type Cell } from './import.ts';
import { instrumentInputSchema, operationInputSchema, type Operation } from './schemas.ts';

/* El Excel del Registro, retocado y vuelto a subir. */
const instruments = [['SAN', 'EUR'], ['KO', 'USD']].map(([ticker, currency]) => instrumentInputSchema.parse({ ticker, currency }));
const op = (id: number, date: string, type: string, x: object = {}) => ({
  ...operationInputSchema.parse({ date, ticker: 'SAN', type, shares: 10, price: 4, amountEur: 40, broker: 'ING', ...x }), id, version: 0,
}) as unknown as Operation;
const income = (id: number, date: string, amountEur: number) => op(id, date, 'dividend', { shares: null, price: null, amountEur });
const saved = [
  op(1, '2026-01-10', 'buy'),
  op(2, '2026-02-10', 'buy', { shares: 20, price: 5, amountEur: 100 }),
  op(3, '2026-03-10', 'sell', { shares: 5, price: 6, amountEur: 30 }),
  op(4, '2026-04-10', 'buy', { ticker: 'KO', shares: 10, price: 60, fxRate: 1.1, amountEur: 545.45 }),
  income(5, '2026-05-10', 8), income(6, '2026-08-10', 8),
];
const COL = { date: 0, ticker: 1, type: 2, shares: 3, price: 4, fees: 5, fx: 6, amount: 7, broker: 11, source: 21 };
const at = (iso: string) => new Date(`${iso}T00:00:00Z`);
/** Como la lee Excel: con las celdas de detrás vacías. */
const hand = (iso: string, ticker: string, type: string, shares: number, price: number, fx?: number, amount?: number): Cell[] => Object.assign(new Array<Cell>(26).fill(undefined), [at(iso), ticker, type, shares, price, undefined, fx, amount]);

/** `edit` toca las filas del archivo (sin los títulos). Devuelve lo que se pregunta y lo que entra sin preguntar. */
function upload(edit: (rows: Cell[][]) => Cell[][] | void, registered = saved, exported = saved) {
  const [header, ...rows] = (registroSheet(exported, instruments) as unknown as { data: ({ value?: Cell } | null)[][] }).data.map((r) => r.map((c) => c?.value));
  const data = [header!, ...(edit(rows) ?? rows)];
  const options = importOptionsSchema.parse({ columns: detectImportColumns(header!), amountCurrency: 'EUR' });
  const preview = previewImport(data, 0, options, discoverImportInstruments(data.slice(1), options, instruments));
  const asked = ownFileDoubts(preview, registered);
  expect(preview.filter((r) => r.errors.length && !r.doubt).map((r) => r.errors)).toEqual([]);
  return preview.flatMap((r) => { const d = [r.doubt, asked.get(r)].filter(Boolean).join(' '); return d ? [`${r.line}: ${d}`] : []; });
}
const set = (row: number, change: Partial<Record<keyof typeof COL, Cell>>) => (rows: Cell[][]) => { for (const [k, v] of Object.entries(change)) rows[row]![COL[k as keyof typeof COL]] = v; };
const fixes = (line: number, day: string) => [expect.stringMatching(new RegExp(`^${line}: Parece corregir la del ${day}, ya guardada`))];

describe('una fila corregida no se añade sin preguntar (324)', () => {
  it.each([
    ['sin tocar nada', () => undefined, []],
    ['otra fecha', set(0, { date: at('2026-01-11') }), fixes(2, '10/01/2026')],
    ['otra cantidad, con su importe', set(1, { shares: 21, amount: 105 }), fixes(3, '10/02/2026')],
    ['otro precio, con su importe', set(1, { price: 5.5, amount: 110 }), fixes(3, '10/02/2026')],
    ['solo el importe', set(1, { amount: 101 }), fixes(3, '10/02/2026')],
    ['otro bróker', set(1, { broker: 'MyInvestor' }), fixes(3, '10/02/2026')],
    ['la fecha de un cobro', set(4, { date: at('2026-06-01') }), fixes(6, '10/05/2026')],
    ['cantidad y precio a la vez: otra operación', set(1, { shares: 7, price: 9, amount: 63 }), []],
    ['otro tipo (372)', set(1, { type: 'Venta' }), fixes(3, '10/02/2026')],
    ['otro tipo y otra cantidad: otra operación', set(1, { type: 'Venta', shares: 7, amount: 35 }), []],
    ['solo la comisión (372)', set(1, { fees: 2 }), fixes(3, '10/02/2026')],
    ['la comisión, con su importe', set(1, { fees: 2, amount: 102 }), fixes(3, '10/02/2026')],
    ['fila borrada', (rows: Cell[][]) => rows.slice(1), []],
    ['reordenado', (rows: Cell[][]) => [...rows].reverse(), []],
    ['una compra igual otro día, con la guardada en el archivo', (rows: Cell[][]) => [...rows, hand('2026-01-11', 'SAN', 'Compra', 10, 4, undefined, 40)], []],
    ['una compra parecida el mismo día, con la guardada en el archivo', (rows: Cell[][]) => [...rows, hand('2026-01-10', 'SAN', 'Compra', 12, 4, undefined, 48)], []],
  ] as [string, (rows: Cell[][]) => Cell[][] | void, unknown[]][])('%s', (_, edit, expected) => {
    expect(upload(edit)).toEqual(expected);
  });

  it('de dos guardadas iguales, cambiar una se pregunta una vez', () => {
    const twins = [...saved, op(7, '2026-01-10', 'buy')];
    expect(upload(set(0, { shares: 11, amount: 44 }), twins, twins)).toEqual(fixes(2, '10/01/2026'));
  });

  it('un archivo solo con cobros nuevos del mismo importe no parece corregir nada', () => {
    const [header, row] = [saved, [income(9, '2026-11-10', 8)]];
    expect(upload(() => undefined, header, row)).toEqual([]);
  });

  it('un archivo de otro bróker no se mira así', () => {
    const operation = operationInputSchema.parse({ date: '2026-01-11', ticker: 'SAN', type: 'buy', shares: 10, price: 4, amountEur: 40 });
    expect(ownFileDoubts([{ line: 2, label: 'SAN', errors: [], operation, proposed: operation }], saved).size).toBe(0);
  });
});

describe('las cifras de lo escrito a mano en el Excel propio se comprueban (326)', () => {
  it.each([
    ['bien', [1.1, 545.45], null],
    ['importe en dólares', [1.1, 600], 'El importe parece estar en USD'],
    ['cambio al revés', [0.8, 750], 'no parece el de USD'],
    ['un cero de más', [1.1, 5454.5], 'La cantidad por el precio no da el importe'],
  ] as [string, [number, number], string | null][])('%s', (_, [fx, amount], says) => {
    const add = (origin?: string) => upload((rows) => { const row = hand('2026-06-10', 'KO', 'Compra', 10, 60, fx, amount); if (origin) row[COL.source] = origin; return [...rows, row]; });
    // También si se ha copiado una fila de la app para cambiarla.
    for (const asked of [add(), add('Manual')]) expect(asked).toEqual(says ? [expect.stringContaining(says)] : []);
  });

  it('en una cuenta vacía, lo que salió de la app entra sin preguntas, aunque no cuadre o lleve una nota «Pendiente»', () => {
    const odd = [...saved, op(8, '2026-06-10', 'buy', { ticker: 'KO', price: 60, fxRate: 1, amountEur: 6000, notes: 'Pendiente' })];
    expect(upload(() => undefined, [], odd)).toEqual([]);
    expect(upload(() => undefined, odd, odd)).toEqual([]);
  });
});

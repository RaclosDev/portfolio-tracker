import { describe, expect, it } from 'vitest';
import { computeLedger, withKinds } from './ledger.ts';
import { discoverImportInstruments, importOptionsSchema, previewImport, withTransferKinds, type Cell, type ImportOptions } from './import.ts';

const COLUMNS = { date: 0, ticker: 1, type: 2, shares: 3, price: 4, currency: 5, fees: 6, withholdingEs: 7, withholdingForeign: 8, amount: 9 };
const fx = (currency: string) => currency === 'USD' ? 1.08 : undefined;
type Row = { type?: string; date?: string; shares?: string; price?: string; currency?: string; fees?: string; es?: string; out?: string; amount: string };
const read = (r: Row, options: Partial<ImportOptions> = {}, dayFx: (currency: string) => number | undefined = fx, own = false) => {
  const row: Cell[] = [r.date ?? '02/05/2025', 'SAN', r.type ?? 'Dividendo', r.shares ?? '200', r.price ?? '0,11', r.currency ?? 'EUR', r.fees ?? null, r.es ?? null, r.out ?? null, r.amount, own ? 'Excel' : null];
  const all = importOptionsSchema.parse({ columns: own ? { ...COLUMNS, source: 10 } : COLUMNS, amountCurrency: 'EUR', dateFormat: 'dmy', numberFormat: 'comma', ...options });
  return previewImport([Array(11).fill('x'), row], 0, all, discoverImportInstruments([row], all, []), undefined, dayFx)[0]!;
};
const NET = 'puede ser neto', WRONG = 'no da el importe';
const USD = { currency: 'USD', shares: '20', price: '0,51' }, inOwn = { amountCurrency: 'instrument' } as const, net = { incomeIsNet: true };
/** Bruto y retención en España que se guardan, o el texto de la duda. */
const CASES: [name: string, row: Row, expected: [gross: number, es: number | null, fxRate?: number] | string, options?: Partial<ImportOptions>][] = [
  ['bruto', { amount: '22,00' }, [22, null]],
  ['bruto, con retención', { amount: '22,00', es: '4,18' }, [22, 4.18]],
  ['bruto, con retención y la casilla «netos» puesta', { amount: '22,00', es: '4,18' }, [22, 4.18], net],
  ['bruto con el precio redondeado (0,1125)', { amount: '22,50' }, [22.5, null]],
  ['neto, con retención', { amount: '17,82', es: '4,18' }, [22, 4.18]],
  ['neto, con retención y la casilla «netos» puesta', { amount: '17,82', es: '4,18' }, [22, 4.18], net],
  ['neto, con origen y destino', { amount: '15,15', es: '3,55', out: '3,30' }, [22, 3.55]],
  ['neto, con retención en negativo', { amount: '17,82', es: '-4,18' }, [22, 4.18]],
  ['neto de comisión', { amount: '21,50', fees: '0,50' }, [22, null]],
  ['neto de comisión y retención', { amount: '17,32', es: '4,18', fees: '0,50' }, [22, 4.18]],
  ['neto, sin retención asignada: el 19 %', { amount: '17,82' }, [22, 4.18]],
  ['neto del 19 % con el precio redondeado', { amount: '18,23' }, [22.51, 4.28]],
  ['importe en negativo, como lo escriben algunos', { amount: '-17,82' }, [22, 4.18]],
  ['el 19 % antes de 2016 no era la retención', { amount: '17,82', date: '02/05/2014' }, NET],
  ['neto sin nada que lo explique', { amount: '15,15' }, NET],
  ['el archivo dice que no hubo retención', { amount: '17,82', es: '0,00' }, WRONG],
  ['con una retención que no cuadra', { amount: '15,15', es: '4,18' }, WRONG],
  ['mayor que el bruto', { amount: '30,00' }, WRONG],
  ['el precio es la cotización', { amount: '17,82', price: '6,10' }, [17.82, null]],
  ['sin precio', { amount: '17,82', price: '' }, [17.82, null]],
  ['sin títulos', { amount: '17,82', shares: '' }, [17.82, null]],
  ['venta de derechos, bruta', { type: 'Venta de derechos', amount: '22,00' }, [22, null]],
  ['venta de derechos, neta', { type: 'Venta de derechos', amount: '17,82', es: '4,18' }, [22, 4.18]],
  ['venta de derechos, neta y sin retención asignada', { type: 'Venta de derechos', amount: '17,82' }, [22, 4.18]],
  ['venta de derechos que no cuadra', { type: 'Venta de derechos', amount: '12,00' }, NET],
  ['prima de emisión', { type: 'Prima de emisión', amount: '15,00' }, NET],
  ['prima de asistencia', { type: 'Prima de asistencia', amount: '17,82' }, [22, 4.18]],
  // 20 × 0,51 = 10,20 $; a 1,08, 9,44 €.
  ['dólares: bruto en euros', { ...USD, amount: '9,44' }, [9.44, null]],
  ['dólares: bruto en euros a otra hora', { ...USD, amount: '9,38' }, [9.38, null]],
  ['dólares: neto en euros, con las dos retenciones', { ...USD, amount: '6,51', out: '1,41', es: '1,52' }, [9.44, 1.52]],
  ['dólares: neto en euros, sin asignar', { ...USD, amount: '6,51' }, NET],
  ['dólares: importe en dólares, marcado en euros', { ...USD, amount: '10,20' }, [9.44, null, 1.08]],
  ['dólares: lo mismo, con retención', { ...USD, amount: '10,20', out: '1,41' }, 'El importe parece estar en USD, no en euros.'],
  ['dólares: bruto en dólares', { ...USD, amount: '10,20' }, [9.44, null, 1.08], inOwn],
  ['dólares: importe en euros, marcado en dólares', { ...USD, amount: '9,44' }, [9.44, null, 1.08], inOwn],
  ['dólares: neto en dólares, sin asignar', { ...USD, amount: '8,67' }, NET, inOwn],
];

describe('cobros: títulos × precio, importe y retención tienen que cuadrar (472)', () => {
  it.each(CASES)('%s', (_name, row, expected, options) => {
    const r = read(row, options);
    if (typeof expected === 'string') { expect(r.operation).toBeUndefined(); expect(r.doubt).toContain(expected); expect(r.proposed).toBeDefined(); return; }
    expect(r.errors).toEqual([]);
    expect([r.operation!.amountEur, r.operation!.withholdingEs]).toEqual(expected.slice(0, 2));
    if (expected[2]) expect(r.operation!.fxRate).toBe(expected[2]);
  });
  it('las del Excel propio no se tocan', () => expect(read({ amount: '17,82' }, {}, fx, true).operation).toMatchObject({ amountEur: 17.82, withholdingEs: null }));
  it('sin el cambio de ese día lo pide, y no es un error', () => {
    const r = read({ ...USD, amount: '10,20' }, {}, () => undefined);
    expect(r).toMatchObject({ errors: [], missingFx: { currency: 'USD', date: '2025-05-02' }, operation: { amountEur: 10.2 } });
  });
});

it('un traspaso dice que es un fondo, y el valor se envía con su tipo (474)', () => {
  const head = ['Fecha', 'ISIN', 'Fondo', 'Tipo', 'Participaciones', 'Importe EUR', 'Referencia del traspaso'];
  const body: Cell[][] = [['10/01/2024', 'IE00B03HCZ61', 'VANGUARD GLOBAL STOCK', 'Suscripción', 100, 1000, null], ['10/02/2025', 'IE00B03HCZ61', 'VANGUARD GLOBAL STOCK', 'Traspaso salida', 50, 600, 'T1'], ['12/02/2025', 'IE00BYX5NX33', 'FIDELITY MSCI WORLD', 'Traspaso entrada', 45, 600, 'T1']];
  const options = importOptionsSchema.parse({ columns: { date: 0, isin: 1, name: 2, type: 3, shares: 4, amount: 5, transferRef: 6 }, amountCurrency: 'EUR', dateFormat: 'dmy' });
  const found = discoverImportInstruments(body, options, []), operations = previewImport([head, ...body], 0, options, found).map((r) => r.operation!);
  expect(computeLedger(operations.map((o, i) => ({ ...o, id: i + 1 })), withKinds(found, {})).issues).toEqual([]);
  expect(withTransferKinds(found, operations).map((i) => i.kind)).toEqual(['FUND', 'FUND']);
  // Sin sus traspasos (desmarcados), no se sabe.
  expect(withTransferKinds(found, operations.slice(0, 1)).map((i) => i.kind)).toEqual([null, null]);
  expect(withTransferKinds(found.map((i) => ({ ...i, kind: 'EQUITY' as const })), operations).map((i) => i.kind)).toEqual(['EQUITY', 'EQUITY']);
});

import {
  computeLedger, computeMetrics, computeTaxYears, DEFAULT_SETTINGS, detectImportColumns, detectImportHeader, discoverImportInstruments,
  IMPORT_FIELDS, importOptionsSchema, instrumentInputSchema, itemInputSchema, previewImport, sortOperations, type Item, type Operation, type Quote, type WatchlistView,
} from '@/shared';
import readXlsxFile from 'read-excel-file/node';
import { describe, expect, it } from 'vitest';
import writeXlsxFile from 'write-excel-file/node';
import { carteraSheets, listOfSheet, readSpreadsheet, registroSheet, sheetName, watchlistSheet } from './excel.ts';
import { parseTable, type Cell } from './importTable.ts';

const op = (o: Partial<Operation> & Pick<Operation, 'id' | 'date' | 'type'>): Operation => ({
  ticker: 'SAN', shares: 10, price: 4, fees: 0, fxRate: 1, amountEur: 40, withholdingEs: null, withholdingForeign: null,
  splitRatio: null, broker: null, notes: null, needsReview: false, source: 'manual', sourceRef: null, lotRef: null,
  dayOrder: null, transferRef: null, ...o,
} as Operation);

type Rows = { data: ({ value?: unknown } | null)[][] };
const cell = (sheet: ReturnType<typeof registroSheet>, row: number, col: number) => (sheet as unknown as Rows).data[row]![col]?.value;

describe('registroSheet', () => {
  it('una fila por operación tras la cabecera, en el orden en que se procesan', () => {
    const sheet = registroSheet([
      op({ id: 3, date: '2024-05-02', type: 'sell', dayOrder: 2 }),
      op({ id: 1, date: '2024-05-02', type: 'buy', dayOrder: 1 }),
      op({ id: 2, date: '2023-01-10', type: 'dividend', ticker: 'BBVA' }),
    ]);
    expect(sheet.sheet).toBe('Registro');
    expect((sheet as unknown as Rows).data).toHaveLength(4);
    expect(cell(sheet, 0, 0)).toBe('Fecha');
    expect([1, 2, 3].map((r) => cell(sheet, r, 2))).toEqual(['Dividendo', 'Compra', 'Venta']);
    expect(cell(sheet, 1, 1)).toBe('BBVA');
  });

  it('el cambio solo sale si no es 1, y las comisiones a cero quedan vacías', () => {
    const sheet = registroSheet([op({ id: 1, date: '2024-01-02', type: 'buy', fxRate: 1.1, fees: 0 })]);
    expect(cell(sheet, 1, 6)).toBe(1.1);
    expect(cell(sheet, 1, 5)).toBeUndefined();
  });
});

describe('importes en euros', () => {
  it('salen con céntimos; acciones y precios conservan sus decimales', () => {
    const sheet = registroSheet([op({ id: 1, date: '2024-01-02', type: 'buy', shares: 1.125, price: 4.0155, amountEur: 4.52 })]);
    const format = (col: number) => (sheet as unknown as { data: ({ format?: string } | null)[][] }).data[1]![col]?.format;
    expect(format(7)).toBe('#,##0.00" €"');
    expect(format(3)).toBe('#,##0.000');
    const whole = registroSheet([op({ id: 1, date: '2024-01-02', type: 'buy', shares: 100 })]);
    expect((whole as unknown as { data: ({ format?: string } | null)[][] }).data[1]![3]?.format).toBe('#,##0');
    expect(format(4)).toBe('#,##0.0000');
    // Lo que se ve es lo que Excel guarda en un CSV: entero, sin la coma suelta de «2,» y sin restos de sumar decimales.
    const long = registroSheet([op({ id: 1, date: '2024-01-02', type: 'buy', shares: 1e-8, price: 0.1 + 0.2, fees: 1.255, fxRate: 1.085432 }), op({ id: 2, date: '2024-01-03', type: 'split', splitRatio: 2, shares: null })]) as unknown as { data: ({ format?: string } | null)[][]; columns: { width: number }[] };
    expect([3, 4, 5, 6].map((c) => long.data[1]![c]?.format)).toEqual(['#,##0.00000000', '#,##0.00', '#,##0.000', '0.000000']);
    expect(long.data[2]![10]?.format).toBe('#,##0');
    expect(long.columns[3]!.width).toBeGreaterThanOrEqual(12);
  });
});

describe('watchlistSheet', () => {
  const item = (o: Partial<Item>): Item => ({
    ...itemInputSchema.parse({ listId: 1, symbol: 'SAN.MC' }), id: 1, createdAt: '', updatedAt: '', ...o,
  } as Item);
  const roundTrip = (items: Item[], edit?: (at: (row: number, title: RegExp, value: Cell) => void) => void) => {
    const quote = { price: 11, currency: 'EUR' } as Quote;
    const view = {
      settings: DEFAULT_SETTINGS,
      rows: items.map((i) => ({
        item: i, quote, targets: null,
        metrics: computeMetrics({ item: i, quote, targets: null, fxRate: 1, settings: DEFAULT_SETTINGS, today: '2026-12-21' }),
      })),
    } as unknown as WatchlistView;
    const { data } = watchlistSheet(view, 'Lista') as unknown as { data: ({ value?: Cell } | null)[][] };
    const cells = data.map((r) => r.map((c) => c?.value));
    edit?.((row, title, value) => { cells[row]![cells[0]!.findIndex((h) => title.test(String(h)))] = value; });
    return parseTable(cells)!.rows;
  };

  it('lo exportado se vuelve a importar igual, con los precios y las órdenes de compra y de venta', () => {
    const [row] = roundTrip([item({
      name: 'Santander', buyPrices: [10, 9.5], orderActive: true, orderPrice: 9.5, orderUntil: '2027-01-15',
      sellPrices: [12, 13.25, 14], sellOrderActive: true, sellOrderPrice: 13.25, sellOrderUntil: '2027-02-20', notes: 'Banco',
    })]);
    expect(row).toMatchObject({
      symbol: 'SAN.MC', name: 'Santander', buyPrices: [10, 9.5], orderActive: true, orderPrice: 9.5, orderUntil: '2027-01-15',
      sellPrices: [12, 13.25, 14], sellOrderActive: true, sellOrderPrice: 13.25, sellOrderUntil: '2027-02-20', notes: 'Banco',
    });
  });

  it('el importe a invertir solo vuelve fijado si lo estaba, aunque el de Ajustes haya cambiado', () => {
    const [free, fixed] = roundTrip([item({ buyPrices: [10] }), item({ symbol: 'IBE.MC', investAmount: 700 })]);
    expect(free!.investAmount).toBeUndefined();
    expect(fixed!.investAmount).toBe(700);
    // Los exportados antes no traen la columna: vale la de siempre.
    expect(parseTable([['Ticker', 'Importe a invertir'], ['IBE.MC', 700]])!.rows[0]!.investAmount).toBe(700);
  });

  it('lo que se cambia en el Excel de la app cuenta, y «Acciones», que se calcula, no', () => {
    const [row, same] = roundTrip([item({ buyPrices: [10] }), item({ symbol: 'IBE.MC', buyPrices: [10] })], (at) => {
      at(1, /^Importe a invertir/, 5000); at(1, /^Acciones$/, 99); at(1, /^Precio orden$/, 9.8); at(1, /^Precio orden venta$/, 14);
    });
    expect(row).toMatchObject({ investAmount: 5000, orderActive: true, orderPrice: 9.8, sellOrderActive: true, sellOrderPrice: 14 });
    expect(row).not.toHaveProperty('sharesOverride');
    expect(same).toMatchObject({ orderActive: false, sellOrderActive: false });
    expect(same).not.toHaveProperty('investAmount');
  });

  it('una orden caducada vuelve con su fecha, y una celda borrada no borra nada', () => {
    const [row] = roundTrip([item({ buyPrices: [10], orderActive: true, orderPrice: 10, orderUntil: '2024-01-15' })]);
    expect(row).toMatchObject({ orderActive: true, orderPrice: 10, orderUntil: '2024-01-15' });
    expect(row).not.toHaveProperty('notes');
    expect(row).not.toHaveProperty('brokerTarget');
  });

  it('sin venta no aparecen precios ni órdenes que no había, y solo con venta tampoco se inventa una compra', () => {
    const [none, onlySell] = roundTrip([item({ buyPrices: [10] }), item({ symbol: 'IBE.MC', sellPrices: [20] })]);
    expect(none).toMatchObject({ buyPrices: [10], orderActive: false, sellOrderActive: false });
    expect(none!.sellPrices).toBeUndefined();
    expect(onlySell).toMatchObject({ sellPrices: [20], orderActive: false, sellOrderActive: false });
    expect(onlySell!.buyPrices).toBeUndefined();
  });
});

describe('la lista de cada hoja', () => {
  const lists = ['Mi lista', 'España / Europa', 'Empresas de dividendo creciente a largo plazo'].map((name, i) => ({ id: i + 1, name }));
  it('se reconoce aunque el nombre no quepa en el de la hoja', () => {
    const sheets = lists.map((l) => sheetName(l.name, new Set()));
    expect(sheets.map((s) => listOfSheet(lists, s)?.id)).toEqual([1, 2, 3]);
    expect(listOfSheet(lists, 'mi lista')?.id).toBe(1);
    // Excel no admite un apóstrofo en los extremos.
    const quoted = [{ name: "Valores '26'" }, { name: "''" }, { name: `${'a'.repeat(30)}'b` }];
    expect(quoted.map((l) => sheetName(l.name, new Set()))).toEqual(["Valores '26", 'Hoja', 'a'.repeat(30)]);
    for (const l of quoted) expect(listOfSheet(quoted, sheetName(l.name, new Set()))).toBe(l);
    expect(listOfSheet(lists, 'Hoja1')).toBeNull();
  });
  it('dos que quedan iguales no se confunden, ni la segunda con otra que se llame así', () => {
    const twins = [...lists, { id: 4, name: 'Empresas de dividendo creciente en dólares' }, { id: 5, name: 'España : Europa' }, { id: 6, name: 'España Europa 2' }, { id: 7, name: 'Lista 2' }];
    for (const s of ['Empresas de dividendo creciente', 'Empresas de dividendo creci 2', 'España   Europa', 'España   Europa 2']) expect(listOfSheet(twins, s), s).toBeNull();
    expect(listOfSheet(twins, 'Lista 2')?.id).toBe(7);
  });
});

describe('casos de copias', () => {
  /** Lo que el Excel no lleva: el número interno, y lo que solo va en la copia completa (JSON). Un campo nuevo falla aquí. */
  const ONLY_JSON = ['listId', 'ticker', 'isin', 'mutedUntil'];
  it('cada campo de un valor vuelve igual del .xlsx, salvo los que solo lleva la copia completa', async () => {
    const full = {
      listId: 1, symbol: 'KO', ticker: 'COCA', isin: 'US1912161007', name: '=1+1', buyPrices: [60.123456789, 0.30000000000000004, 1e-9], brokerTarget: 70.55,
      brokerName: '@ING', investAmount: 1234.56, sharesOverride: 7, orderActive: true, orderPrice: 60.1, orderUntil: '2028-02-29',
      sellPrices: [80.1, 81, 82], sellOrderActive: true, sellOrderPrice: 80.05, sellOrderUntil: '2026-10-25', notes: '+34 «ñ» 😀;\n"x"', mutedUntil: 'always',
    };
    expect(Object.keys(itemInputSchema.parse({ listId: 1, symbol: 'KO' })).sort()).toEqual(Object.keys(full).sort());
    const quote = { price: 65, currency: 'USD' } as Quote;
    const view = { settings: DEFAULT_SETTINGS, rows: [{ item: full, quote, targets: null,
      metrics: computeMetrics({ item: full as unknown as Item, quote, targets: null, fxRate: 1, settings: DEFAULT_SETTINGS, today: '2026-12-24' }) }] } as unknown as WatchlistView;
    const file = await writeXlsxFile([watchlistSheet(view, 'Lista')] as never).toBuffer();
    const [row] = parseTable((await readXlsxFile(file))[0]!.data as Cell[][])!.rows;
    expect(row).toEqual(Object.fromEntries(Object.entries(full).filter(([k]) => !ONLY_JSON.includes(k))));
  });

  it('un texto que parece una fórmula sale como texto, no como fórmula', () => {
    const danger = ['=HYPERLINK("http://x")', '+1', '-1', '@SUM(A1)', '\t=1'];
    const { data } = registroSheet(danger.map((notes, i) => op({ id: i + 1, date: '2024-01-02', type: 'buy', notes, broker: notes }))) as unknown as { data: { value?: unknown; type?: unknown }[][] };
    for (const [i, text] of danger.entries()) for (const col of [11, 12]) expect(data[i + 1]![col]).toMatchObject({ value: text, type: String });
  });

  it('el mismo Registro en CSV vuelve igual, en UTF-8 y en Windows-1252', async () => {
    const saved = [op({ id: 1, date: '2024-02-29', type: 'buy', shares: 0.123456789012345, price: 1234.5678, fees: 1.25, amountEur: 153.66, broker: 'Peña; «S.A.»', notes: 'Con "comillas"\ny otra línea' })];
    const instruments = [instrumentInputSchema.parse({ ticker: 'SAN', symbol: 'SAN.MC', currency: 'EUR', isin: 'ES0113900J37', name: 'Compañía' })];
    const { data } = registroSheet(saved, instruments) as unknown as { data: { value?: unknown }[][] };
    const field = (v: unknown) => v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'number' ? String(v).replace('.', ',') : `"${String(v).replaceAll('"', '""')}"`;
    const csv = data.map((r) => r.map((c) => field(c?.value)).join(';')).join('\r\n');
    for (const bytes of [new TextEncoder().encode(csv), Uint8Array.from(csv, (c) => (c === '€' ? 0x80 : c.charCodeAt(0)))]) {
      const rows = (await readSpreadsheet(new File([bytes], 'registro.csv')))[0]!.data;
      const header = detectImportHeader(rows);
      const options = importOptionsSchema.parse({ columns: detectImportColumns(rows[header]!), amountCurrency: 'EUR' });
      const back = previewImport(rows, header, options, discoverImportInstruments(rows.slice(header + 1), options, []));
      const { id: _id, ...expected } = saved[0]!;
      expect(back.map((r) => [r.errors, r.operation])).toEqual([[[], expected]]);
    }
  });
});

describe('P2-9: el Registro exportado vuelve entero', () => {
  const instruments = [
    { ticker: 'SAN', symbol: 'SAN.MC', currency: 'EUR', isin: 'ES0113900J37', name: 'Santander', sector: 'Finanzas', notes: 'Largo plazo; sin vender' },
    { ticker: 'KO', currency: 'USD', isin: 'US1912161007', name: 'Coca-Cola', kind: 'EQUITY' },
    { ticker: 'FONA', currency: 'EUR', name: 'Fondo A', kind: 'FUND' }, { ticker: 'FONB', currency: 'EUR', name: 'Fondo B', kind: 'FUND' },
  ].map((i) => instrumentInputSchema.parse(i));
  const operations = [
    op({ id: 1, date: '2024-01-10', type: 'buy', shares: 100.123456, price: 4.015, fees: 1.25, amountEur: 403.25, sourceRef: 12, source: 'excel', broker: 'ING', notes: 'Con «comillas», y; signos\nen dos líneas' }),
    op({ id: 2, date: '2024-02-10', type: 'scrip', price: null, amountEur: 0, shares: 3, lotRef: 12, source: 'excel' }),
    op({ id: 3, date: '2024-03-10', type: 'split', shares: null, price: null, amountEur: 0, splitRatio: 1 / 3 }),
    // El mismo día, la venta antes que la compra: solo el orden del día lo dice.
    op({ id: 4, date: '2024-04-10', type: 'sell', shares: 10, amountEur: 150, dayOrder: 1, needsReview: true }),
    op({ id: 5, date: '2024-04-10', type: 'buy', shares: 10, amountEur: 140, dayOrder: 2 }),
    op({ id: 6, date: '2024-05-10', type: 'dividend', shares: null, price: null, amountEur: 100, fees: 1, withholdingEs: 19, withholdingForeign: 0 }),
    op({ id: 7, date: '2024-06-10', type: 'issue_premium', shares: null, price: null, amountEur: 5 }),
    op({ id: 8, date: '2024-06-11', type: 'attendance_premium', shares: null, price: null, amountEur: 2, withholdingEs: 0 }),
    op({ id: 9, date: '2024-06-12', type: 'rights_sale', shares: null, price: null, amountEur: 7, withholdingEs: 1.33 }),
    op({ id: 10, date: '2024-01-11', ticker: 'KO', type: 'buy', shares: 5, price: 60, fees: 2, fxRate: 1.0853, amountEur: 278.26 }),
    // Los cobros se guardan en euros con cambio 1 también en un valor en dólares: antes, al volver se exigía el cambio.
    // Lo que sale de la app no se pregunta: una nota «Pendiente», un cambio raro o cifras que no cuadran se guardaron así.
    op({ id: 16, date: '2024-01-12', ticker: 'KO', type: 'buy', shares: 5, price: 60, fxRate: 1, amountEur: 900, notes: 'Pendiente' }),
    op({ id: 11, date: '2024-07-01', ticker: 'KO', type: 'dividend', shares: null, price: null, amountEur: 10, fees: 0.5, withholdingEs: 1.61, withholdingForeign: 1.5 }),
    op({ id: 12, date: '2024-07-02', ticker: 'KO', type: 'split', shares: null, price: null, amountEur: 0, splitRatio: 2 }),
    op({ id: 13, date: '2024-01-12', ticker: 'FONA', type: 'buy', shares: 10, price: 10, amountEur: 100 }),
    op({ id: 14, date: '2024-08-01', ticker: 'FONA', type: 'transfer_out', shares: 10, price: null, amountEur: 120, transferRef: 'T-1' }),
    op({ id: 15, date: '2024-08-02', ticker: 'FONB', type: 'transfer_in', shares: 6, price: 20, amountEur: 120, transferRef: 'T-1' }),
  ];

  /** Exporta a un .xlsx de verdad y lo lee como lo hace «Importar», con las columnas y la divisa del importe detectadas. */
  const roundTrip = async (existing: typeof instruments) => {
    const file = await writeXlsxFile([registroSheet(operations, instruments)] as never).toBuffer();
    const rows = (await readXlsxFile(file))[0]!.data as Cell[][];
    const header = detectImportHeader(rows);
    const options = importOptionsSchema.parse({ columns: detectImportColumns(rows[header]!), amountCurrency: 'EUR' });
    expect(Object.keys(options.columns).sort()).toEqual(Object.keys(IMPORT_FIELDS).sort());
    const found = discoverImportInstruments(rows.slice(header + 1), options, existing);
    return { found, rows: previewImport(rows, header, options, found) };
  };

  it.each([['una cuenta vacía', []], ['la misma cuenta', instruments]])('en %s: cada campo de cada operación es el mismo', async (_, existing) => {
    const { found, rows } = await roundTrip(existing as typeof instruments);
    expect(rows.map((r) => r.errors).flat()).toEqual([]);
    expect(rows.map((r) => r.operation)).toEqual(sortOperations(operations).map(({ id: _id, ...o }) => o));
    const data = (i: (typeof instruments)[number]) => [i.ticker, i.symbol, i.currency, i.isin, i.name, i.kind, i.sector, i.notes];
    expect(found.map(data).sort()).toEqual(instruments.map(data).sort());
    // Con el tipo del valor, los traspasos entre fondos se aceptan también en una cuenta vacía.
    expect(computeLedger(rows.map((r, i) => ({ id: i + 1, ...r.operation! })), found).issues).toEqual([]);
  });

  it('un Excel de antes, sin sector ni notas del valor, vale igual y no borra los que hay', () => {
    const { data } = registroSheet(operations, instruments) as unknown as { data: ({ value?: Cell } | null)[][] };
    const old = data.map((r) => r.slice(0, 24).map((c) => c?.value));
    const options = importOptionsSchema.parse({ columns: detectImportColumns(old[0]!), amountCurrency: 'EUR' });
    const san = (existing: typeof instruments) => discoverImportInstruments(old.slice(1), options, existing).find((i) => i.ticker === 'SAN')!;
    expect(previewImport(old, 0, options, discoverImportInstruments(old.slice(1), options, [])).flatMap((r) => r.errors)).toEqual([]);
    expect([san([]).sector, san([]).notes]).toEqual([null, null]);
    expect([san(instruments).sector, san(instruments).notes]).toEqual(['Finanzas', 'Largo plazo; sin vender']);
  });

  it('los datos de un valor nuevo salen de la fila que los lleve, aunque la primera sea una escrita a mano', () => {
    const { data } = registroSheet(operations, instruments) as unknown as { data: ({ value?: Cell } | null)[][] };
    const rows = data.map((r) => r.map((c) => c?.value));
    rows.splice(1, 0, [new Date('2023-01-01T00:00:00Z'), 'SAN', 'Compra', 1, 4]);
    const options = importOptionsSchema.parse({ columns: detectImportColumns(rows[0]!), amountCurrency: 'EUR' });
    expect(discoverImportInstruments(rows.slice(1), options, [])[0]).toMatchObject({ symbol: 'SAN.MC', name: 'Santander', sector: 'Finanzas', notes: 'Largo plazo; sin vender' });
  });

  it('y la Renta sale igual', async () => {
    const back = (await roundTrip([])).rows.map((r, i) => ({ id: i + 1, ...r.operation! }));
    const taxes = (list: Operation[]) => computeTaxYears(computeLedger(list, instruments), 2024)
      .map((y) => [y.year, y.gpBalance, y.rcmBalance, y.withholdingEs, y.withholdingForeign, y.taxEstimate, y.balanceEstimate]);
    expect(taxes(back)).toEqual(taxes(operations));
    expect(taxes(back)[0]![3]).toBeCloseTo(21.94, 9);
  });
});

describe('hoja «Cartera»', () => {
  it('el total es la suma de sus filas, sin lo ya cerrado', () => {
    const row = (valueEur: number, historicEur: number) => ({ name: 'X', ticker: 'X', sector: null, price: 1, currency: 'EUR', valueEur, unrealizedEur: 5, unrealizedPct: 0.1, historicEur, weight: 0.5,
      ledger: { shares: 1, costEur: 10, realizedEur: 2, dividendsEur: 3, otherIncomeEur: 1, cycleStart: null } });
    const view = { open: [row(100, 11)], transit: [row(50, 12)], closed: [], summary: { valueEur: 150, costEur: 20, unrealizedEur: 10, realizedEur: 900, incomeEur: 800, totalEur: 1700 } };
    const [first] = carteraSheets(view as never, [], [], new Set());
    const total = (first as unknown as Rows).data.at(-1)!.map((c) => c?.value);
    expect(total.slice(6, 13)).toEqual([150, 20, 10, undefined, 4, 8, 23].map((v, i) => (i === 3 ? total[9] : v)));
  });
  it('las acciones, con ocho decimales y sin «####»', () => {
    const row = (shares: number) => ({ name: 'X', ticker: 'X', price: 1, currency: 'EUR', ledger: { shares, costEur: 10, realizedEur: 0, dividendsEur: 0, otherIncomeEur: 0, cycleStart: null } });
    const sheetOf = (...shares: number[]) => carteraSheets({ open: shares.map(row), transit: [], closed: [] } as never, [], [], new Set())[0] as unknown as { data: ({ format?: string } | null)[][]; columns: { width: number }[] };
    expect(sheetOf(100, 1.5).columns[3]!.width).toBe(10);
    const crypto = sheetOf(0.051234560000000005);
    expect([crypto.data[1]![3]!.format, crypto.columns[3]!.width]).toEqual(['#,##0.########', 12]);
  });
});

describe('readSpreadsheet', () => {
  it('un .xlsx que no lo es se dice en español', async () => {
    await expect(readSpreadsheet(new File(['hola'], 'foto.xlsx'))).rejects.toThrow('no es un Excel .xlsx válido');
  });

  it('una celda de error no es una vacía, si se pide', async () => {
    const { strFromU8, strToU8, unzipSync, zipSync } = await import('fflate');
    const made = (await writeXlsxFile([{ sheet: 'Ñ', data: [[{ value: 'Compañía', type: String }, { value: 7, type: Number }, { value: 8, type: Number }]] }] as never).toBuffer()) as unknown as Uint8Array;
    const parts = unzipSync(new Uint8Array(made)), path = 'xl/worksheets/sheet1.xml';
    const xml = strFromU8(parts[path]!);
    expect(xml).toMatch(/<v>7<\/v>/);
    parts[path] = strToU8(xml.replace(/<c r="B1"[^>]*><v>7<\/v>/, '<c r="B1" t="e"><v>#N/A</v>'));
    const file = new File([zipSync(parts) as Uint8Array<ArrayBuffer>], 'error.xlsx');
    expect((await readSpreadsheet(file, { errors: true }))[0]).toEqual({ name: 'Ñ', data: [['Compañía', '#N/A', 8]] });
    expect((await readSpreadsheet(file))[0]!.data).toEqual([['Compañía', null, 8]]);
    await expect(readSpreadsheet(new File(['hola'], 'foto.xlsx'), { errors: true })).rejects.toThrow('no es un Excel .xlsx válido');
  });

  it('uno con contraseña (o un .xls antiguo) dice qué hacer', async () => {
    const file = new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0])], 'clave.xlsx');
    await expect(readSpreadsheet(file)).rejects.toThrow('Tiene contraseña o es un .xls antiguo');
  });
});

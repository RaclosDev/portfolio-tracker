import { describe, expect, it } from 'vitest';
import {
  applyInstrumentChange, detectImportColumns, detectImportHeader, discoverImportInstruments, importDate, dateOrder, importMappingProblems,
  importNumber, importOptionsSchema, importRatio, operationFingerprint, previewImport, sameOperations, seenOperations, signedTypes, typeColumns, withTypeColumn, type Cell, type ImportOptions,
} from './import.ts';
import { computeLedger } from './ledger.ts';
import { instrumentInputSchema, operationInputSchema, type Instrument } from './schemas.ts';

const header = ['Fecha', 'Ticker', 'Tipo', 'Cantidad', 'Precio', 'Importe', 'Comisiones', 'Divisa', 'Cambio'];
const options = (patch: Partial<ImportOptions> = {}) => importOptionsSchema.parse({ columns: detectImportColumns(header), amountCurrency: 'instrument', ...patch });
const preview = (data: Cell[][], opts = options()) => previewImport([header, ...data], 0, opts, discoverImportInstruments(data, opts, []));
const buy: Cell[] = ['2026-01-15', 'AAA', 'Compra', 10, 12, -122, 2, 'EUR', 1];

describe('reconocimiento de columnas y valores', () => {
  it('localiza una tabla tras un preámbulo y no elige entre dos fechas o importes', () => {
    expect(detectImportHeader([['Exportación'], [], header, buy])).toBe(2);
    expect(detectImportColumns(['Trade date', 'Date', 'ISIN', 'Quantity', 'Amount', 'Total', 'Currency'])).toEqual({ isin: 2, shares: 3, currency: 6 });
    expect(importMappingProblems(options({ columns: { date: 0, ticker: 0, amount: 2 }, amountCurrency: undefined }))).toHaveLength(3);
  });

  it('vincula por ISIN sin perder el símbolo ni la ficha existente', () => {
    const existing = instrumentInputSchema.parse({ ticker: 'FUND', isin: 'IE0000000001', name: 'Fondo', currency: 'EUR', symbol: 'FUND.MC' });
    const opts = options({ columns: { isin: 0, type: 1 } });
    expect(discoverImportInstruments([['IE0000000001', 'Compra']], opts, [existing])[0]).toMatchObject({ ...existing, key: 'IE0000000001' });
  });

  it('un ticker que ya es de otro valor se puede cambiar, y manda lo del archivo', () => {
    const santander = instrumentInputSchema.parse({ ticker: 'SAN', isin: 'ES0113900J37', name: 'Santander', currency: 'EUR', symbol: 'SAN.MC', kind: 'EQUITY' });
    const opts = options({ columns: { ticker: 0, isin: 1, name: 2, type: 3 }, currencyChosen: true });
    const found = discoverImportInstruments([['SAN', 'FR0000120578', 'Sanofi', 'Compra']], opts, [santander])[0]!;
    expect(found.problem).toMatch(/ya es de otro valor/);
    expect(applyInstrumentChange(found, { currency: 'EUR' }).problem).toBe(found.problem);
    const renamed = applyInstrumentChange(found, { ticker: 'SANOFI' });
    expect(renamed).toMatchObject({ ticker: 'SANOFI', isin: 'FR0000120578', name: 'Sanofi', symbol: null, kind: null });
    expect(renamed.problem).toBeUndefined();
  });

  it('si el archivo usa el mismo ticker para dos empresas, cambiar el identificador no las junta', () => {
    const santander = instrumentInputSchema.parse({ ticker: 'SAN', isin: 'ES0113900J37', name: 'Santander', currency: 'EUR', symbol: 'SAN.MC' });
    const opts = options({ columns: { ticker: 0, isin: 1, type: 2 } });
    const sanofi: Cell[] = ['SAN', 'FR0000120578', 'Compra'], spain: Cell[] = ['SAN', 'ES0113900J37', 'Compra'];
    for (const rows of [[sanofi, spain], [spain, sanofi]]) {
      const found = discoverImportInstruments(rows, opts, [santander])[0]!;
      expect(applyInstrumentChange(found, { ticker: 'SANOFI' }).problem).toContain('varios ISIN');
    }
  });

  it('al cambiar el identificador se queda el nombre que trae la cotización elegida', () => {
    const santander = instrumentInputSchema.parse({ ticker: 'SAN', isin: 'ES0113900J37', name: 'Santander', currency: 'EUR' });
    const found = discoverImportInstruments([['SAN', 'FR0000120578', 'Compra']], options({ columns: { ticker: 0, isin: 1, type: 2 } }), [santander])[0]!;
    expect(applyInstrumentChange(found, { ticker: 'SANOFI', symbol: 'SAN.PA', name: 'Sanofi' })).toMatchObject({ name: 'Sanofi', symbol: 'SAN.PA' });
  });

  it('un número con el mismo signo varias veces son miles', () => {
    expect([importNumber('1.234.567', 'auto'), importNumber('1,234,567', 'auto'), importNumber('-1.234.567', 'auto')]).toEqual([1234567, 1234567, -1234567]);
    expect(() => importNumber('1.234', 'auto')).toThrow(/ambiguo/);
  });

  it('con solo el nombre del valor, el ticker es ese nombre (no queda vacío)', () => {
    const opts = options({ columns: { name: 0, type: 1 } });
    expect(discoverImportInstruments([['Fondo Uno', 'Compra']], opts, [])[0]).toMatchObject({ ticker: 'FONDO UNO', name: 'Fondo Uno' });
  });

  it('la divisa del valor va siempre en mayúsculas', () => {
    expect(instrumentInputSchema.parse({ ticker: 'X', currency: 'usd' }).currency).toBe('USD');
    expect(instrumentInputSchema.safeParse({ ticker: 'X', currency: 'U$D' }).success).toBe(false);
  });

  it('no mezcla dos ISIN ni dos divisas con el mismo identificador', () => {
    const opts = options({ columns: { ticker: 0, isin: 1, currency: 2, type: 3 } });
    expect(discoverImportInstruments([['A', 'IE0000000001', 'EUR', 'buy'], ['A', 'IE0000000002', 'EUR', 'buy']], opts, [])[0]?.problem).toContain('varios ISIN');
    expect(discoverImportInstruments([['A', '', 'EUR', 'buy'], ['A', '', 'USD', 'buy']], opts, [])[0]?.problem).toContain('varias divisas');
  });

  it('vincula los códigos completos de fondos a Yahoo sin inventar símbolos para ISIN o tickers ambiguos', () => {
    const opts = options({ columns: { ticker: 0, type: 1 } });
    const tickers = ['0P0001OJNQ.F', '0P0001F2GG.F', '0P0001F2GG', 'IE00B3VXGD32', 'AAA', '0P0001F2GG.F.MC'];
    expect(discoverImportInstruments(tickers.map((ticker) => [ticker, 'Compra']), opts, [])
      .map((i) => i.symbol)).toEqual(['0P0001OJNQ.F', '0P0001F2GG.F', '0P0001F2GG', null, null, null]);
  });

  it('conserva la vinculación existente de un fondo, incluso si se dejó vacía', () => {
    const opts = options({ columns: { ticker: 0, type: 1 } });
    for (const symbol of [null, 'OTRA.CLASE']) {
      const existing = instrumentInputSchema.parse({ ticker: '0P0001F2GG.F', symbol });
      expect(discoverImportInstruments([['0P0001F2GG.F', 'Compra']], opts, [existing])[0]?.symbol).toBe(symbol);
    }
  });
});

describe('fechas y números de exportaciones', () => {
  it('deduce el orden de las fechas de la columna y, sin pistas, día/mes', () => {
    expect(dateOrder(['Fecha', '03/04/2026', '25/12/2026'])).toBe('dmy');
    expect(dateOrder(['03/04/2026', '12/25/2026'])).toBe('mdy');
    expect(dateOrder(['01/02/2026'])).toBe('dmy');
    expect(dateOrder(['25/12/2026', '12/25/2026'])).toBe('auto');
    expect(dateOrder(['2026-02-01'])).toBe('auto');
  });

  it('pide aclarar fechas ambiguas y rechaza fechas imposibles', () => {
    expect(() => importDate('03/04/2026', 'auto')).toThrow('ambigua');
    expect(importDate('03/04/2026', 'dmy')).toBe('2026-04-03');
    expect(importDate('03/04/2026', 'mdy')).toBe('2026-03-04');
    expect(importDate('12/31/2026', 'auto')).toBe('2026-12-31');
    expect(() => importDate('2026-02-31', 'auto')).toThrow('no existe');
    expect(() => importDate('31/02/2026', 'dmy')).toThrow('no existe');
  });

  it('conserva el día en fechas Excel y fechas con hora del extracto', () => {
    expect(importDate(46387, 'auto')).toBe('2026-12-31');
    expect(importDate(new Date('2026-01-10T00:00:00Z'), 'auto')).toBe('2026-01-10');
    // Sin zona horaria, el día escrito manda.
    expect(importDate('2026-01-10 23:30', 'auto')).toBe('2026-01-10');
    expect(importDate('2026-01-10T23:30:00', 'auto')).toBe('2026-01-10');
  });

  it('pasa a la hora de Madrid las fechas con zona horaria', () => {
    // 23:30 UTC del 31/12 ya es el 1/1 en Madrid (UTC+1); en verano, 22:30 UTC del 30/6 es el 1/7 (UTC+2).
    expect(importDate('2026-12-31T23:30:00Z', 'auto')).toBe('2027-01-01');
    expect(importDate('2026-06-30T22:30:00Z', 'auto')).toBe('2026-07-01');
    expect(importDate('2026-06-30T21:30:00Z', 'auto')).toBe('2026-06-30');
    expect(importDate('2026-01-10T23:00:00-05:00', 'auto')).toBe('2026-01-11');
    expect(importDate('2026-01-10T00:30:00+09:00', 'auto')).toBe('2026-01-09');
    expect(importDate('2026-01-10 23:30:00+0000', 'auto')).toBe('2026-01-11');
  });

  it('distingue decimales, agrupaciones y cantidades ambiguas sin redondearlas', () => {
    expect(importNumber('1.234,56 €', 'auto')).toBe(1234.56);
    expect(importNumber('($1,234.56)', 'auto')).toBe(-1234.56);
    expect(importNumber(1.234, 'auto')).toBe(1.234);
    expect(() => importNumber('1.234', 'auto')).toThrow('ambiguo');
    expect(importNumber('1.234', 'comma')).toBe(1234);
    expect(importNumber('1.234', 'dot')).toBe(1.234);
    expect(() => importNumber('12,34,56', 'comma')).toThrow('no es un número');
    expect(() => importNumber('abc', 'auto')).toThrow('no es un número');
  });
});

describe('vista previa de operaciones', () => {
  it('convierte compras con cargos negativos sin duplicar sus comisiones', () => {
    const result = preview([buy])[0]!;
    expect(result.errors).toEqual([]);
    expect(result.operation).toMatchObject({ date: '2026-01-15', ticker: 'AAA', type: 'buy', shares: 10, amountEur: 122, fees: 2, source: 'excel', sourceRef: null });
  });

  it('calcula importes de compras y ventas cuando solo vienen cantidad y precio', () => {
    const row = [...buy]; row[5] = null;
    expect(preview([row])[0]?.operation?.amountEur).toBe(122);
    row[2] = 'Venta'; row[3] = -10;
    expect(preview([row])[0]?.operation).toMatchObject({ shares: 10, amountEur: 118 });
  });

  it('convierte importes y comisiones con el cambio histórico, y bloquea si falta', () => {
    const row = [...buy]; row[7] = 'USD'; row[8] = 1.25;
    expect(preview([row])[0]?.operation?.amountEur).toBeCloseTo(97.6);
    // 122 $ no son 122 €: si se dice que el importe va en euros, las cuentas lo desmienten.
    expect(preview([row], options({ amountCurrency: 'EUR' }))[0]).toMatchObject({ doubt: expect.stringContaining('El importe parece estar en USD, no en euros.') });
    row[5] = -97.6;
    expect(preview([row], options({ amountCurrency: 'EUR' }))[0]?.operation?.amountEur).toBe(97.6);
    row[5] = -96;
    expect(preview([row], options({ amountCurrency: 'EUR', amountIncludesFees: false }))[0]?.operation?.amountEur).toBeCloseTo(97.6);
    row[8] = null;
    expect(preview([row])[0]?.operation).toBeUndefined();
    expect(preview([row])[0]?.errors.join(' ')).toContain('cambio a euros');
  });

  it('reconstruye el bruto de un dividendo neto con retenciones en euros', () => {
    const opts = options({ columns: { ...options().columns, withholdingEs: 9, withholdingForeign: 10 }, incomeIsNet: true });
    const row = ['2026-03-15', 'FUND', 'Dividend', null, null, 80, 1, 'EUR', 1, 15, 4];
    expect(preview([row], opts)[0]?.operation).toMatchObject({ type: 'dividend', amountEur: 100, withholdingEs: 15, withholdingForeign: 4 });
  });

  it('redondea a céntimos el importe convertido a euros y reconoce como duplicado el que se guardó sin redondear', () => {
    // 100 $ a 1,0853 $ por euro son 92,140422… €: se guardan 92,14 €.
    const row: Cell[] = ['2026-01-15', 'AAA', 'Compra', 10, 10, 100, 0, 'USD', 1.0853];
    const operation = preview([row])[0]!.operation!;
    expect(operation.amountEur).toBe(92.14);
    // Sin columna de importe, el calculado con cantidad, precio y comisiones también.
    const computed = [...row]; computed[5] = null; computed[6] = 1;
    expect(preview([computed])[0]!.operation!.amountEur).toBe(93.06);
    // La misma fila importada antes del redondeo sigue contando como la misma operación.
    expect(operationFingerprint({ ...operation, amountEur: 100 / 1.0853 })).toBe(operationFingerprint(operation));
    expect(operationFingerprint({ ...operation, amountEur: 92.15 })).not.toBe(operationFingerprint(operation));
  });

  it('no convierte en cobro la anulación de un dividendo', () => {
    const dividend = (date: string, amount: number): Cell[] => [date, 'AAA', 'Dividendo', null, null, amount, 0, 'EUR', 1];
    // Tres dividendos y la anulación del segundo: el signo contrario al del resto no es otro cobro de 40 €, y el anulado tampoco se cobró (216).
    const rows = preview([dividend('2026-03-15', 100), dividend('2026-06-15', 40), dividend('2026-06-16', -40), dividend('2026-06-17', 45)]);
    expect(rows.map((r) => r.operation?.amountEur)).toEqual([100, undefined, undefined, 45]);
    expect(rows[1]).toMatchObject({ doubt: expect.stringContaining('Hay otra fila igual con el signo contrario'), proposed: { amountEur: 40 } });
    expect(rows[2]!.errors.join(' ')).toContain('anulación');
  });

  it('acepta los extractos que apuntan todos los cobros en negativo', () => {
    // Como el Excel propio: los cobros van con el signo de la caja vista desde la inversión.
    const dividend = (date: string, amount: number): Cell[] => [date, 'AAA', 'Dividendo', null, null, amount, 0, 'EUR', 1];
    const rows = preview([dividend('2026-03-15', -100), dividend('2026-06-15', -40)]);
    expect(rows.map((r) => r.errors)).toEqual([[], []]);
    expect(rows.map((r) => r.operation?.amountEur)).toEqual([100, 40]);
    // En ese archivo, la anulación es la que viene en positivo.
    const withReversal = preview([dividend('2026-03-15', -100), dividend('2026-06-15', -40), dividend('2026-06-16', 40)]);
    expect(withReversal.map((r) => r.operation?.amountEur)).toEqual([100, undefined, undefined]);
  });

  it('lee el ratio de un contrasplit como proporción nuevas:antiguas, sin perder acciones por los decimales', () => {
    const head = ['Fecha', 'Ticker', 'Tipo', 'Cantidad', 'Importe', 'Ratio'];
    const opts = importOptionsSchema.parse({ columns: detectImportColumns(head), amountCurrency: 'EUR' });
    const data: Cell[][] = [
      ['2024-01-10', 'AAA', 'Compra', 300, 3000, null],
      ['2025-01-10', 'AAA', 'Split', null, null, '1:3'],
      ['2025-02-10', 'AAA', 'Venta', 100, 3300, null],
    ];
    const rows = previewImport([head, ...data], 0, opts, discoverImportInstruments(data, opts, []));
    expect(rows.map((r) => r.errors)).toEqual([[], [], []]);
    expect(rows[1]!.operation!.splitRatio).toBe(1 / 3);
    // Con 0,3333 quedaban 99,99 acciones y la venta de 100 daba un aviso.
    const ledger = computeLedger(rows.map((r, i) => ({ id: i + 1, ...r.operation! })));
    expect(ledger.issues).toEqual([]);
    expect(ledger.byTicker.get('AAA')!.shares).toBe(0);
    expect(importRatio('3/2', 'auto')).toBe(1.5);
    expect(importRatio('0,5', 'auto')).toBe(0.5);
    expect(importRatio(4, 'auto')).toBe(4);
    expect(() => importRatio('1:0', 'auto')).toThrow('no válido');
  });

  it('pide resolver tipos desconocidos una vez o permite excluir esas filas', () => {
    const row = [...buy]; row[2] = 'SUSCR. FONDO';
    expect(preview([row])[0]?.operation).toBeUndefined();
    expect(preview([row], options({ typeMap: { 'suscr fondo': 'buy' } }))[0]?.operation?.type).toBe('buy');
    expect(preview([row], options({ typeMap: { 'suscr fondo': 'skip' } }))[0]).toMatchObject({ skipped: true, errors: [] });
  });

  it('permite tipo fijo y mantiene líneas originales sin saltarse errores o totales', () => {
    const opts = options({ columns: { date: 0, ticker: 1, shares: 3, amount: 5 }, defaultType: 'buy' });
    const rows = preview([buy, [], ['Total', '', '', '', '', 122]], opts);
    expect(rows.map((r) => r.line)).toEqual([2, 4]);
    expect(rows[0]?.operation?.type).toBe('buy');
    expect(rows[1]?.errors.length).toBeGreaterThan(0);
    expect(rows[1]?.operation).toBeUndefined();
  });

  it('no convierte en cero una cantidad ilegible', () => {
    const row = [...buy]; row[6] = 'desconocido';
    expect(preview([row])[0]?.operation).toBeUndefined();
    expect(preview([row])[0]?.errors.join(' ')).toContain('Comisiones');
  });

  it('detecta coincidencias independientemente de notas y origen, pero distingue importes y bróker', () => {
    const op = operationInputSchema.parse({ date: '2026-01-01', ticker: 'A', type: 'buy', shares: 1, amountEur: 10 });
    expect(operationFingerprint(op)).toBe(operationFingerprint({ ...op, source: 'excel', sourceRef: 12, notes: 'Importado', withholdingEs: 0 }));
    expect(operationFingerprint(op)).not.toBe(operationFingerprint({ ...op, amountEur: 11 }));
    expect(operationFingerprint(op)).not.toBe(operationFingerprint({ ...op, broker: 'Otro' }));
  });
});

describe('P2-10: divisas en centésimas', () => {
  it('un extracto en peniques («GBp») se guarda en libras, sin multiplicar la compra por cien', () => {
    const row: Cell[] = ['2026-01-15', 'VOD', 'Compra', 100, 520, null, 0, 'GBp', 0.8];
    expect(preview([row])[0]!.operation).toMatchObject({ price: 5.2, fxRate: 0.8, amountEur: 650 });
    // Con el cambio también en peniques por euro, igual.
    expect(preview([[...row.slice(0, 8), 80]])[0]!.operation).toMatchObject({ price: 5.2, fxRate: 0.8, amountEur: 650 });
    expect(discoverImportInstruments([row], options(), [])[0]!.currency).toBe('GBP');
    expect(preview([['2026-01-15', 'VOD', 'Compra', 100, 5.2, null, 0, 'GBP', 0.8]])[0]!.operation).toMatchObject({ price: 5.2, amountEur: 650 });
  });
});

describe('P2-9: cambio de divisa solo donde hace falta', () => {
  it('un scrip, un split o un cobro en euros sin comisiones no lo piden; una compra o un cobro con comisiones, sí', () => {
    const at = (type: string, fees: number | null): Cell[] => ['2026-01-15', 'AAA', type, 10, null, type === 'Scrip' ? null : 100, fees, 'USD', null];
    const opts = options({ amountCurrency: 'EUR' });
    expect(preview([at('Scrip', null), at('Dividendo', null)], opts).map((r) => r.errors)).toEqual([[], []]);
    for (const row of [at('Compra', null), at('Dividendo', 1)]) expect(preview([row], opts)[0]!.errors.join(' ')).toContain('cambio a euros');
  });

  it('dos tickers de la cartera con el mismo ISIN siguen siendo cada uno el suyo', () => {
    const isin = 'IE00B4L5Y983';
    const existing = ['AMS', 'XET'].map((ticker) => instrumentInputSchema.parse({ ticker, isin }));
    const opts = options({ columns: { ticker: 0, isin: 1, type: 2 } });
    expect(discoverImportInstruments([['XET', isin, 'Compra'], ['AMS', isin, 'Compra']], opts, existing).map((i) => i.ticker)).toEqual(['XET', 'AMS']);
  });
});

describe('sin columna de tipo, el signo dice si es compra o venta', () => {
  const read = (head: Cell[], data: Cell[][], patch: Partial<ImportOptions> = {}) => {
    const opts = options({ columns: detectImportColumns(head), defaultType: 'buy', ...patch });
    return previewImport([head, ...data], 0, opts, discoverImportInstruments(data, opts, [])).map((r) => r.operation?.type ?? r.errors);
  };
  const shares = ['Fecha', 'Ticker', 'Cantidad', 'Precio'], amount = [...shares, 'Importe'];

  it('con cantidades de los dos signos, la negativa es venta, elija lo que elija el usuario', () => {
    const data = [['2026-01-15', 'AAA', 10, 12], ['2026-02-15', 'AAA', -4, 15]];
    for (const defaultType of ['buy', 'sell', undefined] as const) expect(read(shares, data, { defaultType })).toEqual(['buy', 'sell']);
    // El importe con el signo de la caja no lo cambia.
    expect(read(amount, [['2026-01-15', 'AAA', 10, 12, -120], ['2026-02-15', 'AAA', -4, 15, 60]])).toEqual(['buy', 'sell']);
  });

  it('con la cantidad sin signo, el importe que sale es compra y el que entra es venta', () => {
    expect(read(amount, [['2026-01-15', 'AAA', 10, 12, -120], ['2026-02-15', 'AAA', 4, 15, 60], ['2026-02-16', 'AAA', 4, 15, null]]))
      .toEqual(['buy', 'sell', ['Falta el signo que dice si es compra o venta.']]);
  });

  it('con todas las filas del mismo signo manda el tipo elegido, y un cobro no se convierte en venta', () => {
    expect(read(shares, [['2026-01-15', 'AAA', -10, 12], ['2026-02-15', 'AAA', -4, 15]])).toEqual(['buy', 'buy']);
    expect(read(amount, [['2026-01-15', 'AAA', -10, 12, -120], ['2026-02-15', 'AAA', -4, 15, -60]])).toEqual(['buy', 'buy']);
    // Menos títulos y dinero que entra es una venta, se elija lo que se elija (184).
    expect(read(amount, [['2026-01-15', 'AAA', -10, 12, -120], ['2026-02-15', 'AAA', -4, 15, 60]])[1]).toEqual(['La cantidad y el importe tienen el signo de una venta. Márcala si es una compra.']);
    expect(signedTypes([['2026-01-15', 'AAA', 10], ['2026-01-16', 'AAA', -10]], options({ columns: { amount: 2 }, defaultType: 'dividend' }))).toBeNull();
  });

  it('si el signo ya lo dice, no pide el tipo', () => {
    const opts = options({ columns: { date: 0, ticker: 1, shares: 2, price: 3 } });
    expect(importMappingProblems(opts)).toHaveLength(1);
    expect(importMappingProblems(opts, true)).toHaveLength(0);
  });
});

describe('«Tipo de valor» es el del valor, no el de la operación (126)', () => {
  it('no se toma por el tipo de operación y solo se leen los tipos conocidos', () => {
    const head = ['Fecha', 'Tipo de valor', 'Operación', 'Ticker'];
    expect(detectImportColumns(head)).toEqual({ date: 0, kind: 1, type: 2, ticker: 3 });
    expect(detectImportColumns(['Tipo de valor', 'Ticker'])).toEqual({ kind: 0, ticker: 1 });
    const kinds = (cells: Cell[], columns = detectImportColumns(head)) =>
      discoverImportInstruments(cells.map((c, i) => ['2026-01-15', c, 'Compra', `T${i}`]), options({ columns }), []).map((i) => i.kind);
    expect(kinds(['Acción', 'ETF', 'Fondo de inversión', 'Acciones', null])).toEqual(['EQUITY', 'ETF', 'FUND', null, null]);
    expect(kinds(['ETF'], { date: 0, type: 2, ticker: 3 })).toEqual([null]);
  });
});

describe('un cobro o una comisión no entran como compra ni venta por el signo (125)', () => {
  const head = ['Fecha', 'Ticker', 'Cantidad', 'Precio', 'Importe'];
  const trades: Cell[][] = [['2026-01-15', 'AAA', 10, 12, -120], ['2026-02-15', 'AAA', 4, 15, 60]];
  const read = (extra: string, cells: Cell[], patch: Partial<ImportOptions> = {}) => {
    const heads = [...head, extra], data = [...trades, ['2026-03-15', 'AAA', 10, 0.5, 5]].map((r, i) => [...r, cells[i]]);
    const opts = options({ columns: withTypeColumn(data, detectImportColumns(heads)), ...patch });
    return { opts, data, types: previewImport([heads, ...data], 0, opts, discoverImportInstruments(data, opts, [])).map((r) => r.operation?.type ?? r.errors[0]) };
  };

  it('usa la columna que trae los tipos, se titule como se titule', () => {
    for (const title of ['Tipo operación', 'Movimiento', 'Tipo de movimiento', 'Clase', 'Notas'])
      expect(read(title, ['Compra', 'Venta', 'Dividendo']).types, title).toEqual(['buy', 'sell', 'dividend']);
    // «Tipo» dice la clase de valor: manda la que trae operaciones.
    expect(withTypeColumn([['Acción', 'Compra'], ['ETF', 'Venta']], { type: 0 })).toEqual({ type: 1 });
    // Lo que no se conoce se pregunta, no se adivina por el signo.
    expect(read('Clase', ['Compra', 'Venta', 'Comisión']).types).toEqual(['buy', 'sell', 'Indica qué significa el tipo «Comisión».']);
  });

  it('con dos columnas posibles la pide y no aplica el signo', () => {
    const data = [['Compra', 'Compra', 10], ['Venta', 'Dividendo', -4]], opts = options({ columns: { date: 3, ticker: 4, shares: 2 }, defaultType: 'buy' });
    expect(withTypeColumn(data, opts.columns)).toEqual(opts.columns);
    expect(typeColumns(data, opts.columns)).toEqual([0, 1]);
    expect(signedTypes(data, opts)).toBeNull();
    expect(importMappingProblems(opts, false, ['A', 'B'])).toEqual(['Indica la columna de tipo de operación: puede ser «A» o «B».']);
  });

  it('sin columna de tipo, la fila que no es compra ni venta sale con error', () => {
    for (const cell of ['Dividendo SAN', 'COMISIÓN DE CUSTODIA', 'Traspaso interno', 'Split 2:1', 'Retención', 'Cash Dividend EUR 0.1', 'Venta de derechos SAN'])
      for (const defaultType of ['buy', undefined] as const)
        expect(read('Detalle', ['Compra SAN', null, cell], { defaultType }).types, cell)
          .toEqual(['buy', 'sell', `«${cell}» no parece una compra ni una venta. Márcala si lo es, o elige «Detalle» como tipo de operación.`]);
    expect(read('Nombre', ['Santander', 'Santander', 'Dividendo Santander']).types[2]).toContain('no parece');
  });

  it('DEGIRO e IBKR, sin columna de tipo, siguen por el signo', () => {
    const degiro = ['Fecha', 'Hora', 'Producto', 'ISIN', 'Bolsa de', 'Centro de ejecución', 'Número', 'Precio', '', 'Valor local', 'Costes de transacción', 'Total', 'ID Orden'];
    const data: Cell[][] = [['14-03-2025', '10:30', 'SPDR S&P DIVIDEND ARISTOCRATS', 'IE00B6YX5D40', 'XET', 'XETA', 10, 60, 'EUR', -600, -2, -602, 'a1b2-c3'],
      ['15-03-2025', '11:00', 'SPDR S&P DIVIDEND ARISTOCRATS', 'IE00B6YX5D40', 'XET', 'XETA', -10, 61, 'EUR', 610, -2, 608, 'd4e5-f6']];
    const ibkr = ['DataDiscriminator', 'Asset Category', 'Currency', 'Symbol', 'Description', 'Date', 'Quantity', 'T. Price', 'Proceeds', 'Comm/Fee', 'Code'];
    const rows: Cell[][] = [['Order', 'Stocks', 'EUR', 'VHYL', 'VANG FTSE HIGH DIVIDEND YIELD', '2025-03-14', 10, 60, -600, -2, 'O'],
      ['Order', 'Stocks', 'EUR', 'VHYL', 'VANG FTSE HIGH DIVIDEND YIELD', '2025-03-15', -10, 61, 610, -2, 'C']];
    for (const [h, d, shares, price] of [[degiro, data, 6, 7], [ibkr, rows, 6, 7]] as const) {
      const columns = withTypeColumn(d, { ...detectImportColumns(h), shares, price });
      expect(columns.type).toBeUndefined();
      const opts = options({ columns, dateFormat: 'dmy' });
      expect(previewImport([h as Cell[], ...d], 0, opts, discoverImportInstruments(d, opts, [])).map((r) => r.operation?.type ?? r.errors)).toEqual(['buy', 'sell']);
    }
  });

  it('un número de movimiento no es el tipo', () => {
    expect(read('Movimiento', [1001, '1002', 1003]).types).toEqual(['buy', 'sell', expect.stringContaining('parece un cobro')]);
  });
});

describe('fechas y cifras tal como las escriben los brókeres', () => {
  it('lee el año con dos cifras, la hora sin cero, las barras y la fecha seguida', () => {
    for (const value of ['14/03/25', '14/3/2025 9:05', '14/03/2025, 09:05:30', '2025/03/14', '20250314', 20250314, '2025-03-14, 10:30:00', '2025-3-14'])
      expect(importDate(value, 'dmy'), String(value)).toBe('2025-03-14');
    expect(importDate('01/02/98', 'dmy')).toBe('1998-02-01');
    expect(importDate('2025/12/31, 23:30Z', 'auto')).toBe('2026-01-01');
    expect(dateOrder(['03/14/25'])).toBe('mdy');
    for (const bad of ['14/03/202', '2025/03-14', '20251340', '31/02/25']) expect(() => importDate(bad, 'dmy'), bad).toThrow();
    expect(() => importDate('03/04/25', 'auto')).toThrow(/ambigua/);
  });

  it('lee cifras con la divisa o el signo +, y no pierde los peniques', () => {
    expect(['5,00 EUR', '+10', 'USD 12.50', '-1.234,56 EUR', 'EUR -3,5', '(5,00) EUR'].map((v) => importNumber(v, 'auto'))).toEqual([5, 10, 12.5, -1234.56, -3.5, -5]);
    for (const bad of ['520 GBp', '520 GBX', '+-5', 'EUR', '10 títulos']) expect(() => importNumber(bad, 'auto'), bad).toThrow();
  });
});

describe('duplicadas con el bróker asignado después', () => {
  const op = operationInputSchema.parse({ date: '2025-03-14', ticker: 'SAN', type: 'buy', shares: 10, price: 5, amountEur: 50 });
  it('sin bróker en una de las dos coincide con cualquiera; con dos distintos, no', () => {
    expect(seenOperations([{ ...op, broker: 'ING' }]).has(op)).toBe(true);
    expect(seenOperations([op]).has({ ...op, broker: 'ING' })).toBe(true);
    expect(seenOperations([{ ...op, broker: 'ING' }]).has({ ...op, broker: ' ing ' })).toBe(true);
    expect(seenOperations([{ ...op, broker: 'ING' }]).has({ ...op, broker: 'DEGIRO' })).toBe(false);
    expect(seenOperations([{ ...op, broker: 'ING' }]).has({ ...op, amountEur: 51 })).toBe(false);
  });
});

describe('columna de cotización del Registro exportado', () => {
  it('la «Cotización» de un bróker no se toma por símbolo, y sin la columna todo sigue igual', () => {
    expect(detectImportColumns(['Fecha', 'Ticker', 'Cotización'])).toEqual({ date: 0, ticker: 1 });
    const opts = options({ columns: detectImportColumns(['Ticker', 'Tipo', 'Cotización (Yahoo)']) });
    expect(discoverImportInstruments([['SAN', 'Compra', 'SAN.MC'], ['KO', 'Compra', null]], opts, []).map((i) => i.symbol)).toEqual(['SAN.MC', null]);
    // Lo ya guardado manda, aunque se dejara sin cotización.
    expect(discoverImportInstruments([['SAN', 'Compra', 'SAN.MC']], opts, [instrumentInputSchema.parse({ ticker: 'SAN' })])[0]!.symbol).toBeNull();
  });
});

describe('cobros parecidos a los ya registrados', () => {
  const income = (date: string, amountEur: number, extra: Record<string, unknown> = {}) => operationInputSchema.parse({ date, ticker: 'KO', type: 'dividend', amountEur, fxRate: 1, fees: 0, broker: 'ING', ...extra });
  const mine = income('2026-12-20', 30);
  const found = (registered: ReturnType<typeof income>[], incoming: ReturnType<typeof income>[], existing: Instrument[] = []) => {
    const rows = incoming.map((o, i) => ({ line: i + 2, label: o.ticker, errors: [], operation: o, proposed: o })), same = sameOperations(rows, { registered, existing, incoming: [] });
    return rows.map(same.has);
  };

  it('a 10 días y un 5 % o menos; más allá, no', () => {
    expect(found([mine], [income('2026-12-30', 30)])).toEqual([true]);
    expect(found([mine], [income('2026-12-10', 30)])).toEqual([true]);
    expect(found([mine], [income('2026-12-31', 30)])).toEqual([false]);
    expect(found([mine], [income('2026-12-22', 31.5)])).toEqual([true]);
    expect(found([mine], [income('2026-12-22', 28.5)])).toEqual([true]);
    expect(found([mine], [income('2026-12-22', 31.51)])).toEqual([false]);
  });

  it('mismo valor y bróker, o sin bróker en una parte; con el mismo ISIN en dos bolsas también', () => {
    expect(found([mine], [income('2026-12-22', 30, { ticker: 'PEP' })])).toEqual([false]);
    expect(found([mine], [income('2026-12-22', 30, { broker: 'DEGIRO' })])).toEqual([false]);
    expect(found([mine], [income('2026-12-22', 30, { broker: null })])).toEqual([true]);
    expect(found([income('2026-12-20', 30, { broker: null })], [income('2026-12-22', 30)])).toEqual([true]);
    const two = ['KO', 'KO.DE'].map((ticker) => instrumentInputSchema.parse({ ticker, isin: 'US1912161007' }));
    expect(found([mine], [income('2026-12-22', 30, { ticker: 'KO.DE' })], two)).toEqual([true]);
  });

  it('una compra de otro día no es la misma; un cobro exacto, sí', () => {
    const buy = { type: 'buy', shares: 10, price: 3 };
    expect(found([income('2026-12-20', 30, buy)], [income('2026-12-21', 30, buy)])).toEqual([false]);
    expect(found([mine], [income('2026-12-20', 30)])).toEqual([true]);
  });

  it('cada registrado vale para uno, y si ya tiene su copia exacta en el archivo, para ninguno más', () => {
    expect(found([mine], [income('2026-12-21', 30), income('2026-12-27', 30)])).toEqual([true, false]);
    expect(found([mine], [income('2026-12-20', 30), income('2026-12-27', 30)])).toEqual([true, false]);
  });
});

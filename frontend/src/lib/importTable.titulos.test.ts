import { describe, expect, it } from 'vitest';
import { type Cell, detectColumns, type Field, parseTable } from './importTable.ts';

/* Qué columna es cada título, solo o junto a otro que se le parece (467 y 468). */
const TITLES: Record<Field | 'ninguno', string[]> = {
  symbol: ['Ticker', 'TICKER', 'Símbolo', 'Symbol', 'Código', 'Código valor', 'Código del valor'],
  isin: ['ISIN', 'Isin', 'Código ISIN', 'Cód. ISIN', 'Cod ISIN', 'ISIN code', 'ISIN valor', 'ISIN del valor', 'Código ISIN del valor'],
  name: ['Nombre', 'Empresa', 'Compañía', 'Name', 'Acción', 'Valor'],
  buy1: ['Compra 1', 'Compra 1 (€)', 'P. Compra 1', 'Precio de compra 1', 'P Com 1'],
  buy2: ['Compra 2', 'Precio compra 2'],
  buy3: ['Compra 3'],
  brokerTarget: ['Precio objetivo', 'Objetivo', 'Objetivo (€)', 'P.O.', 'P.O. R4', 'Objetivo bróker', 'Objetivo ING', 'Objetivo venta', 'Precio objetivo EUR', 'Objetivo 2026'],
  brokerName: ['Bróker', 'Broker'],
  investAmount: ['A invertir (€)', 'Invertir €', 'Importe a invertir', 'Importe a invertir (por defecto 1500,5)'],
  investFixed: ['Importe fijado'],
  sharesOverride: ['Acciones fijadas', 'Acc compr'],
  orderActive: ['Orden', 'Orden activa'],
  orderPrice: ['Precio orden', 'Precio de orden', 'Precio límite'],
  orderUntil: ['Hasta', 'Orden hasta', 'Vencimiento'],
  sell1: ['Venta 1', 'Precio de venta 1'],
  sell2: ['Venta 2'],
  sell3: ['Venta 3'],
  sellOrderActive: ['Orden venta'],
  sellOrderPrice: ['Precio orden venta'],
  sellOrderUntil: ['Venta hasta'],
  notes: ['Notas', 'Nota', 'Observaciones', 'Comentarios'],
  ninguno: ['Objetivo %', 'Objetivo (%)', '% objetivo', 'Objetivo peso', 'Peso objetivo', 'Objetivo compra', 'Objetivo cartera', 'Precio objetivo %', 'Peso', '% cartera', 'Cartera',
    'Precio medio', 'Precio de compra', 'Precio compra', 'Precio actual', 'Precio', 'Cotización', 'Compra 1 (%)', '% Compra 1', 'Venta 1 %', 'Invertir %', 'Acciones', 'Títulos', 'Importe',
    'Sector', 'Divisa', 'Bolsa', 'Fecha', 'Rentabilidad', 'Price', 'Average price', 'Weight', '% of portfolio', 'Target weight', 'Market value', 'Shares', 'Currency', 'Exchange'],
};
/** El que manda cuando el archivo trae los dos, en cualquier orden. */
const PAIRS: [Field, string, string][] = [
  ['symbol', 'Ticker', 'Código'], ['symbol', 'Símbolo', 'Código'], ['symbol', 'Ticker', 'Código valor'], ['isin', 'ISIN', 'Código ISIN'],
  ['name', 'Empresa', 'Valor'], ['name', 'Nombre', 'Acción'], ['name', 'Acción', 'Valor'],
  ['brokerTarget', 'Precio objetivo', 'Objetivo venta'], ['brokerTarget', 'Precio objetivo', 'P.O. R4'], ['brokerTarget', 'P.O. R4', 'Objetivo 2026'],
  ['brokerTarget', 'Precio objetivo', 'Objetivo %'], ['brokerTarget', 'Precio objetivo', 'Objetivo peso'],
  ['buy1', 'Compra 1', 'Compra 1 (%)'], ['sell1', 'Venta 1', '% Venta 1'],
  ['orderPrice', 'Precio orden', 'Precio límite'], ['orderUntil', 'Hasta', 'Vencimiento'], ['notes', 'Notas', 'Comentarios'],
];
const read = (header: string[], row: Cell[]) => parseTable([header, row])!.rows[0];

describe('títulos de las columnas', () => {
  it.each(Object.entries(TITLES).flatMap(([field, titles]) => titles.map((t) => [t, field])))('«%s» → %s', (title, field) => {
    expect(detectColumns(['Sector', title])).toEqual(field === 'ninguno' ? {} : { [field]: 1 });
  });

  it.each(PAIRS)('%s: «%s» manda sobre «%s», esté donde esté', (field, wins, loses) => {
    expect(detectColumns([wins, 'Sector', loses])[field]).toBe(0);
    expect(detectColumns([loses, 'Sector', wins])[field]).toBe(2);
  });

  it('todos los campos a la vez, en cualquier orden, van cada uno a su columna', () => {
    const { ninguno, ...fields } = TITLES;
    const all: [string, string][] = [...Object.entries(fields).map(([f, t]): [string, string] => [f, t[0]!]), ...ninguno.map((t): [string, string] => ['ninguno', t])];
    for (let turn = 0; turn < all.length; turn++) {
      const order = [...all.slice(turn), ...all.slice(0, turn)];
      for (const mixed of [order, order.toReversed()]) {
        const found = detectColumns(mixed.map(([, t]) => t));
        expect(Object.fromEntries(Object.entries(found).map(([f, i]) => [f, mixed[i]![0]]))).toEqual(Object.fromEntries(Object.keys(fields).map((f) => [f, f])));
      }
    }
  });

  it('un código que es solo un número (el del banco) no quita el ISIN; con letras, o sin ISIN bueno, manda el código (497)', () => {
    const isin = 'ES0113900J37';
    for (const title of ['Código valor', 'Código', 'Código del valor']) for (const code of ['ISIN', 'Código ISIN']) for (const swap of [false, true]) {
      const symbol = (a: Cell, b: Cell) => parseTable([swap ? [code, title] : [title, code], swap ? [b, a] : [a, b]])!.rows[0]?.symbol;
      for (const number of [11390, '11390', '0045']) expect(symbol(number, isin)).toBe(isin);
      expect(symbol('SAN', isin)).toBe('SAN');
      expect(symbol(11390, null)).toBe('11390');
      expect(symbol(11390, 'nada')).toBe('11390');
    }
    // En «Ticker», un número sí es un ticker (Tokio, Hong Kong).
    expect(read(['Ticker', 'ISIN'], ['7203', 'JP3633400001'])!.symbol).toBe('7203');
  });

  it('«Orden» se decide con las filas que tienen valor: el recuento del final no la descarta (498)', () => {
    const table = (rows: Cell[][]) => parseTable([['Empresa', 'Ticker', 'Orden', 'Precio orden'], ...rows])!;
    const rows: Cell[][] = [['Santander', 'SAN', 'Sí', null], ['Inditex', 'ITX', 'No', 38], ['Repsol', 'REP', 1, null]];
    for (const total of [[], [['Total', null, 2, null]], [[null, '–', '14', null]]] as Cell[][][]) {
      const { rows: read, columns } = table([...rows, ...total]);
      expect(columns.orderActive).toBe(2);
      expect(read.map((r) => r.orderActive)).toEqual([true, false, true]);
    }
    expect(table([['Santander', 'SAN', 1, null], ['Inditex', 'ITX', 2, null]]).columns).not.toHaveProperty('orderActive');
  });

  it.each([['Orden', 'orderActive'], ['Orden venta', 'sellOrderActive']] as const)('con varias columnas «%s», la que dice sí o no (523)', (title, field) => {
    const read = (a: Cell[], b: Cell[]) => parseTable([[title, 'Ticker', title], ...a.map((v, i) => [v, `V${i}`, b[i]])])!;
    const numbers = [1, 2, 3], app = ['Sí', 'No', '–'], none = ['–', '–', '–'];
    expect(read(numbers, app).rows.map((r) => r[field])).toEqual([true, false, false]);
    expect(read(app, numbers).rows.map((r) => r[field])).toEqual([true, false, false]);
    expect(read(numbers, none).columns[field]).toBe(2);
    expect(read([1], ['–']).columns[field]).toBe(2);
    expect(read([null, null, null], [true, false, null]).columns[field]).toBe(2);
    expect(read(app, app).columns[field]).toBe(0);
    expect(read(numbers, numbers).columns).not.toHaveProperty(field);
    // Un número suelto entre los síes se avisa: no descarta la columna.
    expect(read(['Sí', 7, 'No'], numbers)).toMatchObject({ columns: { [field]: 0 }, warnings: [`Fila 3: «7» en «${title}» no es válido y no se importa.`] });
  });

  it('el ISIN solo vale si no hay ticker: sin su columna o con la celda vacía', () => {
    const isin = 'ES0113900J37';
    for (const swap of [false, true]) {
      const symbols = (ticker: Cell, code: Cell) => parseTable([swap ? ['ISIN', 'Ticker'] : ['Ticker', 'ISIN'], swap ? [code, ticker] : [ticker, code]])!.rows.map((r) => r.symbol);
      expect(symbols('SAN', isin)).toEqual(['SAN']);
      for (const blank of [null, '', ' – ', '#N/A']) expect(symbols(blank, 'es01 1390 0j37')).toEqual([isin]);
      expect(symbols('SAN', null)).toEqual(['SAN']);
      expect(symbols(null, 'pendiente')).toEqual([]);
    }
    for (const title of ['ISIN', 'Código ISIN', 'Cód. ISIN', 'ISIN code', 'Código valor']) expect(read(['Empresa', title], ['Santander', isin]), title).toEqual({ symbol: isin, name: 'Santander' });
    expect(read(['Código ISIN', 'Ticker'], [isin, 'SAN'])).toEqual({ symbol: 'SAN' });
  });

  it('el bróker sale del título solo si es el nombre de uno', () => {
    const broker = (title: string) => read(['Ticker', title], ['SAN', 7])!;
    expect(broker('P.O. R4')).toEqual({ symbol: 'SAN', brokerTarget: 7, brokerName: 'Renta 4' });
    expect(broker('Objetivo ING')).toEqual({ symbol: 'SAN', brokerTarget: 7, brokerName: 'ING' });
    for (const t of ['Precio objetivo', 'Objetivo bróker', 'Objetivo venta', 'Objetivo 2026', 'Precio objetivo EUR']) expect(broker(t), t).toEqual({ symbol: 'SAN', brokerTarget: 7 });
    for (const t of ['Objetivo %', 'Objetivo peso', 'Objetivo compra']) expect(broker(t), t).toEqual({ symbol: 'SAN' });
  });

  it('«Valor» con cifras no es el nombre, y «Orden» con números es el de la fila', () => {
    expect(read(['Ticker', 'Valor'], ['SAN', 1234.5])).toEqual({ symbol: 'SAN' });
    expect(read(['Ticker', 'Valor'], ['SAN', '1.234,50 €'])).toEqual({ symbol: 'SAN' });
    expect(read(['Ticker', 'Valor'], ['SAN', 'Santander'])).toEqual({ symbol: 'SAN', name: 'Santander' });
    const orders = (...cells: Cell[]) => parseTable([['Ticker', 'Orden'], ...cells.map((c, i) => [`T${i}`, c])])!.rows.map((r) => r.orderActive);
    expect(orders(1, 2, 3)).toEqual([undefined, undefined, undefined]);
    expect(orders('1', '2')).toEqual([undefined, undefined]);
    expect(orders(1, 0, 'Sí', 'No', '–')).toEqual([true, false, true, false, false]);
  });
});

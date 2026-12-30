import { describe, expect, it } from 'vitest';
import { type Cell, inFileTerms, parseTable } from './importTable.ts';
import limits from './importTable.limites.json';

/* Lo que admite cada campo (496): los mismos valores los prueba ItemRequestLimitsTest.java contra el servidor. */
type Value = string | number | boolean | null | { letras: number } | (string | number)[];
/** Los títulos de cada campo en el archivo; los demás (símbolo de cotización, ticker, ISIN, silencio) no salen de una celda. */
const TITLES: Partial<Record<keyof typeof limits, string[]>> = {
  name: ['Empresa'], buyPrices: ['Compra 1', 'Compra 2', 'Compra 3'], brokerTarget: ['Precio objetivo'], brokerName: ['Bróker'], investAmount: ['Invertir'],
  sharesOverride: ['Acciones a comprar'], orderActive: ['Orden'], orderPrice: ['Precio orden'], orderUntil: ['Hasta'], sellPrices: ['Venta 1', 'Venta 2', 'Venta 3'],
  sellOrderActive: ['Orden venta'], sellOrderPrice: ['Precio orden venta'], sellOrderUntil: ['Venta hasta'], notes: ['Notas'],
};
const NOT_CELLS = ['symbol', 'ticker', 'isin', 'mutedUntil'];
const plain = (v: Value) => (v && typeof v === 'object' && 'letras' in v ? 'a'.repeat(v.letras) : v);
const cases = (which: 'vale' | 'noVale') => Object.entries(TITLES).flatMap(([field, titles]) =>
  (limits[field as keyof typeof limits][which] as Value[]).map(plain)
    // Un cuarto precio no tiene columna.
    .filter((v) => !Array.isArray(v) || v.length <= titles.length)
    .map((v): [string, string, unknown, Cell[], string[]] => [field, JSON.stringify(v).slice(0, 30), v, Array.isArray(v) ? v : [v as Cell], titles]));
const load = (titles: string[], cells: Cell[], extra: [string, Cell][] = []) =>
  parseTable([['Ticker', ...titles.slice(0, cells.length), ...extra.map(([t]) => t)], ['SAN.MC', ...cells, ...extra.map(([, v]) => v)], ['ITX.MC']])!;
const beside = (field: string): [string, Cell][] => (field === 'brokerName' ? [['Precio objetivo', 5]] : []);

describe('lo que admite el servidor en cada campo', () => {
  it('ningún campo se queda sin mirar', () => {
    expect([...Object.keys(TITLES), ...NOT_CELLS].sort()).toEqual(Object.keys(limits).sort());
  });

  it.each(cases('vale'))('%s = %s entra', (field, _, value, cells, titles) => {
    const { rows, warnings } = load(titles, cells, beside(field));
    expect(rows[0]).toHaveProperty(field, value);
    expect(warnings).toEqual([]);
  });

  it.each(cases('noVale'))('%s = %s se queda fuera, se dice y lo demás entra', (field, _, value, cells, titles) => {
    const { rows, warnings } = load(titles, cells, [...beside(field), ...(field === 'sharesOverride' ? [] : [['Acciones fijadas', 7] as [string, Cell]])]);
    expect(rows.map((r) => r.symbol)).toEqual(['SAN.MC', 'ITX.MC']);
    if (field !== 'sharesOverride') expect(rows[0]!.sharesOverride).toBe(7);
    // Una nota larga se corta, como siempre.
    if (field === 'notes') expect(rows[0]!.notes).toHaveLength(2000);
    else expect(rows[0]).not.toHaveProperty(field);
    // Un 0 es una celda vacía.
    const blank = [value].flat()[0] === 0;
    expect(warnings).toHaveLength(blank ? 0 : 1);
    if (!blank) expect(warnings[0]).toMatch(/^Fila 2: .{1,110}$/s);
  });

  it('acciones calculadas: enteras, y la que no llega a una no se fija', () => {
    const { rows, warnings } = parseTable([['Ticker', 'Acciones a comprar'], ['SAN', 256.41], ['ASML', 0.32], ['ITX', '0,5']])!;
    expect(rows).toEqual([{ symbol: 'SAN', sharesOverride: 256 }, { symbol: 'ASML' }, { symbol: 'ITX', sharesOverride: 1 }]);
    expect(warnings).toEqual(['Fila 3: «0,32» en «Acciones fijadas» no es válido y no se importa.']);
  });

  it('el número de un aviso, como lo enseña la app: con coma y sin las cifras que Excel no enseña (511)', () => {
    const said = (title: string, cell: Cell) => parseTable([['Ticker', title], ['SAN', cell]])!.warnings;
    expect(said('Acciones a comprar', 200 / 630)).toEqual(['Fila 2: «0,31746» en «Acciones fijadas» no es válido y no se importa.']);
    expect(said('Compra 1', -12345.5)).toEqual(['Fila 2: «-12.345,5» en «Compra 1» no es válido y no se importa.']);
    expect(said('Compra 1', true)).toEqual(['Fila 2: «VERDADERO» en «Compra 1» no es válido y no se importa.']);
    // Lo escrito como texto sale tal cual.
    expect(said('Acciones a comprar', '0,3200')).toEqual(['Fila 2: «0,3200» en «Acciones fijadas» no es válido y no se importa.']);
  });

  it.each(['9'.repeat(400), '-3', Infinity])('un número que no cabe (%s) no es ninguno', (bad) => {
    for (const title of ['Compra 1', 'Precio objetivo', 'Invertir', 'Acciones fijadas', 'Precio orden', 'Venta 1', 'Precio orden venta']) {
      const { rows, warnings } = parseTable([['Ticker', title], ['SAN', bad]])!;
      expect(rows, title).toEqual([{ symbol: 'SAN' }]);
      expect(warnings, title).toHaveLength(1);
    }
  });

  it('textos: el nombre del bróker que sale del título, media letra al cortar y el carácter nulo de un CSV', () => {
    const long = `Objetivo ${'x'.repeat(41)}`;
    expect(parseTable([['Ticker', long], ['SAN', 5]])!.rows).toEqual([{ symbol: 'SAN', brokerTarget: 5 }]);
    expect(parseTable([['Ticker', 'Notas'], ['SAN', `${'a'.repeat(1999)}😀`]])!.rows[0]!.notes).toBe('a'.repeat(1999));
    expect(parseTable([['Ticker', 'Empresa', 'Notas'], ['S\0AN', 'San\0tander', '\0']])!.rows).toEqual([{ symbol: 'SAN', name: 'Santander' }]);
  });

  it('una fecha de Excel de más allá del año 9999 no es ninguna', () => {
    const { rows, warnings } = parseTable([['Ticker', 'Hasta'], ['SAN', new Date(Date.UTC(12000, 0, 5))]])!;
    expect(rows).toEqual([{ symbol: 'SAN' }]);
    expect(warnings).toEqual(['Fila 2: la fecha «5/1/12000» no es válida y no se importa.']);
  });
});

it('si aun así el servidor rechaza una fila, se dice cuál es en el archivo y sin nombres técnicos', () => {
  const lines = [4, 7, 12];
  expect(parseTable([['Mis valores'], ['Ticker'], ['SAN'], [null], ['SAN'], ['ITX']])!.lines).toEqual([3, 6]);
  expect(inFileTerms('Fila 2 · sharesOverride: debe ser mayor que 0', lines)).toBe('Fila 7, «Acciones fijadas»: debe ser mayor que 0');
  expect(inFileTerms('Fila 1 · buyPrices[1].<list element>: debe ser mayor que 0 · Fila 3 · name: el tamaño debe estar entre 0 y 120', lines))
    .toBe('Fila 4, «Compra 2»: debe ser mayor que 0 · Fila 12, «Nombre»: el tamaño debe estar entre 0 y 120');
  expect(inFileTerms('Fila 3 · mutedUntil: la fecha no existe', lines)).toBe('Fila 12: la fecha no existe');
  expect(inFileTerms('Fila 3 · no es un valor', lines)).toBe('Fila 12: no es un valor');
  expect(inFileTerms('Sin conexión.', lines)).toBe('Sin conexión.');
});

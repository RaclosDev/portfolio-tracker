import { describe, expect, it } from 'vitest';
import { decodeCsv, parseCsv } from '../../lib/importTable.ts';
import {
  amountBoxes, asksCurrency, asksNegativeAmount, cutLastRow, dateOrder, detectImportColumns, detectImportHeader, discoverImportInstruments, freeCurrencyColumns, importCurrency, importDate, importMappingProblems, importNumber, importOptionsSchema,
  orderRows, previewImport, rememberedOptions, seenOperations, signedTypes, simpleRatio, splitPairs, typeColumns, withCurrencyColumn, withTypeColumn, writtenAmountCurrency,
  type ColumnMap, type ImportOptions,
} from './import.ts';

/** El camino general, como el diálogo: reconoce lo que puede y luego se asigna a mano `cols`. */
function file(csv: string, { cols = {}, accepted, ...patch }: { accepted?: ReadonlySet<number>; cols?: Partial<Record<keyof ColumnMap, string | number>> } & Partial<ImportOptions> = {}) {
  const raw = parseCsv(csv), at = detectImportHeader(raw), data = orderRows(raw, at), head = data[at]!, body = data.slice(at + 1);
  const chosen = Object.fromEntries(Object.entries(cols).map(([field, c]) => [field, typeof c === 'number' ? c : head.indexOf(c)]));
  const columns = withCurrencyColumn(head, body, withTypeColumn(body, { ...detectImportColumns(head), ...chosen }));
  const found = importOptionsSchema.parse({ columns, dateFormat: columns.date == null ? 'auto' : dateOrder(body.map((row) => row[columns.date!]), head[columns.date]) });
  const base = { ...found, amountCurrency: writtenAmountCurrency(head, body, found) ?? 'EUR' as const };
  const options = importOptionsSchema.parse({ ...base, ...amountBoxes(head, body, base), ...patch }), instruments = discoverImportInstruments(body, options, [], head);
  const rows = previewImport(raw, at, options, instruments, accepted, (currency) => ({ USD: 1.0885, GBP: 0.84 })[currency]);
  const problems = importMappingProblems(options, signedTypes(body, options) != null, options.columns.type == null ? typeColumns(body, options.columns).map((i) => String(head[i])) : [], asksCurrency(head, body, options, []), asksNegativeAmount(body, options) && !options.negativeAmount);
  return { head, body, rows, options, instruments, problems, types: rows.map((r) => r.skipped ? 'omitida' : r.operation?.type ?? (r.doubt ? 'duda' : 'error')).join(' ') };
}

describe('«-», «--» y «n/a» son la celda vacía (241 y 248)', () => {
  const csv = `Fecha,Tipo,Ticker,Cantidad,Precio,Divisa del precio,Importe EUR
14/05/2025,Venta,AAPL,5,228.5,USD,1048.18
13/03/2025,Ingreso,-,-,-,-,5000.0`;
  it('la columna de divisa se reconoce y los dólares no entran como euros', () => {
    const { rows, instruments, options } = file(csv, { typeMap: { ingreso: 'skip' } });
    expect(options.columns.currency).toBe(5);
    expect(instruments[0]!.currency).toBe('USD');
    expect(rows[0]!.operation).toMatchObject({ price: 228.5, amountEur: 1048.18, fxRate: 1.09 });
  });
  it('en cualquier cifra', () => {
    for (const v of ['-', '--', '—', 'n/a', 'N/A', 'Not available']) expect(importNumber(v, 'auto')).toBeNull();
    expect(() => importNumber('-x', 'auto')).toThrow();
    expect(file('Fecha;Tipo;Ticker;Cantidad;Precio;Importe EUR\n14/03/2025;Dividendo;SAN;-;--;5').rows[0]!.operation).toMatchObject({ type: 'dividend', shares: null, amountEur: 5 });
  });
});

describe('splits y cambios de ISIN apuntados como venta y compra (242)', () => {
  const head = 'Fecha;Producto;ISIN;Cantidad;Precio;Importe EUR;Comisión;Nº de orden';
  const csv = `${head}\n05/01/2023;NVIDIA;US67066G1040;10;142,65;-1426,50;1;a1\n10/06/2024;NVIDIA;US67066G1040;-10;1000;10000;;\n10/06/2024;NVIDIA;US67066G1040;100;100;-10000;;`;
  it('mismo valor: se propone un split con su ratio, y la otra fila va con él', () => {
    const { types, rows } = file(csv);
    expect(types).toBe('buy error duda');
    expect(rows[2]!.doubt).toContain('split de 10 por 1');
    expect(file(csv, { accepted: new Set([4]) }).rows[2]!.operation).toMatchObject({ type: 'split', splitRatio: 10, amountEur: 0, shares: null });
  });
  it('otro ISIN, sin orden ni comisión: las dos en duda', () => {
    expect(file(csv.replace('US67066G1040;100', 'US0000000099;100')).types).toBe('buy duda duda');
  });
  it('vender un fondo y comprar otro el mismo día por lo mismo no es una duda', () => {
    expect(file(`${head}\n05/01/2023;A;IE00B03HCZ61;-10;100;1000;1;a1\n05/01/2023;B;IE00BK5BQT80;20;50;-1000;1;a2`).types).toBe('sell buy');
    expect(file('Fecha;Producto;ISIN;Cantidad;Precio;Importe EUR\n05/01/2023;A;IE00B03HCZ61;-10;100;1000\n05/01/2023;B;IE00BK5BQT80;20;50;-1000').types).toBe('sell buy');
  });
  it('los ratios se redondean solo si están pegados, y cada fila va en un par', () => {
    expect([10, 0.25, 7.451195 / 29.80478, 1.5].map(simpleRatio)).toEqual([10, 0.25, 0.25, 1.5]);
    const leg = (line: number, shares: number, amount: number) => ({ line, id: 'X', date: '2024-06-10', shares, amount, bare: true });
    expect(splitPairs([leg(1, -10, 100), leg(2, 20, 100), leg(3, 20, 100)]).size).toBe(2);
    expect(splitPairs([leg(1, -10, 100), leg(2, 20, 300)]).size).toBe(0);
  });
});

describe('la divisa que dice una columna sin usar (243)', () => {
  const csv = `Fecha,Producto,ISIN,Concepto,Variación,,Saldo,
12-01-2024,ALPHA,XX0000000001,Dividendo,USD,2.42,USD,2.42
04-01-2024,GAMMA,XX0000000003,Dividendo,EUR,12.50,EUR,633.51`;
  it('la cifra sin título lleva la divisa de su izquierda', () => {
    const { rows, instruments, problems } = file(csv, { cols: { amount: 5 }, amountCurrency: 'instrument' });
    expect(problems).toEqual([]);
    expect(instruments.map((i) => i.currency)).toEqual(['USD', 'EUR']);
    expect(rows.map((r) => r.operation?.amountEur)).toEqual([2.22, 12.5]);
    // Decir que van en euros no los convierte.
    expect(file(csv, { cols: { amount: 5 }, amountCurrency: 'EUR' }).rows[0]!.errors.join()).toContain('El importe está en USD');
  });
  const two = 'Fecha,Tipo,ISIN,Cantidad,Precio,Divisa liquidación,Divisa original\n14/03/2025,Compra,US0378331005,10,100,EUR,USD\n15/03/2025,Compra,IE00BK5BQT80,10,100,EUR,EUR';
  it('se pregunta, se puede contestar con una columna, y una divisa para todas deja en duda la que la contradice', () => {
    expect(file(two).problems).toEqual(['Indica en qué divisa están los precios.']);
    const { head, body, options } = file(two);
    expect(freeCurrencyColumns(head, body, options.columns)).toEqual([5, 6]);
    expect(file(two, { cols: { currency: 6 } })).toMatchObject({ problems: [], types: 'buy buy', instruments: [{ currency: 'USD' }, { currency: 'EUR' }] });
  });
  it('una divisa para todas deja en duda la fila que dice otra', () => {
    const csv = 'Fecha,Tipo,Ticker,Cantidad,Precio,Mercado\n14/03/2025,Compra,AAPL,10,100,USD\n15/03/2025,Compra,VWCE,10,100,EUR';
    const { rows } = file(csv, { defaultCurrency: 'EUR', currencyChosen: true });
    expect(rows[0]!.doubt).toContain('dice USD y se guardaría en EUR');
    expect(rows[1]!.operation?.type).toBe('buy');
  });
});

describe('dos operaciones en una fila, derivados y retenciones (244, 245 y 246)', () => {
  it('apertura y cierre en la misma fila: duda', () => {
    const csv = 'Ticker;Tipo;Cantidad;Fecha de apertura;Precio de apertura;Fecha de cierre;Precio de cierre\nSAN;Compra;10;14/03/2025;5;20/03/2025;6\nSAN;Compra;5;14/04/2025;5;;';
    const { rows, types } = file(csv, { cols: { date: 'Fecha de apertura', price: 'Precio de apertura' } });
    expect(types).toBe('duda buy');
    expect(rows[0]!.doubt).toContain('apertura y cierre');
    // Fecha de operación y de liquidación, no.
    expect(file('Fecha operación;Fecha valor;Ticker;Tipo;Cantidad;Precio\n14/03/2025;18/03/2025;SAN;Compra;10;5').types).toBe('buy');
  });
  it('opciones, futuros y multiplicadores: duda', () => {
    const csv = (kind: string, mult = '') => `Fecha;Ticker;Tipo;Cantidad;Precio;Clase de activo;Multiplicador\n14/03/2025;X;Compra;1;5,5;${kind};${mult}`;
    for (const kind of ['Options', 'Equity and Index Options', 'OPT', 'FUT', 'Futuros', 'CFD', 'Warrants']) expect(file(csv(kind)).types).toBe('duda');
    expect(file(csv('Contrato', '100')).types).toBe('duda');
    for (const kind of ['Stocks', 'STK', 'Acciones', 'ETF', '']) expect(file(csv(kind, '1')).types).toBe('buy');
    expect(file('Fecha;Ticker;Tipo;Cantidad;Precio\n14/03/2025;AAPL 20JUN25 200 C;Compra;1;5,5').types).toBe('duda');
  });
  it('una retención con cifras sin usar: duda; asignada o a cero, no', () => {
    const csv = (v: string) => `Fecha;Ticker;Tipo;Cantidad;Importe EUR;Retención\n08/07/2025;REP;Dividendo;50;23,75;${v}`;
    expect(file(csv('4,51')).rows[0]!.doubt).toContain('«Retención» trae una retención que no se usa');
    expect(file(csv('0,00')).types).toBe('dividend');
    expect(file(csv('4,51'), { cols: { withholdingEs: 'Retención' } }).rows[0]!.operation).toMatchObject({ withholdingEs: 4.51, amountEur: 23.75 });
  });
  it('«Withholding tax» se reconoce, pero la de un valor español no es de origen', () => {
    const csv = (isin: string) => `Fecha;ISIN;Tipo;Importe EUR;Withholding tax\n08/07/2025;${isin};Dividendo;10;1,50`;
    expect(file(csv('US0378331005'), { currencyChosen: true }).rows[0]!.operation).toMatchObject({ withholdingForeign: 1.5 });
    expect(file(csv('ES0173516115')).rows[0]!.doubt).toContain('valor español');
  });
});

describe('fechas, números y divisas (248)', () => {
  it('con el mes en letra, con AM y PM y con la hora pegada', () => {
    const dates = { 'May 5, 2020, 10:10:57 PM': '2020-05-05', '02-Apr-2025': '2025-04-02', '20250314;153000': '2025-03-14', '14 mar 2025': '2025-03-14', '5 ene. 2025': '2025-01-05', '1-Dec-24': '2024-12-01', '14.03.2025': '2025-03-14', '14-mar-98': '1998-03-14' };
    for (const [text, day] of Object.entries(dates)) expect(importDate(text, 'auto')).toBe(day);
    expect(importDate('5/14/2025 10:10:57 PM', 'mdy')).toBe('2025-05-14');
    for (const bad of ['31-Feb-2025', 'Foo 5, 2020', '32/01/2025', '', 'ayer']) expect(() => importDate(bad, 'dmy')).toThrow();
  });
  it('paréntesis, símbolos y miles', () => {
    expect(['(1.234,56)', '-$2,134.90', '€10,00', '1 757,95', '1.234.567', '0,125', '+5', '5,00 EUR'].map((v) => importNumber(v, 'auto'))).toEqual([-1234.56, -2134.9, 10, 1757.95, 1234567, 0.125, 5, 5]);
    for (const bad of ['1.234', '1,2,3', '12a']) expect(() => importNumber(bad, 'auto')).toThrow();
  });
  it('peniques, agorots y céntimos de rand', () => {
    expect(['GBX', 'GBp', 'GBP', 'ILA', 'ZAc', '€', 'euros'].map((v) => Object.values(importCurrency(v)).join(' '))).toEqual(['GBP 100', 'GBP 100', 'GBP 1', 'ILS 100', 'ZAR 100', 'EUR 1', 'EUR 1']);
  });
});

describe('archivos a medias', () => {
  const csv = 'Fecha;Ticker;Tipo;Cantidad;Precio;Importe EUR\n14/03/2025;SAN;Compra;10;5;50\n15/03/2025;SAN;Compra;10;5;50';
  it('la última fila sin todas sus columnas queda en duda; un pie de página, no', () => {
    expect(file(csv).types).toBe('buy buy');
    // Falta el precio y el importe; con una sola columna de menos, DEGIRO escribe filas enteras.
    expect(file(csv.replace('Cantidad;Precio', 'Precio;Cantidad').replaceAll('10;5;50', '5;10;50').slice(0, -6)).rows[1]!.errors.join()).toContain('puede estar cortado');
    expect(cutLastRow(parseCsv('a;b;c;d\n1;2;3;4\n4;5;6'), 0)).toBe(0);
    expect(cutLastRow(parseCsv(`${csv}\nTotal`), 0)).toBe(0);
    // Si las demás también son cortas, es la forma del archivo.
    expect(cutLastRow(parseCsv('a;b;c;\n1;2;3\n4;5;6'), 0)).toBe(0);
  });
  it('títulos repetidos en mitad y totales no son operaciones', () => {
    const { types } = file(`${csv}\nFecha;Ticker;Tipo;Cantidad;Precio;Importe EUR\n;;Total;20;;100`);
    expect(types).toBe('buy buy error error');
  });
  it('sin filas, no hay nada que importar', () => { expect(file('Fecha;Ticker;Tipo;Cantidad;Precio\n').rows).toEqual([]); });
  it('en UTF-16, con BOM o en Windows-1252, se lee igual', () => {
    const text = 'Fecha\tTítulo\n14/03/2025\tTelefónica', wide = (big: boolean) => Uint8Array.from([...(big ? [0xfe, 0xff] : [0xff, 0xfe]), ...[...text].flatMap((c) => { const n = c.charCodeAt(0); return big ? [n >> 8, n & 255] : [n & 255, n >> 8]; })]);
    for (const bytes of [wide(false), wide(true), new TextEncoder().encode(`\uFEFF${text}`), Uint8Array.from([...text].map((c) => c.charCodeAt(0)))]) expect(parseCsv(decodeCsv(bytes))[1]).toEqual(['14/03/2025', 'Telefónica']);
  });
});

describe('traspasos, scrip y duplicadas', () => {
  it('un traspaso lleva referencia en sus dos patas, y sin ella no entra', () => {
    const csv = (ref: string) => `Fecha;ISIN;Tipo;Participaciones;Importe EUR;Referencia del traspaso\n14/03/2025;IE00B03HCZ61;Traspaso de salida;10;500;${ref}\n15/03/2025;IE00BK5BQT80;Traspaso de entrada;20;500;${ref}`;
    expect(file(csv('T1')).types).toBe('transfer_out transfer_in');
    expect(file(csv('')).types).toBe('error error');
  });
  it('dos filas iguales en el mismo archivo: la segunda ya se ha visto', () => {
    const [a, b] = file('Fecha;Ticker;Tipo;Cantidad;Precio\n14/03/2025;SAN;Compra;10;5\n14/03/2025;SAN;Compra;10;5').rows.map((r) => r.operation!), seen = seenOperations([]);
    expect(seen.has(a!)).toBe(false);
    seen.add(a!);
    expect(seen.has(b!)).toBe(true);
  });
  it('lo recordado conserva que las columnas se pusieron a mano, y no las respuestas de un solo archivo', () => {
    const options = importOptionsSchema.parse({ columns: { date: 0 }, manual: true, currencyChosen: true, defaultType: 'buy', typeMap: { '': 'buy', cpa: 'buy' } });
    expect(rememberedOptions(options)).toMatchObject({ manual: true, currencyChosen: false, typeMap: { cpa: 'buy' } });
    expect(rememberedOptions(options).defaultType).toBeUndefined();
    // Lo guardado antes de los formatos conocidos no lo decía.
    expect(importOptionsSchema.parse({ columns: {} }).manual).toBe(false);
  });
});

describe('camino general, con archivos al azar: nada mal guardado sin aviso', () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; }, int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1)), pick = <T,>(all: readonly T[]) => all[int(0, all.length - 1)]!;
  it('compras y ventas en varias divisas, con y sin columnas que lo digan', () => {
    let wrong = 0, clean = 0, plain = 0;
    const es = (n: number, d = 2) => n.toFixed(d).replace('.', ',');
    for (let k = 0; k < 150; k++) {
      const label = pick(['Divisa', 'Divisa del precio', 'Mercado', 'Moneda original', null]), withType = rnd() < 0.7, held = rnd() < 0.3, mult = rnd() < 0.2, inEuros = rnd() < 0.5;
      const list = Array.from({ length: int(1, 8) }, (_, i) => { const usd = rnd() < 0.5; return { usd, id: usd ? 'US0378331005' : 'ES0113900J37', sell: rnd() < 0.4, n: int(1, 99), p: Math.round(rnd() * 20000 + 500) / 100, option: mult && rnd() < 0.5, d: `${String(int(13, 28)).padStart(2, '0')}/0${1 + i}/2025` }; });
      const head = ['Fecha', 'ISIN', withType ? 'Tipo' : null, 'Cantidad', 'Precio', inEuros ? 'Importe EUR' : 'Importe', label, held ? 'Retención' : null, mult ? 'Multiplicador' : null];
      const lines = list.map((t) => { const fx = t.usd && inEuros ? 1.0885 : 1; return [t.d, t.id, withType ? (t.sell ? 'Venta' : 'Compra') : null, (withType ? 1 : t.sell ? -1 : 1) * t.n, es(t.p), es((t.sell ? 1 : -1) * t.n * t.p * (t.option ? 100 : 1) / fx), label && (t.usd ? 'USD' : 'EUR'), held ? '0,00' : null, mult ? (t.option ? 100 : 1) : null]; });
      const keep = head.map((h) => h != null), csv = [head, ...lines].map((l) => l.filter((_, i) => keep[i]).join(';')).join('\n');
      const { rows, problems, instruments } = file(csv, { ...(inEuros ? {} : { amountCurrency: 'instrument' }) });
      if (problems.length) continue;
      list.forEach((t, i) => {
        const o = rows[i]!.operation;
        if (!t.option && (label || !t.usd)) { plain++; if (o) clean++; }
        if (!o) return;
        const currency = instruments.find((x) => x.ticker === o.ticker)!.currency;
        if (t.option || o.type !== (t.sell ? 'sell' : 'buy') || o.shares !== t.n || o.price !== t.p || currency !== (t.usd ? 'USD' : 'EUR') || Math.abs(o.amountEur - t.n * t.p / (t.usd ? 1.0885 : 1)) > 0.02 + o.amountEur * 0.0005) wrong++;
      });
    }
    expect(wrong).toBe(0);
    expect(clean / plain).toBeGreaterThan(0.95);
  }, 30_000);
});

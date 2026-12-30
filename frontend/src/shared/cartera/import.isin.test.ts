import { describe, expect, it } from 'vitest';
import { parseCsv } from '../../lib/importTable.ts';
import { applyInstrumentChange, detectImportColumns, discoverImportInstruments, importChanges, importOptionsSchema, joinInstruments, previewImport, renewedTickers, sameOperations, separateInstrument, type ImportInstrument } from './import.ts';
import { detectImportFormat, formatChanges, formatInstruments, previewFormat, readImportFormat } from './importFormats.ts';
import { computeLedger, withKinds } from './ledger.ts';
import { instrumentInputSchema, type Instrument, type OperationData } from './schemas.ts';

type Change = Record<string, Partial<ImportInstrument>>;
interface Cartera { inst: Instrument[]; ops: OperationData[] }
const EMPTY: Cartera = { inst: [], ops: [] };
const accept = new Set(Array.from({ length: 40 }, (_, i) => i));
/** Como el diálogo: lee, une y comprueba la cartera que queda. */
function read(csv: string, { cartera = EMPTY, change = {}, accepted }: { cartera?: Cartera; change?: Change; accepted?: ReadonlySet<number> } = {}) {
  const data = parseCsv(csv), found = detectImportFormat(data);
  const options = importOptionsSchema.parse({ columns: found ? {} : detectImportColumns(data[0]!), amountCurrency: 'EUR', dateFormat: found ? 'auto' : 'dmy' });
  const parsed = found && readImportFormat(found.format, data, found.headerIndex, options);
  const plain = parsed ? formatInstruments(parsed, cartera.inst) : discoverImportInstruments(data.slice(1), options, cartera.inst, data[0]);
  const instruments = joinInstruments(plain.map((i) => applyInstrumentChange(i, change[i.key])), parsed ? formatChanges(parsed) : importChanges(data, 0, options), cartera.inst, cartera.ops);
  const rows = parsed ? previewFormat(parsed, instruments, accepted, () => 1.1) : previewImport(data, 0, options, instruments, accepted, () => 1.1);
  const same = sameOperations(rows, { registered: cartera.ops, existing: cartera.inst, incoming: instruments });
  const ops = rows.flatMap((r) => r.operation && !same.has(r) && !same.asked.has(r) ? [r.operation] : []);
  const ledger = computeLedger([...cartera.ops, ...ops].map((o, i) => ({ ...o, id: i + 1 })), withKinds([...cartera.inst, ...instruments.filter((i) => !cartera.inst.some((k) => k.ticker === i.ticker))], {}));
  const renewed = renewedTickers(instruments, cartera.inst, cartera.ops);
  /** Como el servidor. */
  const next: Cartera = { ops: [...cartera.ops, ...ops], inst: [...cartera.inst.map((k) => renewed.includes(k.ticker) ? { ...k, isin: instruments.find((i) => i.ticker === k.ticker)!.isin } : k),
    ...[...new Map(instruments.filter((i) => ops.some((o) => o.ticker === i.ticker) && !cartera.inst.some((k) => k.ticker === i.ticker)).map((i) => [i.ticker, instrumentInputSchema.parse(i)])).values()]] };
  return { plain, instruments, rows, ops, issues: ledger.issues.map((i) => i.message), renewed, next, said: rows.map((r) => r.operation ? r.operation.type : r.skipped ? r.why ?? 'omitida' : r.doubt ? 'duda' : 'error') };
}

const HEAD = 'Fecha,Hora,Producto,ISIN,Bolsa de referencia,Centro de ejecución,Número,Precio,,Valor local,,Valor EUR,Tipo de cambio,Comisión AutoFX,Costes de transacción y/o externos EUR,Total EUR,ID Orden,';
/** Una fila de DEGIRO, de antigua a nueva. Sin `order`, un apunte del bróker. */
const d = (date: string, name: string, isin: string, shares: number, price: number, order = true) => {
  const eur = -shares * price;
  return `${date},10:00,${name},${isin},EAM,XAMS,${shares},"${String(price).replace('.', ',')}",EUR,"${String(eur).replace('.', ',')}",EUR,"${String(eur).replace('.', ',')}",,,${order ? '"-2,00"' : ''},"${String(eur - (order ? 2 : 0)).replace('.', ',')}",${order ? 'a1b2c3d4-e5f6-7890-abcd-111111111111' : ''},`;
};
const degiro = (...rows: string[]) => [HEAD, ...rows.reverse()].join('\n');
const OLD = 'IE00BZ12WP82', NEW = 'IE000S9YS762', bought = d('10-02-2023', 'LINDE PLC', OLD, 10, 150), sold = d('17-03-2025', 'LINDE PLC', NEW, -4, 175);
const out = (name = 'LINDE PLC', shares = 10) => d('14-06-2023', name, OLD, -shares, 160, false), into = (name = 'LINDE PLC', shares = 10, price = 160, isin = NEW) => d('14-06-2023', name, isin, shares, price, false);

describe('cambio de ISIN dentro del archivo (493)', () => {
  it('lo demuestra el archivo: un solo valor, y la venta posterior entra en la primera importación', () => {
    const r = read(degiro(bought, out(), into(), sold));
    expect(r.said).toEqual(['sell', 'Cambio de ISIN', 'Cambio de ISIN', 'buy']);
    expect(r.issues).toEqual([]);
    expect(new Set(r.ops.map((o) => o.ticker))).toEqual(new Set([OLD]));
    expect(r.next.inst).toEqual([expect.objectContaining({ ticker: OLD, isin: NEW })]);
    // Repetido no añade nada, y el trimestre siguiente, solo con el ISIN nuevo, va al mismo valor.
    expect(read(degiro(bought, out(), into(), sold), { cartera: r.next }).ops).toEqual([]);
    const later = read(degiro(d('20-05-2025', 'LINDE PLC', NEW, -6, 180)), { cartera: r.next });
    expect([later.issues, later.ops.map((o) => o.ticker)]).toEqual([[], [OLD]]);
  });
  it('comprado en otro archivo: cuenta lo registrado, y el valor guardado estrena ISIN', () => {
    const first = read(degiro(bought)), r = read(degiro(out(), into(), sold), { cartera: first.next });
    expect([r.said, r.issues, r.renewed]).toEqual([['sell', 'Cambio de ISIN', 'Cambio de ISIN'], [], [OLD]]);
    expect(r.next.inst).toEqual([expect.objectContaining({ ticker: OLD, isin: NEW })]);
  });
  it('un contrasplit que estrena ISIN se propone como split', () => {
    const csv = degiro(bought, out('LINDE PLC', 10), into('LINDE PLC', 1, 1600), d('17-03-2025', 'LINDE PLC', NEW, -1, 1750));
    expect(read(csv).said).toEqual(['sell', 'duda', 'error', 'buy']);
    const r = read(csv, { accepted: accept });
    expect(r.ops.find((o) => o.type === 'split')).toMatchObject({ ticker: OLD, splitRatio: 0.1 });
    expect(r.issues).toEqual([]);
  });
  it('en un archivo sin formato conocido, igual', () => {
    const csv = `Fecha;Producto;ISIN;Tipo;Cantidad;Precio;Importe EUR;Comisión;Nº de orden\n10/02/2023;LINDE;${OLD};Compra;10;150;1501;1;a1\n14/06/2023;LINDE;${OLD};Venta;10;160;1600;;\n14/06/2023;LINDE;${NEW};Compra;10;160;1600;;\n17/03/2025;LINDE;${NEW};Venta;4;175;699;1;a2`;
    const r = read(csv);
    expect([r.said, r.issues]).toEqual([['buy', 'Cambio de ISIN', 'Cambio de ISIN', 'sell'], []]);
  });
  it.each([
    ['escisión: además entra otra empresa por parte del valor', [bought, out(), into('LINDE PLC', 10, 100), d('14-06-2023', 'LINDE ENGINEERING', 'IE00ESCISI06', 10, 60, false)]],
    ['escisión: la otra empresa entra sin importe', [bought, out(), into(), d('14-06-2023', 'LINDE ENGINEERING', 'IE00ESCISI06', 5, 0, false)]],
    ['OPA con canje por acciones de otra empresa', [bought, out(), into('PRAXAIR INC')]],
    ['OPA con canje a proporción rara', [bought, out(), into('LINDE PLC', 7, 1600 / 7)]],
    ['dos clases de la misma empresa', [bought.replace('LINDE PLC', 'LINDE CLASS A'), out('LINDE CLASS A'), into('LINDE CLASS C')]],
    ['derechos que se cambian por acciones', [d('10-02-2023', 'LINDE RTS', OLD, 10, 150), out('LINDE RTS'), into('LINDE RTS')]],
    ['no salen todas las que había', [bought, out('LINDE PLC', 8), into('LINDE PLC', 8)]],
    ['no consta que se tuvieran', [out(), into()]],
    ['después sigue habiendo operaciones con el viejo', [bought, out(), into(), d('17-07-2023', 'LINDE PLC', OLD, 3, 160)]],
    ['ya se tenía el nuevo', [d('10-01-2023', 'LINDE PLC', NEW, 1, 150), bought, out(), into()]],
    ['una venta y una compra con sus órdenes', [bought, d('14-06-2023', 'LINDE PLC', OLD, -10, 160), d('14-06-2023', 'LINDE PLC', NEW, 10, 160)]],
  ])('no se une sin preguntar: %s', (_name, rows) => {
    const r = read(degiro(...rows));
    expect(r.instruments.some((i) => i.joined)).toBe(false);
    expect(r.said).not.toContain('Cambio de ISIN');
  });
  it('un scrip no se une a nada: la entrada sin importe se pregunta', () => {
    const r = read(degiro(bought, d('10-07-2023', 'LINDE PLC', OLD, 1, 0, false)));
    expect([r.said, r.instruments.length]).toEqual([['duda', 'buy'], 1]);
  });
  it('sin demostrarlo del todo, se elige el otro valor del archivo, desde cualquiera de los dos', () => {
    const csv = degiro(bought.replace('LINDE PLC', 'LINDE AG'), out('LINDE AG'), into(), sold);
    expect(read(csv).issues).toHaveLength(1);
    for (const change of [{ [NEW]: { joins: OLD } }, { [OLD]: { joins: NEW } }] as Change[]) {
      const r = read(csv, { change });
      expect([r.said, r.issues]).toEqual([['sell', 'Cambio de ISIN', 'Cambio de ISIN', 'buy'], []]);
      expect(r.next.inst).toEqual([expect.objectContaining({ ticker: OLD, isin: NEW })]);
    }
  });
  it('«Valor nuevo» lo separa aunque el archivo lo demuestre', () => {
    expect(read(degiro(bought, out(), into(), sold), { change: { [NEW]: { joins: null } } }).said).toEqual(['sell', 'duda', 'duda', 'buy']);
  });
});

describe('acciones y derechos recibidos sin importe', () => {
  const RTS = 'ES06445809V5', IBE = 'ES0144580Y14', shares = d('05-07-2024', 'IBERDROLA', IBE, 100, 12), free = d('08-01-2025', 'IBERDROLA RTS', RTS, 100, 0, false), sale = d('16-01-2025', 'IBERDROLA RTS', RTS, -100, 0.23);
  it('DEGIRO: la venta de los derechos se aparta con su dinero y no impide añadir lo demás (494)', () => {
    const r = read(degiro(shares, free, sale));
    expect([r.said, r.issues]).toEqual([['duda', 'error', 'buy'], []]);
    // El cobro va en bruto: 23 €, con sus 2 € de comisión aparte.
    expect(r.rows[0]!.proposed).toMatchObject({ type: 'rights_sale', amountEur: 23, fees: 2, shares: 100 });
    // Marcada y unida a sus acciones, es un cobro suyo.
    const marked = read(degiro(shares, free, sale), { accepted: accept, change: { [RTS]: { joins: IBE } } });
    expect(marked.ops.find((o) => o.type === 'rights_sale')).toMatchObject({ ticker: IBE });
    expect([marked.issues, marked.next.inst.map((i) => i.isin)]).toEqual([[], [IBE]]);
  });
  it('unos derechos comprados se venden como siempre', () => {
    expect(read(degiro(d('10-01-2025', 'IBERDROLA RTS', RTS, 100, 0.2), sale)).said).toEqual(['sell', 'buy']);
  });
  it('DEGIRO: el scrip se propone, y con él se puede vender todo', () => {
    const csv = degiro(shares, d('01-08-2024', 'IBERDROLA', IBE, 2, 0, false), d('10-02-2025', 'IBERDROLA', IBE, -102, 13));
    expect(read(csv).said).toEqual(['sell', 'duda', 'buy']);
    const r = read(csv, { accepted: accept });
    expect([r.ops.map((o) => o.type), r.issues]).toEqual([['sell', 'scrip', 'buy'], []]);
    // Una fila sin total está cortada: no es un scrip.
    expect(read(`${HEAD}\n01-08-2024,10:00,IBERDROLA,${IBE},MAD,,2,"0,00",EUR`).said).toEqual(['error']);
  });
  const ibkr = (...rows: string[]) => ['Statement,Header,Field Name,Field Value', 'Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis,Realized P/L,MTM P/L,Code',
    'Trades,Data,Order,Stocks,EUR,IBE,"2024-07-05, 10:00:00",100,12,12,-1200,-3,0,0,0,O', ...rows].join('\n');
  it('IBKR: los derechos vendidos y el scrip, igual', () => {
    const r = read(ibkr('Trades,Data,Order,Stocks,EUR,IBE.RTS,"2025-01-16, 10:00:00",-100,0.23,0.23,23,-3,0,0,0,C',
      'Corporate Actions,Header,Asset Category,Currency,Report Date,Date/Time,Description,Quantity,Proceeds,Value,Realized P/L,Code',
      `Corporate Actions,Data,Stocks,EUR,2024-08-01,"2024-07-31, 20:25:00","IBE(${IBE}) Stock Dividend 1 for 50 (IBE, IBERDROLA SA, ${IBE})",2,0,0,0,`,
      `Corporate Actions,Data,Stocks,EUR,2025-01-08,"2025-01-07, 20:25:00","IBE(${IBE}) Subscribable Rights Issue 1 for 1 (IBE.RTS, IBERDROLA SA - RTS, ${RTS})",100,0,0,0,`));
    expect([r.said, r.issues]).toEqual([['buy', 'duda', 'duda', 'error'], []]);
    expect(r.rows[1]!.proposed).toMatchObject({ type: 'rights_sale', amountEur: 23, fees: 3 });
    expect(r.rows[2]!.proposed).toMatchObject({ type: 'scrip', shares: 2, amountEur: 0, date: '2024-07-31' });
  });
});

describe('el mismo ticker con otro ISIN (495)', () => {
  const T212 = 'Action,Time,ISIN,Ticker,Name,No. of shares,Price / share,Currency (Price / share),Exchange rate,Total,Currency (Total)';
  const t212 = (...rows: [string, string, string, number][]) => [T212, ...rows.map(([side, day, isin, n]) => `Market ${side},${day} 14:30:00,${isin},LIN,Linde,${n},320.00,USD,1.10,${(n * 320 / 1.1).toFixed(2)},EUR`)].join('\n');
  const flex = (...rows: [string, string, string, number][]) => ['CurrencyPrimary,AssetClass,Symbol,Description,ISIN,TradeDate,Quantity,TradePrice,TradeMoney,IBCommission,Buy/Sell', ...rows.map(([side, day, isin, n]) => `USD,STK,LIN,LINDE,${isin},${day},${n},320,${n * 320},-1,${side.toUpperCase()}`)].join('\n');
  const plain = (...rows: [string, string, string, number][]) => ['Fecha;Ticker;ISIN;Nombre;Tipo;Cantidad;Precio;Importe EUR;Divisa;Cambio', ...rows.map(([side, day, isin, n]) => `${day.split('-').reverse().join('/')};LIN;${isin};Linde;${side === 'buy' ? 'Compra' : 'Venta'};${n};320;${(n * 320 / 1.1).toFixed(2).replace('.', ',')};USD;1,1`)].join('\n');
  const ibkr = (...rows: [string, string, string, number][]) => ['Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis,Realized P/L,MTM P/L,Code', ...rows.map(([side, day, , n]) => `Trades,Data,Order,Stocks,USD,LIN,"${day}, 10:00:00",${side === 'buy' ? n : -n},320,320,${n * 320},-1,0,0,0,O`),
    'Financial Instrument Information,Header,Asset Category,Symbol,Description,Conid,Security ID', `Financial Instrument Information,Data,Stocks,LIN,LINDE,1,${rows.at(-1)![2]}`].join('\n');
  describe.each(Object.entries({ 'Trading 212': t212, Flex: flex, 'sin formato': plain, IBKR: ibkr }))('%s', (name, make) => {
    const first = read(make(['buy', '2024-04-04', OLD, 3])), next = make(['sell', '2025-05-20', NEW, 1]);
    it('en el trimestre siguiente se pregunta; elegido el guardado, entra y estrena ISIN', () => {
      const asked = read(next, { cartera: first.next });
      expect([asked.said, asked.rows[0]!.errors[0]]).toEqual([['error'], expect.stringContaining('elígelo en «Vincular')]);
      expect(asked.rows[0]!.errors[0]).not.toContain('columna');
      const r = read(next, { cartera: first.next, change: { LIN: first.next.inst[0]! } });
      expect([r.said, r.issues, r.renewed, r.next.inst[0]!.isin]).toEqual([['sell'], [], ['LIN'], NEW]);
      // Después ya no se pregunta.
      expect(read(make(['sell', '2025-06-20', NEW, 1]), { cartera: r.next }).said).toEqual(['sell']);
      // Y un extracto viejo no le devuelve el ISIN de antes.
      expect(read(make(['buy', '2024-04-04', OLD, 3]), { cartera: r.next, change: { LIN: r.next.inst[0]! } }).renewed).toEqual([]);
    });
    it('con «Valor nuevo» se separa', () => {
      const plainOne = read(next, { cartera: first.next }).plain[0]!;
      const r = read(next, { cartera: first.next, change: { LIN: separateInstrument(plainOne, ['LIN']) } });
      expect(r.instruments[0]).toMatchObject({ ticker: NEW, isin: NEW, problem: undefined });
    });
    // El extracto de actividad da un solo ISIN por símbolo.
    it.skipIf(name === 'IBKR')('los dos en el mismo archivo: se pregunta, y dicho que es el mismo entra con el más reciente', () => {
      for (const rows of [[['buy', '2024-04-04', OLD, 3], ['sell', '2025-05-20', NEW, 1]], [['sell', '2025-05-20', NEW, 1], ['buy', '2024-04-04', OLD, 3]]] as [string, string, string, number][][]) {
        expect(read(make(...rows)).said).toEqual(['error', 'error']);
        const r = read(make(...rows), { change: { LIN: { renewed: true } } });
        expect([r.ops.length, r.issues, r.next.inst[0]]).toEqual([2, [], expect.objectContaining({ ticker: 'LIN', isin: NEW })]);
      }
    });
  });
});

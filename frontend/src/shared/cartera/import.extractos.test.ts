import { describe, expect, it } from 'vitest';
import { parseCsv } from '../../lib/importTable.ts';
import { importOptionsSchema, sameOperations } from './import.ts';
import { brokerRule, detectImportFormat, formatBroker, formatInstruments, previewFormat, readImportFormat } from './importFormats.ts';
import { instrumentInputSchema, type Instrument, type OperationData } from './schemas.ts';

/* La tabla de `casos-duplicadas.md`: los dos extractos de un mismo bróker, uno detrás de otro. Cifras inventadas. */
type Kind = 'buy' | 'sell' | 'dividend';
interface Trade { type: Kind; date: string; usd: boolean; shares: number; price: number; /** Ejecuciones de la orden, con un solo coste. */ parts?: number[] }
const FX = 1.0916;
const n = (v: number, d = 4) => String(+v.toFixed(d)), q = (v: number, d = 4) => `"${n(v, d).replace('.', ',')}"`, dmy = (iso: string) => iso.split('-').reverse().join('-');
const id = (t: Trade) => t.usd ? { isin: 'US0378331005', ticker: 'AAPL', name: 'APPLE INC', xtb: 'AAPL.US' } : { isin: 'NL0010273215', ticker: 'ASML', name: 'ASML HOLDING', xtb: 'ASML.NL' };
const cur = (t: Trade) => t.usd ? 'USD' : 'EUR', rate = (t: Trade) => t.usd ? FX : 1, sign = (t: Trade) => t.type === 'sell' ? 1 : -1;
const parts = (t: Trade) => t.parts ?? [t.shares];
const lines = (all: Trade[], f: (t: Trade, shares: number, first: boolean) => string | string[]) => all.flatMap((t) => parts(t).flatMap((s, i) => f(t, s, i === 0)));
const only = (all: Trade[], trades: boolean) => all.filter((t) => (t.type !== 'dividend') === trades);

const FILES: Record<string, { can: Kind[]; usd?: boolean; csv: (all: Trade[]) => string }> = {
  'DEGIRO transacciones': { can: ['buy', 'sell'], csv: (all) => ['Fecha,Hora,Producto,ISIN,Bolsa de,Centro de ejecución,Número,Precio,,Valor local,,Valor EUR,,Tipo de cambio,Comisión AutoFX,Costes de transacción,,Total EUR,,ID Orden',
    ...lines(all, (t, s, first) => { const v = sign(t) * s * t.price, eur = v / rate(t), auto = t.usd ? -Math.abs(eur) * 0.0025 : 0, fee = first ? -2 : 0;
      return `${dmy(t.date)},15:30,${id(t).name},${id(t).isin},X,X,${-sign(t) * s},${q(t.price)},${cur(t)},${q(v, 2)},${cur(t)},${q(eur, 2)},EUR,${t.usd ? q(FX) : ''},${q(auto, 2)},${first ? q(fee, 2) : ''},EUR,${q(eur + auto + fee, 2)},EUR,aaaaaaaa-${t.date}`; })].join('\n') },
  // El cambio de la cuenta lleva dentro el coste de AutoFX.
  'DEGIRO cuenta': { can: ['buy', 'sell', 'dividend'], csv: (all) => ['Fecha,Hora,Fecha valor,Producto,ISIN,Descripción,Tipo,Variación,,Saldo,,ID Orden', ...lines(all, (t, s, first) => {
    const row = (what: string, fx: string, c: string, v: number, order = `aaaaaaaa-${t.date}`) => `${dmy(t.date)},15:30,${dmy(t.date)},${id(t).name},${id(t).isin},"${what}",${fx},${c},${q(v, 2)},EUR,"100,55",${order}`;
    if (t.type === 'dividend') return [row('Dividendo', '', cur(t), t.price * s, '')];
    const v = sign(t) * s * t.price;
    return [row(`${t.type === 'buy' ? 'Compra' : 'Venta'} ${n(s).replace('.', ',')} ${id(t).name}@${n(t.price).replace('.', ',')} ${cur(t)} (${id(t).isin})`, '', cur(t), v), ...(first ? [row('Costes de transacción y/o externos de DEGIRO', '', 'EUR', -2)] : []),
      ...(t.usd ? [row('Ingreso Cambio de Divisa', q(FX * (1 + sign(t) * 0.0025)), 'USD', -v)] : [])];
  })].join('\n') },
  'IBKR actividad': { can: ['buy', 'sell', 'dividend'], csv: (all) => `Statement,Header,Field Name,Field Value
Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis,Realized P/L,MTM P/L,Code
${only(all, true).map((t) => `Trades,Data,Order,Stocks,${cur(t)},${id(t).ticker},"${t.date}, 10:15:22",${-sign(t) * t.shares},${t.price},${t.price},${n(sign(t) * t.shares * t.price, 2)},-1.05,0,0,0,O`).join('\n')}
Dividends,Header,Currency,Date,Description,Amount
${only(all, false).map((t) => `Dividends,Data,${cur(t)},${t.date},${id(t).ticker}(${id(t).isin}) Cash Dividend ${cur(t)} ${t.price} per Share (Ordinary Dividend),${n(t.shares * t.price, 2)}`).join('\n')}
Financial Instrument Information,Header,Asset Category,Symbol,Description,Conid,Security ID,Listing Exch,Multiplier,Type,Code
${all.map((t) => `Financial Instrument Information,Data,Stocks,${id(t).ticker},${id(t).name},1,${id(t).isin},X,1,COMMON,`).join('\n')}` },
  'IBKR Flex': { can: ['buy', 'sell'], csv: (all) => ['Symbol,ISIN,Description,TradeDate,Buy/Sell,Quantity,TradePrice,TradeMoney,IBCommission,IBCommissionCurrency,Taxes,CurrencyPrimary,AssetClass,FXRateToBase,Multiplier',
    'EUR.USD,,EUR.USD,20240102,BUY,1,1.1,1.1,0,EUR,0,EUR,CASH,1,1',
    ...lines(all, (t, s) => `${id(t).ticker},${id(t).isin},${id(t).name},${t.date.replaceAll('-', '')},${t.type.toUpperCase()},${-sign(t) * s},${t.price},${n(s * t.price, 2)},${n(-1.05 * s / t.shares)},${cur(t)},0,${cur(t)},STK,${n(1 / rate(t), 5)},1`)].join('\n') },
  'IBKR Flex dividendos': { can: ['dividend'], csv: (all) => ['Type,SettleDate,ISIN,Description,Amount,CurrencyPrimary,Symbol', ...all.map((t) => `Dividends,${t.date},${id(t).isin},${id(t).ticker}(${id(t).isin}) CASH DIVIDEND,${n(t.shares * t.price, 2)},${cur(t)},${id(t).ticker}`)].join('\n') },
  'IBKR historial': { can: ['buy', 'sell', 'dividend'], csv: (all) => ['Summary,Data,Base Currency,EUR', 'Transaction History,Header,Date,Account,Description,Transaction Type,Symbol,Quantity,Price,Price Currency,Gross Amount,Commission,Net Amount',
    ...all.map((t) => { const v = sign(t) * t.shares * t.price / rate(t), fee = 1.05 / rate(t); return t.type === 'dividend'
      ? `Transaction History,Data,${t.date},U1,${id(t).ticker}(${id(t).isin}) Cash Dividend,Dividend,${id(t).ticker},-,-,-,${n(-v, 2)},-,${n(-v, 2)}`
      : `Transaction History,Data,${t.date},U1,${id(t).name},${t.type === 'buy' ? 'Buy' : 'Sell'},${id(t).ticker},${-sign(t) * t.shares},${t.price},${cur(t)},${n(v, 2)},${n(-fee, 2)},${n(v - fee, 2)}`; })].join('\n') },
  'Trade Republic nuevo': { can: ['buy', 'sell', 'dividend'], usd: false, csv: (all) => ['datetime,date,account_type,category,type,asset_class,name,symbol,shares,price,amount,fee,tax,currency', ...all.map((t) => `${t.date}T10:31:02.123Z,${t.date},DEFAULT,TRADING,${t.type.toUpperCase()},STOCK,${id(t).name},${id(t).isin},${t.shares},${t.type === 'dividend' ? '' : t.price},${n((t.type === 'buy' ? -1 : 1) * t.shares * t.price, 2)},${t.type === 'dividend' ? '' : '-1.00'},,EUR`)].join('\n') },
  'Trade Republic antiguo': { can: ['buy', 'sell', 'dividend'], usd: false, csv: (all) => ['Fecha;Tipo;Valor;Nota;ISIN;Acciones;Tasas;Impuestos', ...all.map((t) => { const v = (t.type === 'buy' ? -1 : 1) * t.shares * t.price - (t.type === 'dividend' ? 0 : 1); return `${t.date}T10:31:02;${{ buy: 'Compra', sell: 'Venta', dividend: 'Dividendo' }[t.type]};${v.toFixed(2).replace('.', ',')};${id(t).name};${id(t).isin};${n(t.shares).replace('.', ',')};${t.type === 'dividend' ? '' : '-1,00'};`; })].join('\n') },
  'XTB efectivo': { can: ['buy', 'sell', 'dividend'], csv: (all) => ['ID;Type;Time;Symbol;Comment;Amount', ...all.map((t, i) => { const v = (t.type === 'buy' ? -1 : 1) * t.shares * t.price / rate(t), day = dmy(t.date).replaceAll('-', '.');
    return `${i + 1};${{ buy: 'Stocks/ETF purchase', sell: 'Stocks/ETF sale', dividend: 'Dividend' }[t.type]};${day} 14:21:03;${id(t).xtb};${t.type === 'dividend' ? `${id(t).xtb} ${cur(t)} ${t.price}/ SHR` : `${t.type === 'buy' ? 'OPEN' : 'CLOSE'} BUY ${t.shares} @ ${t.price}`};${n(v, 2)}`; }),
  '99;Stocks/ETF purchase;02.01.2023 14:21:03;SAN.ES;OPEN BUY 10 @ 3.00;-30'].join('\n') },
  'eToro movimientos': { can: ['buy', 'sell'], usd: true, csv: (all) => ['Date,Type,Details,Amount,Units,Realized Equity Change,Realized Equity,Balance,Position ID,Asset type,NWA', ...all.map((t) => `${dmy(t.date).replaceAll('-', '/')} 15:30:01,${t.type === 'buy' ? 'Open Position' : 'Position closed'},AAPL/USD,${n(t.shares * t.price, 2)},${n(t.shares)},0.00,1,1,2876543210,Stocks,0.00`)].join('\n') },
};
/** Las posiciones cerradas llevan la compra y su venta en una fila. */
const closed = (all: Trade[]) => { const buy = all.find((t) => t.type === 'buy')!, sell = all.find((t) => t.type === 'sell')!; return { buy, sell, each: buy.parts ?? [buy.shares] }; };
FILES['XTB cerradas'] = { can: ['buy', 'sell'], csv: (all) => { const { buy, sell, each } = closed(all), at = (iso: string) => dmy(iso).replaceAll('-', '.');
  return ['Position,Symbol,Type,Volume,Open time,Open price,Close time,Close price,Open origin,Close origin,Purchase value,Sale value,SL,TP,Margin,Commission,Swap,Rollover,Gross P/L,Comment',
    ...each.map((s, i) => `${i + 1},${id(buy).xtb},BUY,${s},${at(buy.date)} 14:21:03,${buy.price},${at(sell.date)} 14:21:03,${sell.price},xStation5,xStation5,${n(s * buy.price / rate(buy), 2)},${n(s * sell.price / rate(buy), 2)},0,0,0,0,0,0,1,`),
    '9,SAN.ES,BUY,10,02.01.2023 14:21:03,3,03.01.2023 14:21:03,3.1,xStation5,xStation5,30,31,0,0,0,0,0,0,1,'].join('\n'); } };
FILES['eToro cerradas'] = { can: ['buy', 'sell'], usd: true, csv: (all) => { const { buy, sell } = closed(all), at = (iso: string) => `${dmy(iso).replaceAll('-', '/')} 15:30:01`, paid = buy.shares * buy.price;
  return `Position ID,Action,Amount,Units,Open Date,Close Date,Leverage,Spread,Profit,Open Rate,Close Rate,Type,ISIN\n1,Buy Apple,${n(paid, 2)},${n(buy.shares)},${at(buy.date)},${at(sell.date)},1,0,${n(sell.shares * sell.price - paid, 2)},${buy.price},${sell.price},Stocks,US0378331005`; } };

interface Cartera { ops: OperationData[]; inst: Instrument[] }
/** Lo que hace la ventana de importar con un archivo: añade lo que sale marcado y cuenta cada fila. */
export function importFile(cartera: Cartera, csv: string, moved = 1) {
  const rows = parseCsv(csv), { format, headerIndex } = detectImportFormat(rows)!, broker = formatBroker(format, cartera.ops.map((o) => o.broker));
  const read = readImportFormat(format, rows, headerIndex, importOptionsSchema.parse({ columns: {}, defaultType: 'buy' })), incoming = formatInstruments(read, cartera.inst);
  // Las dudas del formato (un cobro que puede ser neto) se dan por marcadas.
  const preview = previewFormat(read, incoming, new Set(read.map((r) => r.key)), (c) => (c === 'EUR' ? 1 : 1.09) * moved, broker);
  const same = sameOperations(preview, { registered: cartera.ops, existing: cartera.inst, incoming, sameBroker: brokerRule(broker) }), out = { entra: 0, repetida: 0, pregunta: 0 }, added: OperationData[] = [];
  for (const r of preview) {
    if (r.skipped || r.label === 'SAN.ES') continue;
    if (!r.operation) throw new Error(`${format.name}, fila ${r.line}: ${r.errors.join(' ')}`);
    if (same.asked.has(r)) out.pregunta++;
    else if (same.has(r)) out.repetida++;
    else { same.add(r.operation); added.push(r.operation); out.entra++; }
  }
  const inst = [...cartera.inst, ...incoming.filter((i) => !cartera.inst.some((k) => k.ticker === i.ticker)).map((i) => instrumentInputSchema.parse(i))];
  return { ...out, cartera: { ops: [...cartera.ops, ...added], inst } };
}
const EMPTY: Cartera = { ops: [], inst: [] };
const PAIRS = [['DEGIRO transacciones', 'DEGIRO cuenta'], ['IBKR actividad', 'IBKR Flex'], ['IBKR actividad', 'IBKR historial'], ['IBKR historial', 'IBKR Flex'], ['IBKR actividad', 'IBKR Flex dividendos'], ['IBKR historial', 'IBKR Flex dividendos'], ['Trade Republic nuevo', 'Trade Republic antiguo'], ['XTB efectivo', 'XTB cerradas'], ['eToro movimientos', 'eToro cerradas']]
  .flatMap(([a, b]) => [[a!, b!], [b!, a!]]);
const BUY: Trade = { type: 'buy', date: '2024-03-12', usd: false, shares: 7, price: 171.33 }, SELL: Trade = { ...BUY, type: 'sell', date: '2024-06-04', price: 190.5 }, PAID: Trade = { ...BUY, type: 'dividend', date: '2024-05-16', price: 0.25 };
const both = (a: string, b: string, usd: boolean) => [BUY, SELL, PAID].filter((t) => FILES[a]!.can.includes(t.type) && FILES[b]!.can.includes(t.type)).map((t) => ({ ...t, usd }));
const CASES = PAIRS.flatMap(([a, b]) => [false, true].filter((usd) => [a!, b!].every((f) => FILES[f]!.usd == null || FILES[f]!.usd === usd)).map((usd) => [a!, b!, usd ? 'USD' : 'EUR'] as const));

describe('dos extractos distintos del mismo bróker (413)', () => {
  it.each(CASES)('%s y luego %s, en %s', (a, b, currency) => {
    const all = both(a, b, currency === 'USD'), first = importFile(EMPTY, FILES[a]!.csv(all)), count = { entra: 0, repetida: all.length, pregunta: 0 };
    expect(first).toMatchObject({ entra: all.length, repetida: 0 });
    const again = (ops: OperationData[], moved?: number) => { const { cartera: _, ...r } = importFile({ ...first.cartera, ops }, FILES[b]!.csv(all), moved); return r; };
    const trade = (o: OperationData) => o.type === 'buy' || o.type === 'sell';
    const result = {
      igual: again(first.cartera.ops),
      'otro cambio': again(first.cartera.ops, 1.003),
      'bróker cambiado, mismo archivo': (({ cartera: _, ...r }) => r)(importFile({ ...first.cartera, ops: first.cartera.ops.map((o) => ({ ...o, broker: 'MyInvestor' })) }, FILES[a]!.csv(all))),
      corregida: again(first.cartera.ops.map((o) => trade(o) ? { ...o, shares: o.shares! + 1, amountEur: o.amountEur * 8 / 7 } : o)),
    };
    const trades = all.filter((t) => t.type !== 'dividend').length;
    expect(result).toEqual({ igual: count, 'otro cambio': count,
      // Sin una compra o una venta que lo demuestre, el cobro de otro bróker es otro (359).
      'bróker cambiado, mismo archivo': trades ? count : { entra: 1, repetida: 0, pregunta: 0 },
      corregida: { entra: 0, repetida: all.length - trades, pregunta: trades } });
  });
  it.each([['IBKR actividad', 'IBKR Flex', false], ['IBKR actividad', 'IBKR Flex', true], ['XTB efectivo', 'XTB cerradas', false], ['XTB efectivo', 'XTB cerradas', true]] as const)('una orden de %s que %s trae partida (USD: %s)', (a, b, usd) => {
    const all = both(a, b, usd), split = all.map((t) => ({ ...t, parts: [4, 3] }));
    for (const [x, y] of [[FILES[a]!.csv(all), FILES[b]!.csv(split)], [FILES[b]!.csv(split), FILES[a]!.csv(all)]]) expect(importFile(importFile(EMPTY, x!).cartera, y!)).toMatchObject({ entra: 0, pregunta: 0 });
  });
  it.each([false, true])('DEGIRO: una orden en varias ejecuciones lleva su coste una vez (416, USD: %s)', (usd) => {
    for (const sizes of [[4, 3], [1, 6], [5, 5]]) {
      const all = both('DEGIRO transacciones', 'DEGIRO cuenta', usd).map((t) => ({ ...t, shares: sizes[0]! + sizes[1]!, parts: sizes }));
      const [x, y] = [FILES['DEGIRO transacciones']!.csv(all), FILES['DEGIRO cuenta']!.csv(all)], first = importFile(EMPTY, y);
      expect(first.entra).toBe(4);
      expect(first.cartera.ops.filter((o) => o.type === 'buy').reduce((sum, o) => sum + o.fees / o.fxRate, 0)).toBeCloseTo(2, 1);
      expect(importFile(first.cartera, x)).toMatchObject({ entra: 0, repetida: 4, pregunta: 0 });
      expect(importFile(importFile(EMPTY, x).cartera, y)).toMatchObject({ entra: 0, repetida: 4, pregunta: 0 });
    }
  });
});

/** Lo que sale: entran / repetidas / se preguntan. */
const tally = ({ entra, repetida, pregunta }: { entra: number; repetida: number; pregunta: number }) => `${entra}/${repetida}/${pregunta}`;
const MANY: Trade[] = [['2024-01-10', 7, 171.33], ['2024-02-12', 5, 189.72], ['2024-03-11', 6, 180.5], ['2024-04-10', -4, 190.1]].map(([date, s, price]) => ({ type: (s as number) > 0 ? 'buy' : 'sell', date: date as string, usd: false, shares: Math.abs(s as number), price: price as number }));
const PAYS: Trade[] = ['2024-03-20', '2024-06-20'].map((date) => ({ type: 'dividend', date, usd: false, shares: 14, price: 0.25 }));

describe('eToro llama distinto al valor en cada extracto (452 y 454)', () => {
  const at = (iso: string) => `${dmy(iso).replaceAll('-', '/')} 15:30:01`, DAYS = ['2024-03-01', '2024-04-01', '2024-05-02'];
  const HEAD = 'Date,Type,Details,Amount,Units,Realized Equity Change,Realized Equity,Balance,Position ID,Asset type,NWA', CLOSED = 'Position ID,Action,Amount,Units,Open Date,Close Date,Leverage,Spread,Profit,Open Rate,Close Rate,Type,ISIN';
  /** Compra a 187,12 (los movimientos solo dicen el importe) y cierres a 190, 191… */
  const moves = (bought: number, sold: number[], price = 187.12, code = 'AAPL') => [HEAD, `${at('2024-01-03')},Open Position,${code}/USD,${n(bought * price, 2)},${bought},0,0,0,1,Stocks,0`,
    ...sold.map((s, i) => `${at(DAYS[i]!)},Position closed,${code}/USD,${n(s * (190 + i), 2)},${s},0,0,0,${i + 2},Stocks,0`)].join('\n');
  const closed = (sold: number[], open = 187.12, name = 'Apple Inc', isin = 'US0378331005', close = 190) => [CLOSED, ...sold.map((s, i) => `${i + 2},Buy ${name},${n(s * open, 2)},${s},${at('2024-01-03')},${at(DAYS[i]!)},1,0,${n(s * (close + i - open), 2)},${open},${close + i},Stocks,${isin}`)].join('\n');
  const start = (x: Partial<Instrument>, broker?: string) => (c: Cartera): Cartera => ({ ops: c.ops.map((o) => ({ ...o, broker: broker ?? o.broker })), inst: c.inst.map((i) => ({ ...i, ...x })) });
  const PLAIN = start({}), TR: Cartera = { ops: [], inst: [instrumentInputSchema.parse({ ticker: 'US0378331005', isin: 'US0378331005', currency: 'EUR', name: 'Apple' })] };
  it.each([
    ['cerrada en dos veces, y quedan', 10, [4, 3], '0/4/0', '0/2/1'], ['cerrada entera en dos veces', 10, [4, 6], '0/4/0', '0/3/0'], ['cerrada una parte', 10, [4], '0/1/1', '0/1/1'],
    ['fracciones', 2.672143, [0.8, 1], '0/4/0', '0/2/1'], ['fracciones, cerrada entera', 2.672143, [1, 1.672143], '0/4/0', '0/3/0'], ['de una vez', 2.672143, [2.672143], '0/2/0', '0/2/0'],
  ] as const)('%s', (_name, bought, sold, then, back) => {
    const [m, c] = [moves(bought, [...sold]), closed([...sold])];
    // Tal cual, con el ISIN ya puesto en la cartera, y con el nombre.
    for (const as of [PLAIN, start({ isin: 'US0378331005' }), start({ name: 'Apple Inc.' })]) expect(tally(importFile(as(importFile(EMPTY, m).cartera), c))).toBe(then);
    expect(tally(importFile(importFile(EMPTY, c).cartera, m))).toBe(back);
    // El ISIN ya está, de otro bróker y en euros.
    expect(tally(importFile(importFile(TR, m).cartera, c))).toBe(then);
    expect(tally(importFile(importFile(TR, c).cartera, m))).toBe(back);
    // Con el bróker cambiado, nada entra callado.
    if (sold.length > 1) expect(importFile(start({}, 'MyInvestor')(importFile(EMPTY, m).cartera), c).entra).toBe(0);
  });
  it('sin ventas que lo demuestren, la compra se pregunta', () => {
    const file = importFile(importFile(EMPTY, moves(10, [])).cartera, closed([4, 3]));
    expect([tally(file), file.cartera.ops.slice(1).map((o) => o.type)]).toEqual(['2/0/2', ['sell', 'sell']]);
  });
  it.each([
    ['precio parecido', 187.3, 'Microsoft', 190.6], ['una venta igual al céntimo y otro nombre', 201, 'Microsoft', 190],
  ] as const)('otro valor del mismo día y cantidad, %s: entra', (_name, open, name, close) => {
    const other = closed([10], open, name, 'US5949181045', close), saved = importFile(EMPTY, moves(10, [10])).cartera;
    expect(tally(importFile(start({ name: 'Apple' })(saved), other))).toBe('2/0/0');
    // El archivo no trae el nombre: de la que es igual en todo sale repetida, y se pregunta la otra.
    expect(tally(importFile(importFile(EMPTY, other).cartera, moves(10, [10])))).toBe(close === 190 ? '0/1/1' : '2/0/0');
  });
  it('un cobro neto y luego bruto: con el valor identificado, repetido; si no, se pregunta (454)', () => {
    const paid = `${HEAD}\n${at('2024-02-14')},Dividend,AAPL/USD,2.04,-,2.04,0,0,1,Stocks,0`, sheet = 'Date of Payment,Instrument Name,Net Dividend Received (USD),Withholding Tax Rate (%),Withholding Tax Amount (USD),Position ID,Type,ISIN\n14/02/2024,Apple Inc,2.04,15 %,0.36,1,Stocks,US0378331005';
    for (const [a, b] of [[paid, sheet], [sheet, paid]] as const) {
      const saved = importFile(EMPTY, a).cartera;
      expect(tally(importFile(saved, b))).toBe('0/0/1');
      expect(tally(importFile({ ...saved, inst: saved.inst.map((i) => ({ ...i, ticker: 'AAPL', isin: 'US0378331005' })), ops: saved.ops.map((o) => ({ ...o, ticker: 'AAPL' })) }, b))).toBe('0/1/0');
      expect(tally(importFile({ ...saved, ops: saved.ops.map((o) => ({ ...o, date: '2024-02-15' })) }, b))).toBe('1/0/0');
    }
  });
});

describe('se cambió de bróker (430)', () => {
  const NEW: Trade = { ...BUY, date: '2024-08-01', shares: 3, price: 201 };
  // De cada extracto se importa todo (con sus cobros, si los trae), se cambia el bróker y llega el mismo u otro, con una compra más.
  const files = [['DEGIRO transacciones', 'DEGIRO transacciones'], ['DEGIRO cuenta', 'DEGIRO cuenta'], ['DEGIRO transacciones', 'DEGIRO cuenta'], ['DEGIRO cuenta', 'DEGIRO transacciones'], ['IBKR actividad', 'IBKR Flex'], ['IBKR actividad', 'IBKR historial'], ['XTB cerradas', 'XTB efectivo']] as const;
  it.each(files.flatMap(([a, b]) => [false, true].flatMap((usd) => (['todas', 'una parte', 'un valor'] as const).map((which) => [a, b, usd ? 'USD' : 'EUR', which] as const))))('%s y luego %s, en %s, %s', (a, b, currency, which) => {
    const usd = currency === 'USD', of = (all: Trade[], x: boolean) => all.map((t) => ({ ...t, usd: x })), can = (f: string, all: Trade[]) => all.filter((t) => FILES[f]!.can.includes(t.type));
    const old = a === 'XTB cerradas' ? of([MANY[0]!, { ...MANY[3]!, shares: 7 }], usd) : [...of([...MANY, ...PAYS], usd), ...(which === 'un valor' ? of(MANY, !usd) : [])];
    const first = importFile(EMPTY, FILES[a]!.csv(can(a, old))).cartera, value = first.inst.find((i) => i.currency === currency)!.ticker;
    const ops = first.ops.map((o) => (which === 'todas' || (which === 'un valor' ? o.ticker === value : o.date < '2024-03-01')) ? { ...o, broker: 'MyInvestor' } : o);
    const file = can(b, [...old, { ...NEW, usd }]), known = can(b, can(a, old)).length;
    expect(tally(importFile({ ...first, ops }, FILES[b]!.csv(file)))).toBe(`${file.length - known}/${known}/0`);
  });
});

describe('lo mismo en dos brókeres (432)', () => {
  const near = (k: number): Trade[] => MANY.map((t, i) => i < k ? t : { ...t, price: t.price + 0.05 });
  it.each([
    ['ningún precio igual', 0, '6/0/0'], ['uno igual', 1, '5/1/0'],
    // No se sabe si es el mismo: lo demás se pregunta.
    ['la mitad', 2, '0/2/4'], ['todos, y no se puede distinguir', 4, '0/6/0'],
  ] as const)('%s', (_name, k, expected) => {
    for (const usd of [false, true]) {
      const set = (all: Trade[]) => all.map((t) => ({ ...t, usd })), mine = importFile(EMPTY, FILES['DEGIRO cuenta']!.csv(set([...MANY, ...PAYS]))).cartera;
      expect(tally(importFile(mine, FILES['IBKR actividad']!.csv(set([...near(k), ...PAYS]))))).toBe(expected);
    }
  });
});

describe('una orden entera y partida, con otras del mismo día (431)', () => {
  const buys = (...all: [number, number][]) => all.map(([shares, price]): Trade => ({ ...BUY, shares, price })), sale = (shares: number, date: string): Trade => ({ ...SELL, shares, date });
  const flex = FILES['IBKR Flex']!.csv, whole = FILES['IBKR actividad']!.csv, moved = (c: Cartera): Cartera => ({ ...c, ops: c.ops.map((o) => ({ ...o, broker: 'MyInvestor' })) });
  it.each([
    ['entera; luego partida', whole, buys([10, 100]), flex, buys([4, 100], [6, 100]), '0/2/0'],
    ['partida; luego entera', flex, buys([4, 100], [6, 100]), whole, buys([10, 100]), '0/1/0'],
    ['entera; luego partida y otra al mismo precio', whole, buys([10, 100]), flex, buys([5, 100], [4, 100], [6, 100]), '1/2/0'],
    ['entera; luego partida a dos precios y otra', whole, buys([10, 100.12]), flex, buys([4, 100], [5, 103], [6, 100.2]), '1/2/0', '1/0/2'],
    ['partida; luego entera y otra', flex, buys([4, 100], [6, 100]), whole, buys([5, 100.5], [10, 100]), '1/1/0'],
    ['dos enteras; luego partidas', whole, buys([10, 100], [7, 101]), flex, buys([4, 100], [3, 101], [6, 100], [4, 101]), '0/4/0'],
  ] as const)('%s', (_name, a, first, b, then, expected, elsewhere: string = expected) => {
    for (const usd of [false, true]) {
      const set = (all: readonly Trade[]) => all.map((t) => ({ ...t, usd })), saved = importFile(EMPTY, a(set(first))).cartera;
      expect(tally(importFile(saved, b(set(then))))).toBe(expected);
      // En otro bróker, a varios precios y sin nada más que lo diga, se pregunta.
      expect(tally(importFile(moved(saved), b(set(then))))).toBe(elsewhere);
    }
  });
  it.each([
    ['vendida en dos trozos y con acciones aún', [4, 3], '0/4/0'], ['vendida entera', [4, 6], '0/4/0'], ['un trozo solo: pudo corregirse a mano', [4], '0/1/1'],
  ] as const)('XTB efectivo y luego cerradas: %s', (_name, sold, expected) => {
    const days = ['2024-06-04', '2024-07-04'], sales = sold.map((s, i) => sale(s, days[i]!)), [buy] = buys([10, 100]);
    const saved = importFile(EMPTY, FILES['XTB efectivo']!.csv([buy!, ...sales])).cartera, [head, ...tail] = FILES['XTB cerradas']!.csv([buy!, sales[0]!]).split('\n');
    const at = (iso: string) => dmy(iso).replaceAll('-', '.'), rows = sold.map((s, i) => `${i + 1},ASML.NL,BUY,${s},${at(buy!.date)} 14:21:03,100,${at(days[i]!)} 14:21:03,${SELL.price},x,x,${s * 100},${n(s * SELL.price, 2)},0,0,0,0,0,0,1,`);
    const closedFile = [head, ...rows, tail.at(-1)].join('\n');
    expect(tally(importFile(saved, closedFile))).toBe(expected);
    // Movida de bróker, lo mismo o, sin bastantes para saberlo, se pregunta; nunca entra callada.
    expect(importFile(moved(saved), closedFile).entra).toBe(0);
    // Al revés falta lo que sigue abierto: se pregunta, porque ni sobra ni está entera.
    const back = importFile(importFile(EMPTY, closedFile).cartera, FILES['XTB efectivo']!.csv([buy!, ...sales]));
    expect(tally(back)).toBe(sold.reduce((a, b) => a + b, 0) === 10 ? '0/3/0' : `0/${sold.length}/1`);
  });
});

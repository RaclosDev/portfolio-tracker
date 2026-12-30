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
      // Los dos de eToro llaman distinto al valor: corregido, ya no hay con qué reconocerlo.
      corregida: a.startsWith('eToro') ? { ...count, entra: trades, repetida: 0 } : { entra: 0, repetida: all.length - trades, pregunta: trades } });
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

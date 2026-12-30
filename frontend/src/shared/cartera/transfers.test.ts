import { describe, expect, it } from 'vitest';
import { brokerShares, computeLedger, pickPositions } from './ledger.ts';
import { computePortfolioHistory } from './history.ts';
import { instrumentInputSchema, operationInputSchema, type Operation, type OperationInput } from './schemas.ts';
import { valueCartera } from './view.ts';
import { detectImportColumns, discoverImportInstruments, importOptionsSchema, previewImport } from './import.ts';
import type { Quote } from '../types.ts';

const ops = (inputs: OperationInput[]): Operation[] => inputs.map((input, index) => ({ id: index + 1, ...operationInputSchema.parse(input) }));
// El diferimiento solo vale entre fondos de inversión: se declaran como tales.
const fund = (ticker: string) => ({ ticker, symbol: ticker, isin: null, kind: 'FUND' as const });
const ledgerOf = (operations: Operation[]) => computeLedger(operations, [fund('A'), fund('B')]);
const movements: OperationInput[] = [
  { date: '2020-01-01', ticker: 'A', type: 'buy', shares: 10, amountEur: 100 },
  { date: '2021-01-01', ticker: 'A', type: 'buy', shares: 10, amountEur: 200 },
  { date: '2022-01-01', ticker: 'B', type: 'buy', shares: 5, amountEur: 150 },
  { date: '2024-01-01', ticker: 'A', type: 'transfer_out', shares: 15, amountEur: 450, transferRef: 'A-B' },
  { date: '2024-01-02', ticker: 'B', type: 'transfer_in', shares: 9, amountEur: 450, transferRef: 'A-B' },
];

describe('traspasos de fondos con diferimiento', () => {
  it('traslada coste y antigüedad por FIFO sin venta, ingresos ni aportaciones nuevas', () => {
    const ledger = ledgerOf(ops(movements));
    expect(ledger.issues).toEqual([]);
    expect(ledger.sales).toEqual([]);
    expect(ledger.income).toEqual([]);
    expect(ledger.cashFlows.map(f => f.amount)).toEqual([-100, -200, -150]);
    expect(ledger.byTicker.get('A')).toMatchObject({ shares: 5, costEur: 100, taxCostEur: 100 });
    expect(ledger.byTicker.get('B')!.openLots.map(l => [l.date, l.shares, l.costEur])).toEqual([
      ['2020-01-01', 6, 100], ['2021-01-01', 3, 100], ['2022-01-01', 5, 150],
    ]);
    const sold = ledgerOf(ops([...movements, { date: '2024-03-01', ticker: 'B', type: 'sell', shares: 7, amountEur: 350 }]));
    expect(sold.sales[0]!.taxCostEur).toBeCloseTo(100 + 100 / 3);
    expect(sold.sales[0]!.matches.map(m => m.buyDate)).toEqual(['2020-01-01', '2021-01-01']);
  });

  it('conserva el dinero en tránsito y la TIR solo usa flujos externos', () => {
    const ledger = ledgerOf(ops(movements.slice(0, 4)));
    expect(ledger).toMatchObject({ inTransitEur: 450, inTransitCostEur: 200 });
    const full = ops([
      { date: '2023-01-01', ticker: 'A', type: 'buy', shares: 10, amountEur: 100 },
      { date: '2024-01-01', ticker: 'A', type: 'transfer_out', shares: 10, amountEur: 110, transferRef: 'total' },
    ]);
    const valuation = valueCartera({ ledger: ledgerOf(full), instruments: [], quotes: {}, fx: {}, today: '2024-01-01' });
    expect(valuation.summary).toMatchObject({ valueEur: 110, costEur: 100, totalEur: 10, boughtEur: 100 });
    expect(valuation.summary.xirr).toBeCloseTo(0.1, 6);
    expect(valuation.open).toHaveLength(0);
  });

  it('el % del total cuenta el coste recibido por traspaso, y el dinero del traspaso una sola vez', () => {
    // Fondo A comprado por 10.000 €, traspasado a B cuando valía 12.000 €; 100 € más comprados en B; hoy vale 12.705 €.
    const operations = ops([
      { date: '2020-01-01', ticker: 'A', type: 'buy', shares: 100, amountEur: 10_000 },
      { date: '2024-01-01', ticker: 'A', type: 'transfer_out', shares: 100, amountEur: 12_000, transferRef: 'A-B' },
      { date: '2024-01-02', ticker: 'B', type: 'transfer_in', shares: 60, amountEur: 12_000, transferRef: 'A-B' },
      { date: '2024-02-01', ticker: 'B', type: 'buy', shares: 0.5, amountEur: 100 },
    ]);
    const ledger = ledgerOf(operations);
    const [a, b] = [ledger.byTicker.get('A')!, ledger.byTicker.get('B')!];
    // «Comprado» sigue siendo lo comprado en cada fondo; la base del % sigue al coste que se llevó el traspaso.
    expect([a.boughtEur, a.investedEur]).toEqual([10_000, 0]);
    expect([b.boughtEur, b.investedEur]).toEqual([100, 10_100]);
    expect(a.investedEur + b.investedEur).toBe(a.boughtEur + b.boughtEur);
    const instruments = ['A', 'B'].map((ticker) => instrumentInputSchema.parse({ ticker, symbol: ticker }));
    const quote = { symbol: 'B', price: 210, currency: 'EUR' } as Quote;
    const valuation = valueCartera({ ledger, instruments, quotes: { B: quote }, fx: {}, today: '2024-03-01' });
    const row = valuation.open[0]!;
    expect(row).toMatchObject({ ticker: 'B', valueEur: 12_705, historicEur: 2_605 });
    // 2.605 € sobre 10.100 €: 25,8 % (antes, sobre los 100 € comprados en B: 2.605 %).
    expect(row.historicPct).toBeCloseTo(0.2579, 4);
    // El fondo de origen, ya vacío, no tiene base: sin porcentaje, no un 0 % sobre un dinero que ya no está en él.
    expect(valuation.closed[0]).toMatchObject({ ticker: 'A', totalEur: 0, totalPct: null });
    expect(valuation.summary.boughtEur).toBe(10_100);
  });

  it('un traspaso parcial reparte la base entre el fondo de origen y el de destino', () => {
    const ledger = ledgerOf(ops(movements));
    // A: 300 € comprados, salen lotes con 200 € de coste; B: 150 € comprados más esos 200 €.
    expect(ledger.byTicker.get('A')).toMatchObject({ boughtEur: 300, investedEur: 100, costEur: 100 });
    expect(ledger.byTicker.get('B')).toMatchObject({ boughtEur: 150, investedEur: 350, costEur: 350 });
    // Con el traspaso todavía en camino, el coste que salió no está en ningún fondo (va en `inTransitCostEur`).
    const inTransit = ledgerOf(ops(movements.slice(0, 4)));
    expect(inTransit.byTicker.get('A')!.investedEur + inTransit.byTicker.get('B')!.investedEur + inTransit.inTransitCostEur).toBe(450);
  });

  it('al quedarse con un solo fondo, su posición es la misma y el traspaso cuenta como compra o venta en la TIR', () => {
    const operations = ops(movements);
    const full = ledgerOf(operations);
    const only = (ticker: string) => pickPositions(full, operations, (t) => t.ticker === ticker);
    expect(only('B').ledger.byTicker.get('B')).toBe(full.byTicker.get('B'));
    expect(only('B').ledger.byTicker.has('A')).toBe(false);
    expect(only('B').ledger.cashFlows.map((f) => f.amount)).toEqual([-150, -450]);
    expect(only('A').ledger.cashFlows.map((f) => f.amount)).toEqual([-100, -200, 450]);
    expect(only('A').operations).toHaveLength(3);
    expect(pickPositions(full, operations, () => true).ledger.cashFlows).toEqual(full.cashFlows);
    // Aún en camino: sigue con el fondo del que salió y no es una venta.
    const pending = ops(movements.slice(0, 4));
    const left = pickPositions(ledgerOf(pending), pending, (t) => t.ticker === 'A').ledger;
    expect(left).toMatchObject({ inTransitEur: 450, inTransitCostEur: 200 });
    expect(left.cashFlows.map((f) => f.amount)).toEqual([-100, -200]);
    expect(pickPositions(ledgerOf(pending), pending, (t) => t.ticker === 'B').ledger.inTransitEur).toBe(0);
  });

  it('el mismo ISIN en dos bolsas sale entero al filtrar por una', () => {
    const operations = ops([
      { date: '2024-01-01', ticker: 'V.DE', type: 'buy', shares: 10, amountEur: 1000 },
      { date: '2024-02-01', ticker: 'V.MI', type: 'buy', shares: 5, amountEur: 600 },
    ]);
    const full = computeLedger(operations, ['V.DE', 'V.MI'].map((ticker) => ({ ticker, symbol: ticker, isin: 'IE00BK5BQT80' })));
    const picked = pickPositions(full, operations, (t) => t.members.includes('V.MI'));
    expect(picked.ledger.tickers).toMatchObject([{ shares: 15, costEur: 1600 }]);
    expect(picked.operations).toHaveLength(2);
  });

  it('vendido desde otro bróker, el reparto suma lo que se tiene', () => {
    const t = ledgerOf(ops([
      { date: '2024-01-01', ticker: 'A', type: 'buy', shares: 100, amountEur: 1000, broker: 'ING' },
      { date: '2024-02-01', ticker: 'A', type: 'sell', shares: 50, amountEur: 500, broker: 'MyInvestor' },
    ])).byTicker.get('A')!;
    expect(brokerShares(t)).toEqual([['ING', 50]]);
    expect(brokerShares({ shares: 30, sharesByBroker: { ING: 10, Otro: 20 } })).toEqual([['ING', 10], ['Otro', 20]]);
  });

  it('rechaza referencias ausentes, duplicadas, cantidades imposibles y parejas incompatibles', () => {
    expect(operationInputSchema.safeParse({ ...movements[3], transferRef: null }).success).toBe(false);
    const valid = ops(movements);
    expect(ledgerOf([valid[4]!]).issues).toHaveLength(1);
    expect(ledgerOf([...valid, { ...valid[4]!, id: 20 }]).issues).toHaveLength(1);
    expect(ledgerOf(ops([...movements.slice(0, 4), { ...movements[4]!, amountEur: 451 }])).issues).toHaveLength(1);
    expect(ledgerOf(ops([...movements.slice(0, 3), { ...movements[3]!, shares: 21 }])).issues).toHaveLength(1);
    expect(ledgerOf(ops([...movements.slice(0, 4), { ...movements[4]!, ticker: 'A' }])).issues).toHaveLength(1);
    expect(ledgerOf(ops([...movements, { ...movements[3]!, date: '2025-01-01', shares: 1 }])).issues).toHaveLength(1);
  });

  it('no admite el traspaso sin tributar de ETF, acciones ni entre un fondo y un ETF', () => {
    const kinds = (a: 'ETF' | 'EQUITY' | 'FUND', b: 'ETF' | 'EQUITY' | 'FUND') => computeLedger(ops(movements), [
      { ticker: 'A', symbol: 'A', isin: null, kind: a }, { ticker: 'B', symbol: 'B', isin: null, kind: b }]);
    expect(kinds('FUND', 'FUND').issues).toEqual([]);
    for (const [a, b] of [['ETF', 'ETF'], ['EQUITY', 'EQUITY'], ['FUND', 'ETF'], ['ETF', 'FUND'], ['FUND', 'EQUITY']] as const) {
      const issues = kinds(a, b).issues;
      expect(issues.length, `${a} → ${b}`).toBeGreaterThan(0);
      expect(issues[0]!.message).toMatch(/fondos de inversión/);
    }
    // La salida rechazada no mueve lotes: el ETF sigue con sus participaciones.
    expect(kinds('ETF', 'FUND').byTicker.get('A')!.shares).toBe(20);
  });

  it('no crea caídas o aportaciones ficticias entre la salida y la entrada en el histórico', () => {
    const operations = ops([
      { date: '2024-01-01', ticker: 'A', type: 'buy', shares: 10, amountEur: 100 },
      { date: '2024-01-02', ticker: 'A', type: 'transfer_out', shares: 10, amountEur: 120, transferRef: 'hist' },
      { date: '2024-01-03', ticker: 'B', type: 'transfer_in', shares: 6, amountEur: 120, transferRef: 'hist' },
    ]);
    const result = computePortfolioHistory({ operations, from: '2024-01-01', to: '2024-01-03', fx: {},
      instruments: ['A', 'B'].map(ticker => instrumentInputSchema.parse({ ticker, symbol: ticker })),
      prices: { A: { currency: 'EUR', points: [{ t: '2024-01-01', c: 12 }] }, B: { currency: 'EUR', points: [{ t: '2024-01-03', c: 20 }] } },
    });
    expect(result.map(p => p.valueEur)).toEqual([120, 120, 120]);
    expect(result.map(p => p.resultEur)).toEqual([20, 20, 20]);
    expect(result[2]).toMatchObject({ purchasesEur: 100, salesEur: 0, incomeEur: 0 });
  });

  it('reconoce ambos apuntes y su referencia al importar el extracto', () => {
    const header = ['Fecha', 'Ticker', 'Tipo', 'Participaciones', 'Precio', 'Importe', 'Referencia del traspaso'];
    const rows = [header, ['2024-01-01', 'A', 'Traspaso de salida', 10, 12, 120, 'par'], ['2024-01-02', 'B', 'Traspaso entrada', 6, 20, 120, 'par']];
    const options = importOptionsSchema.parse({ columns: detectImportColumns(header), amountCurrency: 'EUR' });
    const parsed = previewImport(rows, 0, options, discoverImportInstruments(rows.slice(1), options, []));
    expect(parsed.map(p => p.errors)).toEqual([[], []]);
    expect(parsed.map(p => [p.operation?.type, p.operation?.transferRef, p.operation?.amountEur])).toEqual([
      ['transfer_out', 'par', 120], ['transfer_in', 'par', 120],
    ]);
  });
});

it('un traspaso dice que es un fondo, si no consta que sea otra cosa (474)', () => {
  const plain = (ticker: string, x = {}) => ({ ticker, symbol: ticker, isin: null, name: 'VANGUARD GLOBAL STOCK', ...x });
  const issues = (a: object, b: object) => computeLedger(ops(movements), [plain('A', a), plain('B', b)]).issues.length;
  expect(issues({}, {})).toBe(0);
  expect(computeLedger(ops(movements), [plain('A'), plain('B')]).byTicker.get('A')!.kind).toBe('FUND');
  expect(computeLedger(ops(movements)).issues).toEqual([]);
  for (const known of [{ kind: 'EQUITY' }, { kind: 'ETF' }, { kind: 'EQUITY', kindSource: 'quote' }, { name: 'ISHARES CORE ETF' }]) {
    expect(issues(known, {})).toBeGreaterThan(0);
    expect(issues({}, known)).toBeGreaterThan(0);
  }
});

import { describe, expect, it } from 'vitest';
import { plannedShares } from '../calc.ts';
import { computeLedger } from './ledger.ts';
import { readCash, readTargets, recreatedInCash, splitContribution, targetRows, wealthByBroker, type CashBalances } from './plan.ts';
import { operationInputSchema, type Operation, type OperationInput } from './schemas.ts';
import type { HoldingRow } from './view.ts';

const ops = (inputs: OperationInput[]): Operation[] => inputs.map((o, i) => ({ id: i + 1, ...operationInputSchema.parse(o) }));
const today = '2026-12-22';
const holding = (ticker: string, valueEur: number, price: number | null = null, kind?: string): HoldingRow =>
  ({ ticker, name: ticker, valueEur, price, fxRate: 1, instrument: { ticker, symbol: `${ticker}.MC`, kind }, ledger: { shares: 10, members: [ticker], sharesByBroker: { ING: 4, Otro: 6 } } }) as unknown as HoldingRow;

describe('efectivo por bróker', () => {
  const base: OperationInput[] = [{ date: '2026-01-10', ticker: 'X', type: 'buy', shares: 10, amountEur: 1000, broker: 'ING' }];
  const wealth = (more: OperationInput[], cash: CashBalances) => {
    const operations = ops([...base, ...more]);
    return wealthByBroker({ open: [holding('X', 1500)], operations, ledger: computeLedger(operations, []), cash, today });
  };
  const cash = { ING: { eur: 500, date: '2026-12-01', lastOpId: 1 } };

  it('reparte los valores por bróker y no inventa el efectivo que no se ha dicho', () => {
    expect(wealth([], cash)).toEqual([
      { broker: 'ING', stocksEur: 600, cashEur: 500, movedEur: 0, since: '2026-12-01' },
      { broker: 'Otro', stocksEur: 900, cashEur: null, movedEur: 0, since: null },
    ].sort((a, b) => b.stocksEur! + (b.cashEur ?? 0) - a.stocksEur! - (a.cashEur ?? 0)));
  });

  it('si falta un precio, el valor de ese bróker no se sabe, pero su fila sigue', () => {
    const operations = ops(base);
    const only = { ...holding('Y', 0), valueEur: null, ledger: { shares: 5, members: ['Y'], sharesByBroker: { ING: 5 } } } as unknown as HoldingRow;
    const alone = { ...only, ledger: { ...only.ledger, sharesByBroker: { Nuevo: 5 } } } as HoldingRow;
    const rows = wealthByBroker({ open: [holding('X', 1500), only, alone], operations, ledger: computeLedger(operations, []), cash: {}, today });
    expect(rows.map((r) => [r.broker, r.stocksEur])).toEqual([['Otro', 900], ['ING', null], ['Nuevo', null]]);
  });

  it('las operaciones posteriores mueven el saldo: compras, ventas y dividendos netos', () => {
    const r = wealth([
      { date: '2026-12-05', ticker: 'X', type: 'buy', shares: 1, amountEur: 100, broker: 'ING' },
      { date: '2026-12-06', ticker: 'X', type: 'sell', shares: 2, amountEur: 300, broker: 'ING' },
      { date: '2026-12-07', ticker: 'X', type: 'dividend', amountEur: 100, withholdingEs: 19, withholdingForeign: 15, broker: 'ING' },
      { date: '2026-12-08', ticker: 'X', type: 'buy', shares: 1, amountEur: 100, broker: 'Otro' },
    ], cash);
    expect(r.find((w) => w.broker === 'ING')).toMatchObject({ movedEur: 266, cashEur: 766 });
  });

  it('borrar y recuperar una operación que ya estaba en el saldo no vuelve a restarla', () => {
    const included: CashBalances = { ING: { eur: 500, date: '2026-12-01', lastOpId: 2 } };
    const bought: OperationInput = { date: '2026-12-05', ticker: 'X', type: 'buy', shares: 1, amountEur: 100, broker: 'ING' };
    const next = recreatedInCash(included, { id: 2, broker: 'ING', date: '2026-12-05' }, 3)!;
    // La 3 es la recuperada; la 2 ya no existe.
    expect(wealth([{ ...bought, broker: 'Otro' }, bought], readCash(next)).find((w) => w.broker === 'ING')).toMatchObject({ cashEur: 500 });
    // Una posterior al saldo se vuelve a contar, y otra vez borrada y recuperada sigue dentro.
    expect(recreatedInCash(included, { id: 5, broker: 'ING', date: '2026-12-05' }, 6)).toBeNull();
    expect(recreatedInCash(next, { id: 3, broker: 'ING', date: '2026-12-05' }, 9)!.ING!.included).toEqual([9]);
  });

  it('importar operaciones antiguas o apuntar una futura no mueve el saldo de hoy', () => {
    const r = wealth([
      { date: '2026-02-05', ticker: 'X', type: 'buy', shares: 1, amountEur: 100, broker: 'ING' },
      { date: '2026-12-30', ticker: 'X', type: 'buy', shares: 1, amountEur: 100, broker: 'ING' },
    ], cash);
    expect(r.find((w) => w.broker === 'ING')?.cashEur).toBe(500);
  });

  it('descarta lo guardado que no se entiende', () => {
    expect(readCash({ ING: { eur: 5, date: '2026-01-01', lastOpId: 3 }, Mal: { eur: 'x' }, Peor: null })).toEqual({ ING: { eur: 5, date: '2026-01-01', lastOpId: 3 } });
    expect(readCash([1])).toEqual({});
    expect(readTargets([{ ticker: 'A', name: 'A', weight: 0.1 }, { ticker: 'B', name: 'B', weight: 3 }, null])).toHaveLength(1);
  });
});

describe('pesos objetivo', () => {
  const targets = [{ ticker: 'A', name: 'A', weight: 0.5 }, { ticker: 'B', name: 'B', weight: 0.3 }, { ticker: 'nuevo', name: 'Nuevo', weight: 0.2 }];
  const rows = (a: number, b: number, total = a + b) => targetRows(targets, [holding('A', a, 10), holding('B', b, 7)], total);

  it('mide lo que falta o sobra', () => {
    expect(rows(700, 300).map((r) => [r.actual, r.gapEur])).toEqual([[0.7, 200], [0.3, 0], [0, -200]]);
  });

  it('un objetivo escrito antes de comprar se une a la posición al tenerla', () => {
    expect(targetRows([{ ticker: 'santandér', name: 'x', weight: 0.1 }], [{ ...holding('SAN', 100), name: 'Santander' }], 100)[0]!.row?.ticker).toBe('SAN');
    // «SAN» puede ser Santander o Sanofi: sin la bolsa no se adivina.
    expect(targetRows([{ ticker: 'san', name: 'x', weight: 0.1 }], [holding('SAN.PA', 100)], 100)[0]!.row).toBeNull();
  });

  it('vale el nombre corto, el que enseñan los botones, si solo hay uno', () => {
    const named = (ticker: string, name: string) => ({ ...holding(ticker, 100), name });
    const find = (text: string, open: HoldingRow[]) => targetRows([{ ticker: text, name: text, weight: 0.1 }], open, 100)[0]!.row?.ticker;
    expect(find('apple', [named('AAPL', 'Apple Inc.'), named('MSFT', 'Microsoft Corp.')])).toBe('AAPL');
    expect(find('Acme', [named('ACM', 'Acme, S.A.'), named('ACN', 'Acme NV')])).toBeUndefined();
    expect(find('Coca-Cola', [named('KO', 'The Coca-Cola Company'), named('CCEP', 'Coca-Cola Europacific Partners plc')])).toBe('KO');
  });

  it('vale una palabra del nombre si solo hay una posición con ella, y no cuenta la misma dos veces', () => {
    const named = (ticker: string, name: string) => ({ ...holding(ticker, 100), name });
    const san = named('SAN', 'Banco Santander, S.A.');
    const find = (texts: string[], open: HoldingRow[]) => targetRows(texts.map((t) => ({ ticker: t, name: t, weight: 0.1 })), open, 100).map((r) => r.row?.ticker);
    expect(find(['santander'], [san, named('BP', 'BP p.l.c.')])).toEqual(['SAN']);
    expect(find(['Santander'], [san, named('SCF', 'Santander Consumer')])).toEqual([undefined]);
    // Palabras enteras, no trozos ni la forma jurídica.
    expect(find(['Sant', 'Banco Santander Chile', 'de'], [san, named('BDS', 'Banco de Sabadell')])).toEqual([undefined, undefined, undefined]);
    // El que ya se reconocía se queda con la posición, vaya antes o después.
    expect(find(['Santander', 'SAN'], [san])).toEqual([undefined, 'SAN']);
    expect(find(['Santander', 'banco'], [san])).toEqual(['SAN', undefined]);
    // El ticker de un valor ya vendido no es una palabra del nombre de otro.
    expect(targetRows([{ ticker: 'GOLD', name: 'Barrick', weight: 0.1 }], [named('PHAU', 'WisdomTree Gold')], 100)[0]!.row).toBeNull();
  });

  it('con dinero de sobra para todos llega justo a los objetivos', () => {
    const { parts, leftEur } = splitContribution(rows(500, 300), 800, 200);
    expect(parts.map((p) => p.eur)).toEqual([0, 0, 200]);
    expect(leftEur).toBe(0);
  });

  it('si no llega para todos, empareja los que van más retrasados y no vende', () => {
    const { parts } = splitContribution(rows(900, 100), 1000, 100);
    // B (100 de 30 %) y el nuevo (0 de 20 %) hasta el mismo nivel: 0,3·400 y 0,2·400.
    expect(parts.map((p) => p.eur)).toEqual([0, 20, 80]);
    expect(parts[1]!.shares).toBe(2);
    expect(parts[2]!.shares).toBeNull();
  });

  it('el peso de después es el de las acciones enteras que se compran, no el del dinero que les tocaba', () => {
    const two = targetRows([{ ticker: 'A', name: 'A', weight: 0.5 }, { ticker: 'B', name: 'B', weight: 0.5 }], [holding('A', 500, 60), holding('B', 500, 400)], 1000);
    const { parts } = splitContribution(two, 1000, 200);
    // 100 € para cada uno: una acción de A (60 €) y ninguna de B.
    expect(parts.map((p) => [p.shares, p.cost])).toEqual([[1, 60], [0, 0]]);
    expect(parts[0]!.after).toBeCloseTo(560 / 1060);
    expect(parts[1]!.after).toBeCloseTo(500 / 1060);
  });

  it('en cripto propone la fracción, como la compra prevista de Vigilar, y no se pasa del dinero', () => {
    const btc = { ...holding('BTC-EUR', 500, 75_000, 'OTHER'), quote: { quoteType: 'CRYPTOCURRENCY' } } as unknown as HoldingRow;
    const [row] = targetRows([{ ticker: 'BTC-EUR', name: 'Bitcoin', weight: 0.9 }], [btc], 1000);
    const { parts: [p] } = splitContribution([row!], 1000, 200);
    expect(p).toMatchObject({ eur: 200, shares: 0.00266666, cost: 200 });
    expect(p!.shares).toBe(plannedShares(200 / 75_000, 'CRYPTOCURRENCY'));
    expect(p!.after).toBeCloseTo(700 / 1200);
  });

  it('si los objetivos no suman el 100 %, dice lo que queda sin destino', () => {
    const only = targetRows([{ ticker: 'A', name: 'A', weight: 0.1 }], [holding('A', 50, 10)], 1000);
    expect(splitContribution(only, 1000, 1000)).toMatchObject({ leftEur: 850, parts: [{ eur: 150, shares: 15, after: 0.1 }] });
  });
});

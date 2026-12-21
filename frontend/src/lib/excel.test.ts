import { computeMetrics, DEFAULT_SETTINGS, itemInputSchema, type Item, type Operation, type Quote, type WatchlistView } from '@/shared';
import { describe, expect, it } from 'vitest';
import { registroSheet, watchlistSheet } from './excel.ts';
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

describe('watchlistSheet', () => {
  const item = (o: Partial<Item>): Item => ({
    ...itemInputSchema.parse({ listId: 1, symbol: 'SAN.MC' }), id: 1, createdAt: '', updatedAt: '', ...o,
  } as Item);
  const roundTrip = (items: Item[]) => {
    const quote = { price: 11, currency: 'EUR' } as Quote;
    const view = {
      settings: DEFAULT_SETTINGS,
      rows: items.map((i) => ({
        item: i, quote, targets: null,
        metrics: computeMetrics({ item: i, quote, targets: null, fxRate: 1, settings: DEFAULT_SETTINGS, today: '2026-12-21' }),
      })),
    } as unknown as WatchlistView;
    const { data } = watchlistSheet(view, 'Lista') as unknown as { data: ({ value?: Cell } | null)[][] };
    return parseTable(data.map((r) => r.map((c) => c?.value)))!.rows;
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

  it('sin venta no aparecen precios ni órdenes que no había, y solo con venta tampoco se inventa una compra', () => {
    const [none, onlySell] = roundTrip([item({ buyPrices: [10] }), item({ symbol: 'IBE.MC', sellPrices: [20] })]);
    expect(none).toMatchObject({ buyPrices: [10], orderActive: false, sellOrderActive: false });
    expect(none!.sellPrices).toBeUndefined();
    expect(onlySell).toMatchObject({ sellPrices: [20], orderActive: false, sellOrderActive: false });
    expect(onlySell!.buyPrices).toBeUndefined();
  });
});

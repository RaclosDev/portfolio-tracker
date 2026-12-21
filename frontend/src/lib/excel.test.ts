import type { Operation } from '@/shared';
import { describe, expect, it } from 'vitest';
import { registroSheet } from './excel.ts';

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

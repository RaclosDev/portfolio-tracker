import { describe, expect, it } from 'vitest';
import { OPERATION_TYPES, type Operation, type OperationInput, type OperationType } from '@/shared';
import { shownOnly } from './shownOnly.ts';

/** Todo escrito, como si se hubiera pasado por todos los tipos antes de guardar. */
const full = (type: OperationType) => ({
  date: '2026-01-10', ticker: 'ALFA', type, shares: 10, price: 5, fees: 3, fxRate: 1.1, amountEur: 50, withholdingEs: 2, withholdingForeign: 1,
  splitRatio: 2, broker: 'ING', notes: 'nota', needsReview: true, source: 'manual', sourceRef: null, lotRef: null, dayOrder: 1, transferRef: 'T1',
}) as OperationInput;
const TRADE = ['shares', 'price', 'fees', 'fxRate', 'amountEur'];
const INCOME = ['fees', 'amountEur', 'withholdingEs', 'withholdingForeign'];
/** Lo que enseña cada tipo, además de fecha, valor, bróker, notas, orden y revisión. */
const SHOWN: Record<OperationType, string[]> = {
  buy: TRADE, sell: TRADE, transfer_out: [...TRADE, 'transferRef'], transfer_in: [...TRADE, 'transferRef'],
  dividend: INCOME, rights_sale: INCOME, issue_premium: INCOME, attendance_premium: INCOME, scrip: ['shares'], split: ['splitRatio'],
};
const EMPTY: Record<string, unknown> = {
  shares: null, price: null, fees: 0, fxRate: 1, amountEur: 0, withholdingEs: null, withholdingForeign: null, splitRatio: null, transferRef: null,
};

describe('shownOnly: no se guarda lo que el tipo no enseña', () => {
  it.each(OPERATION_TYPES)('%s', (type) => {
    const data = full(type);
    const hidden = Object.fromEntries(Object.entries(EMPTY).filter(([k]) => !SHOWN[type].includes(k)));
    expect(shownOnly(data, false)).toEqual({ ...data, ...hidden });
  });
  it('la retención de una venta, solo en un fondo', () => {
    expect(shownOnly(full('sell'), true).withholdingEs).toBe(2);
    expect(shownOnly(full('buy'), true).withholdingEs).toBeNull();
  });
  it('la comisión de un scrip ya guardado sigue al corregir otra cosa', () => {
    const saved = { ...full('scrip'), id: 1, fees: 4, fxRate: 1.2 } as Operation;
    expect(shownOnly(full('scrip'), false, saved)).toMatchObject({ fees: 4, fxRate: 1.2 });
    expect(shownOnly(full('split'), false, saved)).toMatchObject({ fees: 0, fxRate: 1 });
  });
});

import { describe, expect, it } from 'vitest';
import { isIncome, OPERATION_TYPES, type Operation, type OperationInput, type OperationType } from '@/shared';
import { feesInEuros, shownOnly } from './shownOnly.ts';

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

/** Lo que hay guardado, con otras cifras en todos los campos. */
const SAVED: Record<string, unknown> = { shares: 8, price: 2.75, fees: 4, fxRate: 1.25, amountEur: 20, withholdingEs: 3, withholdingForeign: 2.5, splitRatio: 3, transferRef: 'T9' };
const saved = (type: OperationType) => ({ ...full(type), ...SAVED, id: 1 }) as Operation;

describe('shownOnly: cada tipo por cada campo', () => {
  const other = (type: OperationType) => OPERATION_TYPES.find((t) => t !== type && isIncome(t) === isIncome(type))!;
  const rows = OPERATION_TYPES.flatMap((type) => Object.keys(EMPTY).map((field) => [type, field, SHOWN[type].includes(field)] as const));
  it.each(rows)('%s · %s (a la vista: %s)', (type, field, shown) => {
    const data = full(type), of = (o?: Operation) => shownOnly(data, false, o)[field as keyof OperationInput];
    const typed = data[field as keyof OperationInput];
    expect(of(), 'alta').toBe(shown ? typed : EMPTY[field]);
    // Un cobro guarda la comisión en la divisa de su cambio: 3 € a 1,25.
    expect(of(saved(type)), 'sin cambiar de tipo').toBe(!shown ? SAVED[field] : isIncome(type) && field === 'fees' ? 3.75 : typed);
    expect(of(saved(other(type))), 'cambiando de tipo').toBe(shown ? typed : EMPTY[field]);
  });
  it('un cobro en su divisa vuelve igual si no se toca su comisión', () => {
    const o = { ...saved('dividend'), fees: 1.1, fxRate: 1.17 };
    expect(shownOnly({ ...o, fees: feesInEuros(o), fxRate: 1, shares: null, price: null, notes: 'otra' }, false, o)).toEqual({ ...o, notes: 'otra' });
  });
  it('la retención de una venta, solo en un fondo', () => {
    expect(shownOnly(full('sell'), true).withholdingEs).toBe(2);
    expect(shownOnly(full('buy'), true).withholdingEs).toBeNull();
  });
});

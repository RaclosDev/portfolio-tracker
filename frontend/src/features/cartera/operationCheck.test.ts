import { describe, expect, it } from 'vitest';
import { checkOperation, type OperationDraftCheck } from './operationCheck.ts';

const ok: OperationDraftCheck = {
  type: 'buy',
  ticker: 'SAN',
  shares: '10',
  price: '4,5',
  fees: '',
  ratio: '',
  currency: 'EUR',
  quoteVerified: true,
  withoutQuote: false,
  fx: 1,
  dayOrder: '',
};
const check = (patch: Partial<OperationDraftCheck>) => checkOperation({ ...ok, ...patch });

describe('checkOperation', () => {
  it('una compra completa no tiene problemas', () => {
    expect(checkOperation(ok)).toBeNull();
  });

  it('un cobro sin importe no se guarda como 0 €; un 0 escrito a propósito, sí', () => {
    const income = (raw: string) => check({ type: 'dividend', shares: '', price: '', amounts: [['op-gross', raw], ['op-wh-es', '']] });
    expect(income('')).toEqual({ field: 'op-gross', message: 'Indica el importe.' });
    expect(income('12,5')).toBeNull();
    expect(income('0')).toBeNull();
  });

  it('cada tipo pide lo suyo: vacío no se guarda como 0 €, y el 0 escrito solo vale en una venta o un cobro', () => {
    const empty = (type: OperationDraftCheck['type'], raw: string) => check({ type, price: '', ratio: '2', transferRef: 'T1', amounts: [[['dividend', 'attendance_premium', 'issue_premium', 'rights_sale'].includes(type) ? 'op-gross' : 'op-amount', raw]] })?.field ?? null;
    const table: Record<OperationDraftCheck['type'], [vacio: string | null, cero: string | null]> = {
      buy: ['op-amount', 'op-amount'], sell: ['op-amount', null], transfer_out: ['op-amount', 'op-amount'], transfer_in: ['op-amount', 'op-amount'],
      dividend: ['op-gross', null], attendance_premium: ['op-gross', null], issue_premium: ['op-gross', null], rights_sale: ['op-gross', null],
      scrip: [null, null], split: [null, null],
    };
    for (const [type, [vacio, cero]] of Object.entries(table)) {
      expect([type, empty(type as OperationDraftCheck['type'], ' '), empty(type as OperationDraftCheck['type'], '0')]).toEqual([type, vacio, cero]);
    }
    expect(check({ type: 'scrip', shares: '' })?.field).toBe('op-shares');
    expect(check({ type: 'transfer_out', transferRef: ' ', amounts: [['op-amount', '9']] })?.field).toBe('op-transfer-ref');
    // Sin cambio no se propone el total: se pide el cambio.
    expect(check({ type: 'sell', currency: 'USD', fx: null, amounts: [['op-amount', '']] })?.field).toBe('op-fx');
  });

  it('un 0 escrito en una compra dice que es el 0, no que falte', () => {
    expect(check({ price: '0', amounts: [['op-amount', '0,00']] })?.message).toBe('No puede ser 0 €. Si fueron gratis, elige «Scrip»');
    expect(check({ price: '', amounts: [['op-amount', '']] })?.message).toBe('Indica el importe total en euros');
  });

  it('sin valor, el error va al buscador', () => {
    expect(check({ ticker: '' })?.field).toBe('op-symbol');
  });

  it('cada cifra mal escrita señala su propio campo', () => {
    expect(check({ shares: '1O' })).toEqual({ field: 'op-shares', message: 'No es un número válido.' });
    expect(check({ price: '16,4217,10' })?.field).toBe('op-price');
    expect(check({ fees: 'x' })?.field).toBe('op-fees');
  });

  it('cero, negativo, vacío o desorbitado también se dicen en su campo', () => {
    expect(check({ shares: '-5' })).toEqual({ field: 'op-shares', message: 'Tiene que ser mayor que 0' });
    expect(check({ shares: '' })?.field).toBe('op-shares');
    expect(check({ shares: '99999999999999999999' })).toEqual({ field: 'op-shares', message: 'Demasiado grande' });
    expect(check({ price: '0' })).toBeNull();
    expect(check({ amounts: [['op-amount', 'x']] })?.field).toBe('op-amount');
    expect(check({ type: 'dividend', amounts: [['op-gross', '3'], ['op-wh-es', '-1']] })?.field).toBe('op-wh-es');
    // El servidor tampoco admite un cobro en negativo: se dice antes de enviarlo.
    expect(check({ type: 'dividend', amounts: [['op-gross', '-3']] })).toEqual({ field: 'op-gross', message: 'No puede ser negativo' });
  });

  it('en un cobro las comisiones son las del apartado del cobro', () => {
    expect(check({ type: 'dividend', fees: 'x' })?.field).toBe('op-fees2');
  });

  it('las acciones y el precio de una venta no cuentan en un dividendo', () => {
    expect(check({ type: 'dividend', shares: 'x', price: 'y' })).toBeNull();
  });

  it('split sin proporción válida', () => {
    expect(check({ type: 'split', ratio: '' })?.field).toBe('op-ratio');
    expect(check({ type: 'split', ratio: '1:3' })).toBeNull();
  });

  it('divisa que no son tres letras', () => {
    expect(check({ currency: 'US' })?.field).toBe('op-currency');
  });

  it('sin cotización comprobada ni casilla marcada, el aviso no es de un campo', () => {
    expect(check({ quoteVerified: false })).toEqual({ field: null, message: expect.stringContaining('Comprueba la cotización') });
    expect(check({ quoteVerified: false, withoutQuote: true })).toBeNull();
  });

  it('en divisa extranjera hace falta el cambio', () => {
    expect(check({ currency: 'USD', fx: null })?.field).toBe('op-fx');
    expect(check({ currency: 'USD', fx: 1.08 })).toBeNull();
  });

  it('orden en el día de 1 a 99', () => {
    expect(check({ dayOrder: '0' })?.field).toBe('op-dayorder');
    expect(check({ dayOrder: '12' })).toBeNull();
  });

  it('devuelve el primer problema en el orden en que se ven los campos', () => {
    expect(check({ shares: 'x', currency: 'US', dayOrder: '0' })?.field).toBe('op-shares');
  });
});

import { isIncome, type OperationType } from '@/shared';
import { parseDecimal } from '../../lib/format.ts';
import { MAX_AMOUNT, numberProblem } from '../../lib/numberProblem.ts';
import { splitRatio } from '../../lib/typedNumber.ts';

/** Campos de «Nueva operación» que pueden llevar un error al lado (son los `id` de sus inputs). */
export type OperationField = 'op-symbol' | 'op-date' | 'op-shares' | 'op-price' | 'op-fees' | 'op-fees2' | 'op-ratio' | 'op-currency' | 'op-fx' | 'op-dayorder'
  | 'op-transfer-ref' | 'op-amount' | 'op-gross' | 'op-wh-es' | 'op-wh-f' | 'op-wh-sale';

/** Lo que impide guardar: el mensaje y, si es de un campo concreto, cuál (si no, va abajo, junto a los botones). */
export interface OperationProblem {
  field: OperationField | null;
  message: string;
}

export interface OperationDraftCheck {
  type: OperationType;
  /** Vacía si aún no se ha elegido. */
  date?: string;
  /** Ticker ya en mayúsculas y sin espacios. */
  ticker: string;
  shares: string;
  price: string;
  fees: string;
  ratio: string;
  currency: string;
  quoteVerified: boolean;
  withoutQuote: boolean;
  /** Al corregir una operación sin cambiar de valor, la cotización no pinta nada. */
  needsQuote?: boolean;
  /** Cambio que se usará (escrito o propuesto); null si no hay ninguno. Solo cuenta en divisa extranjera. */
  fx: number | null;
  dayOrder: string;
  /** Referencia del traspaso; solo cuenta en un traspaso. */
  transferRef?: string;
  /** Los importes en euros que se ven, con el campo de cada uno. */
  amounts?: [OperationField, string][];
}

/**
 * El importe que no puede faltar en cada tipo (si falta, se guardaría como 0 €) y si puede ser 0: una venta sin valor o un
 * cobro de 0 €, sí, escritos a propósito. Un scrip y un split no llevan importe; las comisiones y las retenciones, sí
 * pueden quedar vacías.
 */
const REQUIRED: Partial<Record<OperationType, { field: OperationField; zero: boolean; message: string }>> = {
  buy: { field: 'op-amount', zero: false, message: 'Indica el importe total en euros' },
  sell: { field: 'op-amount', zero: true, message: 'Indica el importe total en euros' },
  transfer_out: { field: 'op-amount', zero: false, message: 'Indica el importe traspasado' },
  transfer_in: { field: 'op-amount', zero: false, message: 'Indica el importe traspasado' },
  dividend: { field: 'op-gross', zero: true, message: 'Indica el importe.' },
  attendance_premium: { field: 'op-gross', zero: true, message: 'Indica el importe.' },
  issue_premium: { field: 'op-gross', zero: true, message: 'Indica el importe.' },
  rights_sale: { field: 'op-gross', zero: true, message: 'Indica el importe.' },
};

/**
 * Primer problema del formulario, en el orden en que se ven los campos. Cada cifra con su propio aviso: un
 * «16,4217,10» tecleado detrás del precio que ya había acababa en un error del importe que no decía qué campo estaba mal.
 */
export function checkOperation(d: OperationDraftCheck): OperationProblem | null {
  const trade = d.type === 'buy' || d.type === 'sell' || d.type === 'transfer_out' || d.type === 'transfer_in';
  const withShares = trade || d.type === 'scrip';
  const bad = (raw: string, zero = true) => (raw.trim() && parseDecimal(raw) == null ? 'No es un número válido.' : numberProblem(raw, { zero }));
  const at = (field: OperationField | null, message: string | null | undefined): OperationProblem | null => (message ? { field, message } : null);

  if (!d.ticker) return at('op-symbol', 'Elige un valor de la lista.');
  if (d.date === '') return at('op-date', 'Elige la fecha.');
  const badNumber =
    (withShares && at('op-shares', bad(d.shares, false))) ||
    (withShares && at('op-shares', d.shares.trim() ? null : 'Indica cuántas')) ||
    (trade && at('op-price', bad(d.price))) ||
    at(isIncome(d.type) ? 'op-fees2' : 'op-fees', bad(d.fees)) ||
    d.amounts?.map(([field, raw]) => at(field, numberProblem(raw, { zero: true, money: true, max: MAX_AMOUNT }))).find(Boolean);
  if (badNumber) return badNumber;
  if (d.type === 'split') {
    const ratio = splitRatio(d.ratio);
    if (ratio.value == null) return at('op-ratio', `Proporción del split: ${ratio.error ?? 'escribe acciones nuevas por cada antigua (2, 0,5 o 1:3).'}`);
  }
  if (withShares && !/^[A-Za-z]{3}$/.test(d.currency)) return at('op-currency', 'Indica la divisa del precio (EUR, USD, GBP…).');
  // No es de un campo: se arregla comprobando la cotización o marcando la casilla de guardar sin ella.
  if (d.needsQuote !== false && !d.quoteVerified && !d.withoutQuote) return at(null, 'Comprueba la cotización o marca que quieres guardar sin precio actualizado.');
  if (trade && d.currency !== 'EUR' && (d.fx == null || d.fx <= 0)) return at('op-fx', `Indica el cambio de la operación: cuántos ${d.currency} equivalían a 1 €.`);
  // Tras el cambio: sin él no se propone el total, y lo que falta es el cambio.
  const required = REQUIRED[d.type];
  const total = required && d.amounts?.find(([field]) => field === required.field)?.[1];
  if (required && total != null) {
    if (!total.trim()) return at(required.field, required.message);
    if (!required.zero && !parseDecimal(total)) return at(required.field, d.type === 'buy' ? 'No puede ser 0 €. Si fueron gratis, elige «Scrip»' : 'No puede ser 0 €');
  }
  if ((d.type === 'transfer_out' || d.type === 'transfer_in') && d.transferRef != null && !d.transferRef.trim()) return at('op-transfer-ref', 'Indica la referencia común del traspaso');
  if (d.dayOrder.trim() && !/^[1-9]\d?$/.test(d.dayOrder.trim())) return at('op-dayorder', 'El orden en el día debe ser un número del 1 al 99.');
  return null;
}

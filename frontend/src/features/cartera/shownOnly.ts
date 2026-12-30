import { cents, isIncome, type Operation, type OperationInput, type OperationType } from '@/shared';

/** Qué datos enseña el formulario en cada tipo de operación. `fundSale`: el reembolso de un fondo lleva retención. */
export function shownFields(type: OperationType, fundSale = false) {
  const income = isIncome(type);
  const transfer = type === 'transfer_out' || type === 'transfer_in';
  const trade = type === 'buy' || type === 'sell' || transfer;
  const withShares = trade || type === 'scrip';
  return {
    trade, transfer, income, withShares,
    shares: withShares, price: trade, fees: trade || income, fxRate: trade, amountEur: trade || income,
    withholdingEs: income || (type === 'sell' && fundSale), withholdingForeign: income, splitRatio: type === 'split', transferRef: transfer,
  };
}

/** Las comisiones de una guardada como se enseñan: las de un cobro, en euros (pueden venir en su divisa, con su cambio). */
export const feesInEuros = (o: Operation) => (isIncome(o.type) && o.fxRate && o.fxRate !== 1 ? cents(o.fees / o.fxRate) : o.fees);

const HIDDEN_VALUE = {
  shares: null, price: null, fees: 0, fxRate: 1, amountEur: 0, withholdingEs: null, withholdingForeign: null, splitRatio: null, transferRef: null,
} satisfies Partial<OperationInput>;

/**
 * Lo escrito en un campo que el tipo elegido ya no enseña no se guarda: una comisión puesta antes de pasar de «Compra» a
 * «Scrip» se quedaba sin verse ni poderse quitar. Lo que ya tuviera la guardada y su tipo no enseña (las acciones y el precio de
 * un cobro importado) sigue mientras no cambie de tipo.
 */
export function shownOnly(data: OperationInput, fundSale: boolean, saved?: Operation | null): OperationInput {
  const shown = shownFields(data.type, fundSale);
  const own = saved?.type === data.type ? saved : null;
  const hidden = Object.fromEntries(Object.entries(HIDDEN_VALUE).filter(([k]) => !shown[k as keyof typeof HIDDEN_VALUE])
    .map(([k, empty]) => [k, own?.[k as keyof typeof HIDDEN_VALUE] ?? empty]));
  // Las comisiones de un cobro se escriben en euros y se guardan en la divisa de su cambio.
  if (own && shown.income && own.fxRate !== 1) hidden.fees = data.fees === feesInEuros(own) ? own.fees : cents((data.fees ?? 0) * own.fxRate);
  return { ...data, ...hidden };
}

import { isIncome, type Operation, type OperationInput, type OperationType } from '@/shared';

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

const HIDDEN_VALUE = {
  shares: null, price: null, fees: 0, fxRate: 1, amountEur: 0, withholdingEs: null, withholdingForeign: null, splitRatio: null, transferRef: null,
} satisfies Partial<OperationInput>;

/**
 * Lo escrito en un campo que el tipo elegido ya no enseña no se guarda: una comisión puesta antes de pasar de «Compra» a
 * «Scrip» se quedaba sin verse ni poderse quitar. La comisión y el cambio que ya tuviera una guardada del mismo tipo siguen.
 */
export function shownOnly(data: OperationInput, fundSale: boolean, saved?: Operation | null): OperationInput {
  const shown = shownFields(data.type, fundSale);
  const own = saved?.type === data.type && !shown.fees ? { fees: saved.fees, fxRate: saved.fxRate } : {};
  const hidden = Object.fromEntries(Object.entries(HIDDEN_VALUE).filter(([k]) => !shown[k as keyof typeof HIDDEN_VALUE]));
  return { ...data, ...hidden, ...own };
}

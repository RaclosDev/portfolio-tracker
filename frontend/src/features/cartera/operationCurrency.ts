import { majorOf, type Instrument, type Operation } from '@/shared';

/**
 * Divisa del precio de una operación: la del valor con el que se apuntó, no la de la cotización que se enseña (puede ser
 * de otra bolsa). La libra y el penique se distinguen por el cambio guardado: 0,86 libras por euro o 86 peniques.
 */
export function operationCurrency(o: Pick<Operation, 'fxRate'>, instrument: Pick<Instrument, 'currency'> | null | undefined, quoteCurrency?: string | null): string {
  const c = instrument?.currency ?? quoteCurrency ?? 'EUR';
  if ((c === 'GBP' || c === 'GBp') && o.fxRate && o.fxRate !== 1) return o.fxRate < 10 ? 'GBP' : 'GBp';
  return c === 'EUR' && o.fxRate && o.fxRate !== 1 ? quoteCurrency ?? c : c;
}

/**
 * La divisa de un valor que ya tiene operaciones con precio: no se puede cambiar (`assertCurrencyUnchanged` en el servidor), así
 * que tampoco la cambia su cotización. null si aún puede cambiar. `except`: la que se está editando.
 */
export function fixedCurrency(operations: readonly Operation[], instrument: Pick<Instrument, 'ticker' | 'currency'> | undefined, except?: number): string | null {
  return instrument && operations.some((o) => o.ticker === instrument.ticker && o.price != null && o.id !== except) ? instrument.currency : null;
}

/** ¿Va lo cotizado en otra divisa que la fija del valor? Libras y peniques son la misma. */
export const inOther = (fixed: string | null, currency: string | null | undefined) =>
  !!fixed && !!currency && fixed.toUpperCase() !== currency.toUpperCase() && majorOf(fixed) !== majorOf(currency);

/** «×2» en un split y «1 por 1.000» en un contrasplit, que con decimales se leía «×0,00». */
export function ratioLabel(ratio: number | null | undefined): string {
  if (!ratio) return '';
  const n = (v: number) => v.toLocaleString('es-ES', { maximumFractionDigits: 4, useGrouping: true });
  return ratio < 1 ? `1 por ${n(1 / ratio)}` : `×${n(ratio)}`;
}

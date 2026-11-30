/**
 * Tipos de operación del registro. Los nombres de pantalla están en OPERATION_LABELS.
 *  - buy / sell: compra y venta de acciones.
 *  - transfer_out / transfer_in: pareja de traspaso entre fondos, con coste y antigüedad conservados.
 *  - dividend: dividendo (en bruto, con sus retenciones aparte).
 *  - scrip: acciones liberadas (dividendo en acciones): suman acciones sin coste.
 *  - rights_sale: venta de derechos de suscripción.
 *  - issue_premium: devolución de prima de emisión.
 *  - attendance_premium: prima de asistencia a la junta.
 *  - split: desdoblamiento o contrasplit (ratio = acciones nuevas por cada antigua).
 */
export const OPERATION_TYPES = [
  'buy',
  'sell',
  'transfer_out',
  'transfer_in',
  'dividend',
  'scrip',
  'rights_sale',
  'issue_premium',
  'attendance_premium',
  'split',
] as const;
export type OperationType = (typeof OPERATION_TYPES)[number];

export const OPERATION_LABELS: Record<OperationType, string> = {
  buy: 'Compra',
  sell: 'Venta',
  transfer_out: 'Traspaso de salida',
  transfer_in: 'Traspaso de entrada',
  dividend: 'Dividendo',
  scrip: 'Scrip (acciones liberadas)',
  rights_sale: 'Venta de derechos',
  issue_premium: 'Prima de emisión',
  attendance_premium: 'Prima de asistencia',
  split: 'Split / contrasplit',
};

/** Tipos que son cobros (rendimientos): llevan importe bruto y retenciones. */
export const INCOME_TYPES: readonly OperationType[] = ['dividend', 'rights_sale', 'issue_premium', 'attendance_premium'];
export const isIncome = (t: OperationType) => INCOME_TYPES.includes(t);

/** Brókers sugeridos en el formulario (se puede escribir otro). */
export const KNOWN_BROKERS = ['ING', 'MyInvestor'] as const;

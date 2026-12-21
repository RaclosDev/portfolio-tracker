import { MAX_BUY_LEVELS, type Item, type LevelStatus } from '@/shared';
import { firstInvalidNumber, parseDecimal } from '../../lib/format.ts';

/**
 * Nombre de un estado de venta. «En zona» a secas se confundiría con la zona de compra; el resto (muy cerca, cerca,
 * lejos) dice lo mismo en los dos sentidos y lleva el nombre que cada uno haya puesto en Ajustes.
 */
export function sellStatusName(st: LevelStatus, names: Record<string, string>): string {
  if (st === 'reached') return 'En zona de venta';
  return names[st] ?? '';
}

/**
 * Precios tras cambiar (o quitar, con null) el de la posición `index` desde la tabla, para compra o venta: sin huecos
 * (añadir el 3 sin tener el 2 lo deja en el 2) y como mucho tres. Un hueco llegaba al servidor como null y lo rechazaba.
 */
export function nextLevels(current: readonly number[], index: number, value: number | null): number[] {
  const next = [...current];
  if (value == null) next.splice(index, 1);
  else next[index] = value;
  return next.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0).slice(0, MAX_BUY_LEVELS);
}

/** Los precios y la orden de venta como se escriben en la ficha (texto), en Vigilar y en Cartera. */
export interface SellDraft {
  sellLevels: string[];
  sellOrderActive: boolean;
  sellOrderPrice: string;
  sellOrderUntil: string;
}

type SellItem = Pick<Item, 'sellPrices' | 'sellOrderActive' | 'sellOrderPrice' | 'sellOrderUntil'>;

const str = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','));

export const sellDraftOf = (item?: Partial<SellItem> | null): SellDraft => ({
  sellLevels: Array.from({ length: MAX_BUY_LEVELS }, (_, i) => str(item?.sellPrices?.[i])),
  sellOrderActive: item?.sellOrderActive ?? false,
  sellOrderPrice: str(item?.sellOrderPrice),
  sellOrderUntil: item?.sellOrderUntil ?? '',
});

/** El primer número mal escrito, si lo hay: no se trata como «vacío», que borraría el dato que ya había. */
export const badSellNumber = (d: SellDraft) => firstInvalidNumber([...d.sellLevels, d.sellOrderPrice]);

/** Lo escrito, como se guarda. Una orden sin precio toma el de la primera venta. */
export function sellDataOf(d: SellDraft): SellItem {
  const sellPrices = d.sellLevels.map((v) => parseDecimal(v)).filter((v): v is number => v != null && v > 0);
  return {
    sellPrices,
    sellOrderActive: d.sellOrderActive,
    sellOrderPrice: d.sellOrderActive ? (parseDecimal(d.sellOrderPrice) ?? sellPrices[0] ?? null) : null,
    sellOrderUntil: d.sellOrderActive && d.sellOrderUntil ? d.sellOrderUntil : null,
  };
}

import type { Item, LevelStatus, WatchlistRow } from '@/shared';

/** Línea fija de referencia sobre el gráfico (compras de la lista, orden, coste medio…). */
export interface ChartLine {
  price: number;
  title: string;
  /** Discontinua en el color de acento (por defecto) o punteada en el color del texto. */
  style?: 'dashed' | 'dotted';
  /** Estado de una compra (alcanzada, cerca…), venta, orden u objetivo: la línea toma su color, el mismo de la tabla. */
  status?: LevelStatus | 'order' | 'broker' | 'consensus' | 'sell';
}

/** Operación propia marcada en el gráfico. `date` en AAAA-MM-DD. */
export interface ChartMark {
  date: string;
  side: 'buy' | 'sell';
}

const SHORT: Record<string, string> = { 'Orden compra': 'Orden', 'Orden venta': 'Orden', Consenso: 'Obj.', 'Coste medio': 'Coste' };
/** El nombre de una línea para el móvil, donde la etiqueta entera tapa las velas: «Venta 1» es «V1». */
export const shortTitle = (title: string) =>
  SHORT[title] ?? title.replace(/^(Compra|Venta) (\d+)$/, (_, side: string, n: string) => side[0]! + n).slice(0, 8);

/** Tus ventas, todas en su color (en zona o no: se distinguen de un vistazo de las compras), y la orden de venta. */
export const sellLines = (item: Pick<Item, 'sellPrices' | 'sellOrderActive' | 'sellOrderPrice'>): ChartLine[] => [
  ...(item.sellPrices ?? []).map((p, i) => ({ price: p, title: `Venta ${i + 1}`, status: 'sell' as const })),
  ...(item.sellOrderActive && item.sellOrderPrice
    ? [{ price: item.sellOrderPrice, title: 'Orden venta', style: 'dotted' as const, status: 'order' as const }]
    : []),
];

/** Líneas de un valor de la lista: sus compras y ventas, las órdenes activas y los objetivos del bróker y del consenso. */
export const watchlistLines = ({ item, metrics, targets }: WatchlistRow): ChartLine[] => [
  ...metrics.levels.map((l, i) => ({ price: l.price, title: `Compra ${i + 1}`, status: l.status })),
  ...(item.orderActive && item.orderPrice ? [{ price: item.orderPrice, title: 'Orden compra', style: 'dotted' as const, status: 'order' as const }] : []),
  ...sellLines(item),
  ...(item.brokerTarget ? [{ price: item.brokerTarget, title: item.brokerName ?? 'Bróker', status: 'broker' as const }] : []),
  ...(targets?.mean ? [{ price: targets.mean, title: 'Consenso', style: 'dotted' as const, status: 'consensus' as const }] : []),
];

export const HISTORY_PERIODS = [
  { id: '1w', label: '1S', title: '1 semana', months: 0 },
  { id: '1m', label: '1M', title: '1 mes', months: 1 },
  { id: '3m', label: '3M', title: '3 meses', months: 3 },
  { id: '6m', label: '6M', title: '6 meses', months: 6 },
  { id: 'ytd', label: 'Año', title: 'Este año', months: 0 },
  { id: '1y', label: '1A', title: '1 año', months: 12 },
  { id: '2y', label: '2A', title: '2 años', months: 24 },
  { id: '5y', label: '5A', title: '5 años', months: 60 },
  { id: 'all', label: 'Todo', title: 'Desde el principio', months: 0 },
] as const;
export type HistoryPeriod = (typeof HISTORY_PERIODS)[number]['id'];

export function periodStart(period: HistoryPeriod, today: string, first: string): string {
  if (period === 'all') return first;
  if (period === 'ytd') return [first, `${today.slice(0, 4)}-01-01`].sort()[1]!;
  const date = new Date(`${today}T00:00:00Z`);
  if (period === '1w') {
    // Con el cierre anterior de base, siete días naturales son siempre cinco sesiones.
    date.setUTCDate(date.getUTCDate() - 6);
    return [first, date.toISOString().slice(0, 10)].sort()[1]!;
  }
  const months = HISTORY_PERIODS.find((p) => p.id === period)!.months;
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, last));
  return [first, date.toISOString().slice(0, 10)].sort()[1]!;
}

/** Ancho de una gráfica en el papel: la hoja no se mide a tiempo y, con el del móvil, salía ampliada. */
export const PAPER_WIDTH = 660;
export const NO_HISTORY = 'Faltan cotizaciones históricas para estas fechas. Revisa las cotizaciones de los valores o elige otro periodo.';

export const dateLabel = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString('es-ES');
/** «del 1/1/2027 al 2/1/2027» o, si es un solo día, «el 1/1/2027». */
export const rangeLabel = (from: string, to: string) => (from === to ? `el ${dateLabel(to)}` : `del ${dateLabel(from)} al ${dateLabel(to)}`);

/**
 * Fechas de los extremos del eje, con su sitio. Un solo día lleva una sola fecha. Si con la letra grande no caben, la
 * primera se corre a la izquierda (`px`: tamaño de la letra; cada cifra ocupa unos 0,62 em).
 */
export function axisEnds(from: string, to: string, x0: number, x1: number, px: number): { x: number; anchor: 'start' | 'end'; text: string }[] {
  const start = dateLabel(from);
  if (from === to) return [{ x: x0, anchor: 'start', text: start }];
  const end = dateLabel(to);
  return [
    { x: Math.max(0, Math.min(x0, x1 - 10 - (start.length + end.length) * px * 0.62)), anchor: 'start', text: start },
    { x: x1, anchor: 'end', text: end },
  ];
}

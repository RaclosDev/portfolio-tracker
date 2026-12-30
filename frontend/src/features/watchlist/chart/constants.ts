/** Constantes, tipos y validadores del gráfico de velas (sin React ni librería del gráfico). */
import type { Candle, ChartDrawing, ChartDrawingType } from '@/shared';
import { type CompareWith } from '../benchmarks.ts';
import { PERIODS, type PeriodId, type Step, type Tool } from '../chartDrawing.ts';
import { type IconName } from '../chartIcons.tsx';
import { type Dividend } from '../dividendAdjust.ts';
import { INDICATOR_DEFS, normalizeIndicator, type Indicator } from '../indicators.ts';

export type ChartType = 'bars' | 'candles' | 'hollow' | 'heikin' | 'linebreak' | 'columns' | 'line' | 'markers' | 'step' | 'area' | 'baseline';

/** Icono de cada tipo de gráfico. */
export const TYPE_ICON: Record<ChartType, IconName> = {
  bars: 'bars', candles: 'candles', hollow: 'hollow', heikin: 'heikin', linebreak: 'linebreak', columns: 'columns', line: 'line',
  markers: 'markers', step: 'stepLine', area: 'area', baseline: 'baseline',
};

/** Tipos que pintan apertura, máximo, mínimo y cierre; el resto, solo el cierre. */
export const OHLC_TYPES = new Set<ChartType>(['bars', 'candles', 'hollow', 'heikin', 'linebreak']);

export type ScaleMode = 'normal' | 'log' | 'percent' | 'indexed';

/**
 * Lo que se compara, como en TradingView: varios símbolos a la vez, cada uno «en %» (en la escala del precio, que
 * pasa a porcentaje) o «superpuesto» (con su propia escala, sin pasar a %). Antes era uno solo: se sigue leyendo.
 */
export interface CompareEntry extends CompareWith { overlay?: boolean }

export const MAX_COMPARE = 5;

export const COMPARE_COLORS = ['#FF9800', '#AB47BC', '#26A69A', '#EC407A', '#5C6BC0'];

export const isCompareWith = (v: unknown): v is CompareEntry =>
  typeof v === 'object' && v !== null && typeof (v as CompareWith).symbol === 'string' && typeof (v as CompareWith).name === 'string';

export const validCompare = (v: unknown) => v === null || isCompareWith(v) || (Array.isArray(v) && v.length <= MAX_COMPARE && v.every(isCompareWith));

export const compareList = (v: unknown): CompareEntry[] => (Array.isArray(v) ? v.filter(isCompareWith) : isCompareWith(v) ? [v] : []);

export type DrawTool = Exclude<Tool, 'cursor'>;

export const NO_DRAWINGS: ChartDrawing[] = [];

export const NO_CANDLES: Candle[] = [];

export const NO_PERIODS: Record<string, PeriodId> = {};

export const isPeriods = (v: unknown) =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every((x) => x === '2h' || PERIODS.some(([p]) => p === x));

export const NO_DIVIDENDS: Dividend[] = [];

/** Distancia a la que el imán débil pega el punto al precio de la vela. */
export const WEAK_MAGNET_PX = 24;

export const HIT_PX = 6;

export const HANDLE_PX = 8;

/** Con el dedo se apunta peor que con el ratón: las zonas para tocar un dibujo o su asa crecen esto. */
export const TOUCH_SLOP = 10;

/** Lo que se aparta de su original un dibujo copiado, en píxeles. */
export const COPY_SHIFT = 16;

/** «6 jul 23»: fechas cortas para las que se ven en el gráfico. */
const dayText = (t: string, o: Intl.DateTimeFormatOptions) => new Date(t.length > 10 ? t : `${t}T12:00:00Z`).toLocaleDateString('es-ES', o);
/** Las fechas a la vista, de más larga a más corta: la barra enseña la primera que cabe (`.xp-candles__range`). */
export function rangeTexts(a: string, b: string): string[] {
  const two = (o: Intl.DateTimeFormatOptions) => `${dayText(a, o)} – ${dayText(b, o)}`;
  const month = { month: 'short' } as const, year = { year: '2-digit' } as const, day = { day: 'numeric' } as const;
  const sameYear = a.slice(0, 4) === b.slice(0, 4);
  return [
    two({ ...day, ...month, ...year }),
    two(sameYear ? { ...day, ...month } : { ...month, ...year }),
    !sameYear ? two({ year: 'numeric' }) : a.slice(0, 7) === b.slice(0, 7) ? `${dayText(a, day)} – ${dayText(b, { ...day, ...month })}` : two(month),
  ];
}

const FIXED = new Map<number, Intl.NumberFormat>();
/**
 * Cifra con `d` decimales. Con el formateador guardado: `toLocaleString` hace uno nuevo cada vez, y las etiquetas de los
 * ejes y la leyenda piden decenas por cada precio en directo (era lo que más tardaba del gráfico, más que calcular
 * los indicadores).
 */
export const esFixed = (v: number, d: number) => {
  let f = FIXED.get(d);
  if (!f) FIXED.set(d, (f = new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d })));
  return f.format(v);
};

export const RIGHT_OFFSET = 8;

export const STEPS: [Step, string, string][] = [
  ['1m', '1m', '1 minuto'], ['5m', '5m', '5 minutos'], ['15m', '15m', '15 minutos'], ['30m', '30m', '30 minutos'],
  ['1h', '1h', '1 hora'], ['4h', '4h', '4 horas'], ['D', 'D', 'Diario'], ['W', 'S', 'Semanal'], ['M', 'M', 'Mensual'],
];

/** Intervalo como lo escribe TradingView en su barra: 1m, 1h, D, S, M. */
export const STEP_SHORT: Record<Step, string> = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '4h': '4h', D: 'D', W: 'S', M: 'M' };

export const STEP_GROUPS: [string, Step[]][] = [['Minutos', ['1m', '5m', '15m', '30m']], ['Horas', ['1h', '4h']], ['Días', ['D', 'W', 'M']]];

// Los intervalos básicos a la vista, como la barra de TradingView con sus favoritos de serie.
export const DEFAULT_FAV_STEPS: Step[] = ['5m', '15m', '1h', '4h', 'D', 'W', 'M'];

export const isStepList = (v: unknown) => Array.isArray(v) && v.every((x) => STEPS.some(([s]) => s === x));

export const STEP_LABEL: Record<Step, string> = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '4h': '4h', D: '1D', W: '1S', M: '1M' };

/** Zonas horarias del menú del reloj, como las de TradingView: la del dispositivo, la de la bolsa, UTC y las grandes plazas. */
export const TIME_ZONES: [string, string][] = [
  ['local', 'La del dispositivo'], ['exchange', 'La de la bolsa'], ['UTC', 'UTC'],
  ['Europe/Madrid', 'Madrid'], ['Europe/London', 'Londres'], ['Europe/Berlin', 'Fráncfort'], ['America/New_York', 'Nueva York'],
  ['America/Chicago', 'Chicago'], ['Asia/Tokyo', 'Tokio'], ['Asia/Hong_Kong', 'Hong Kong'], ['Australia/Sydney', 'Sídney'],
];

export const validZone = (v: unknown) => typeof v === 'string' && TIME_ZONES.some(([z]) => z === v);

/** Los tipos de gráfico de TradingView (los que no cambian el eje de tiempo). */
export const CHART_TYPES: [ChartType, string][] = [
  ['bars', 'Barras'], ['candles', 'Velas'], ['hollow', 'Velas huecas'], ['heikin', 'Heikin Ashi'], ['linebreak', 'Ruptura de línea'],
  ['columns', 'Columnas'], ['line', 'Línea'], ['markers', 'Línea con marcadores'], ['step', 'Línea escalonada'],
  ['area', 'Área'], ['baseline', 'Línea base'],
];

export const SCALES: [ScaleMode, string, string][] = [
  ['normal', 'Lineal', 'Escala lineal'],
  ['log', 'log', 'Escala logarítmica'],
  ['percent', '%', 'Escala en porcentaje'],
  ['indexed', 'Indexada a 100', 'Escala indexada a 100'],
];

export const TOOL_INFO: Record<DrawTool, [label: string, shortcut?: string]> = {
  trend: ['Línea de tendencia', 'Alt+T'],
  ray: ['Rayo'],
  info: ['Línea de información'],
  extended: ['Línea extendida'],
  hline: ['Línea horizontal', 'Alt+H'],
  hray: ['Rayo horizontal', 'Alt+J'],
  vline: ['Línea vertical', 'Alt+V'],
  cross: ['Línea en cruz', 'Alt+C'],
  channel: ['Canal paralelo'],
  regression: ['Tendencia de regresión'],
  pitchfork: ['Horquilla'],
  fib: ['Retroceso de Fibonacci', 'Alt+F'],
  fibext: ['Extensión de Fibonacci basada en tendencia'],
  fibchannel: ['Canal de Fibonacci'],
  fibtime: ['Zonas horarias de Fibonacci'],
  fibfan: ['Abanico de Fibonacci'],
  gannbox: ['Caja de Gann'],
  gannfan: ['Abanico de Gann'],
  gannsquare: ['Cuadrado de Gann'],
  anchoredtext: ['Texto anclado'],
  comment: ['Comentario'],
  signpost: ['Señal'],
  pricenote: ['Nota de precio'],
  xabcd: ['Patrón XABCD'],
  abcd: ['Patrón ABCD'],
  hs: ['Hombro-cabeza-hombro'],
  elliott: ['Onda de impulso de Elliott (12345)'],
  elliottabc: ['Onda de corrección de Elliott (ABC)'],
  cypher: ['Patrón Cypher'],
  threedrives: ['Patrón de tres impulsos'],
  trianglepat: ['Patrón de triángulo'],
  arc: ['Arco'],
  curve: ['Curva'],
  rotrect: ['Rectángulo girado'],
  emoji: ['Emoji o icono'],
  zoom: ['Zona de zoom (dos clics)'],
  long: ['Posición larga'],
  short: ['Posición corta'],
  pricerange: ['Rango de precios'],
  daterange: ['Rango de fechas'],
  datepricerange: ['Rango de fechas y precios'],
  brush: ['Pincel'],
  rect: ['Rectángulo', 'Alt+Shift+R'],
  circle: ['Círculo'],
  ellipse: ['Elipse'],
  triangle: ['Triángulo'],
  path: ['Trayectoria (Intro o doble clic para terminar)'],
  arrow: ['Flecha'],
  text: ['Texto'],
  note: ['Nota'],
  callout: ['Llamada'],
  pricelabel: ['Etiqueta de precio'],
  flag: ['Marca con bandera'],
  measure: ['Medir'],
};

export const GROUPS: { id: string; label: string; tools: DrawTool[] }[] = [
  { id: 'lines', label: 'Líneas', tools: ['trend', 'ray', 'info', 'extended', 'hline', 'hray', 'vline', 'cross', 'channel', 'regression', 'pitchfork'] },
  { id: 'fib', label: 'Fibonacci y Gann', tools: ['fib', 'fibext', 'fibchannel', 'fibtime', 'fibfan', 'gannbox', 'gannsquare', 'gannfan'] },
  { id: 'patterns', label: 'Patrones', tools: ['xabcd', 'cypher', 'abcd', 'trianglepat', 'threedrives', 'hs', 'elliott', 'elliottabc'] },
  { id: 'forecast', label: 'Previsión y medición', tools: ['long', 'short', 'pricerange', 'daterange', 'datepricerange'] },
  { id: 'shapes', label: 'Formas', tools: ['brush', 'rect', 'rotrect', 'circle', 'ellipse', 'triangle', 'arc', 'curve', 'path', 'arrow'] },
  { id: 'text', label: 'Texto y notas', tools: ['text', 'anchoredtext', 'note', 'comment', 'callout', 'pricelabel', 'pricenote', 'signpost', 'flag', 'emoji'] },
  { id: 'measure', label: 'Medir y zoom', tools: ['measure', 'zoom'] },
];

/** Dibujos con aviso al cruzarlos: las rectas (las horizontales, como aviso de precio). */
export const ALERT_LINES = new Set<ChartDrawingType>(['trend', 'ray', 'extended', 'info', 'hline', 'hray']);

export type CursorKind = 'cross' | 'dot' | 'arrow' | 'eraser';

export const CURSORS: [CursorKind, string, IconName][] = [['cross', 'Cruz', 'cursor'], ['dot', 'Punto', 'dot'], ['arrow', 'Flecha', 'arrowCursor'], ['eraser', 'Goma de borrar', 'eraser']];

export const SHORTCUTS: Record<string, DrawTool> = { KeyT: 'trend', KeyH: 'hline', KeyJ: 'hray', KeyV: 'vline', KeyF: 'fib', KeyC: 'cross' };

export const VOLUME_INDICATOR: Indicator = { id: 'volume-20', kind: 'volume', params: { n: 20 }, color: '#2962FF' };

// Un gráfico nuevo de TradingView trae solo el volumen.
export const DEFAULT_INDICATORS: Indicator[] = [VOLUME_INDICATOR];

/** Marca de que el volumen ya se añadió una vez a los indicadores guardados: si luego se quita, no vuelve. */
export const VOLUME_ADDED_KEY = 'watchlist.velas.volumenAnadido';

export const IND_LIST = Object.values(INDICATOR_DEFS);

export const LEVEL_COLOR = 'rgba(140, 143, 154, 0.85)';

/** Alto de cada panel de osciladores frente al del precio. */
export const SUB_STRETCH = 0.32;
/** Alto de un panel plegado: su fila de la leyenda y sus botones (más grandes con el dedo). */
export const FOLD_PX = 28;
export const FOLD_TOUCH_PX = 34;
export const NO_FOLDS: string[] = [];

/** Con poco alto (móvil girado) cada oscilador se quedaba en 41 px y las leyendas se pisaban: se les da más sitio. */
/** Minutos de cada vela intradía (la cuenta atrás va al siguiente múltiplo). */
export const INTRADAY_MINUTES: Partial<Record<Step, number>> = { '1m': 1, '5m': 5, '15m': 15, '30m': 30, '1h': 60, '4h': 240 };

export interface SavedTemplate { name: string; indicators: Indicator[] }

export const NO_TEMPLATES: SavedTemplate[] = [];

export const isTemplates = (v: unknown) => Array.isArray(v) && v.length <= 30 && v.every((t) =>
  !!t && typeof t === 'object' && typeof (t as SavedTemplate).name === 'string' && isIndicators((t as SavedTemplate).indicators));

export const NO_HEIGHTS: Record<string, number> = {};

export const isHeights = (v: unknown) =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'number' && x > 0 && x < 50);

export const subStretch = (h: number) => (h > 0 && h < 420 ? 0.55 : SUB_STRETCH);

export const fold = (t: string) => t.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

export const alpha = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1, 7), 16);
  return Number.isNaN(n) ? hex : `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

export const STYLES: [NonNullable<ChartDrawing['style']>, string][] = [['solid', 'Continua'], ['dashed', 'Discontinua'], ['dotted', 'Punteada']];

export const isIndicators = (v: unknown) => Array.isArray(v) && v.every((i) => normalizeIndicator(i) != null);

export const fmtPct = (r: number) => `${r >= 0 ? '+' : ''}${esFixed(r * 100, 2)} %`;

/** Disposiciones de TradingView: uno, dos (lado a lado o uno encima de otro), tres y cuatro gráficos. */
export type ChartLayout = '1' | '2' | '2v' | '3' | '4';

export const CHART_LAYOUTS: { id: ChartLayout; label: string; icon: IconName }[] = [
  { id: '1', label: '1 gráfico', icon: 'lay1' },
  { id: '2', label: '2 gráficos, lado a lado', icon: 'lay2' },
  { id: '2v', label: '2 gráficos, uno encima de otro', icon: 'lay2v' },
  { id: '3', label: '3 gráficos', icon: 'lay3' },
  { id: '4', label: '4 gráficos', icon: 'lay4' },
];

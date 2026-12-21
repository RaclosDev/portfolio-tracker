import type { Candle, ChartDrawing, ChartDrawingType, ChartPoint } from '@/shared';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AreaSeries,
  BarSeries,
  BaselineSeries,
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  createTextWatermark,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  LineType,
  PriceScaleMode,
  type AutoscaleInfo,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LogicalRange,
  type MouseEventParams,
  type SeriesMarker,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { Fragment, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type CSSProperties, type MutableRefObject, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { modalHost } from '../../lib/modalHost.ts';
import { api } from '../../api/client.ts';
import { LANDSCAPE_PHONE, MOBILE, TOUCH, useMedia } from '../../lib/useMedia.ts';
import { useAccountPref, usePrefs } from '../../lib/accountPrefs.ts';
import { rotateFullEnabled } from '../../lib/chartPrefs.ts';
import { BackClose } from '../../components/backClose.ts';
import { confirmAction, toast } from '../../components/feedback.tsx';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { ALERT_INDICATORS, IndicatorAlertForm, PriceAlertDialog, TrendAlertDialog, usePriceAlerts, type AlertPeer, type PriceAlert } from '../alerts/PriceAlerts.tsx';
import { BENCHMARKS, type CompareWith } from './benchmarks.ts';
import { canShareFiles, composeImage, downloadImage, shareImage } from '../../lib/shareImage.ts';
import { drawingsQuery, drawingsSave } from './drawingsQuery.ts';
import { candlesQuery, EXT_KEY, intradayQuery, isIntradayInterval, STEP_KEY } from './candlesQueries.ts';
import { ExtendedHoursPrimitive } from './ExtendedHoursPrimitive.ts';
import { extTitle as quoteExtTitle, SessionIcon } from '../../components/SessionMark.tsx';
import { Icon } from '../../components/Icon.tsx';
import type { ChartLine, ChartMark } from './chartLines.ts';
import {
  aggregate,
  groupBars,
  intervalLabel,
  intervalTitle,
  parseInterval,
  DEFAULT_DRAWING_COLOR,
  distToSegment,
  dragHandle,
  DRAWING_COLORS,
  fromLogical,
  insidePolygon,
  moveDrawing,
  newDrawingId,
  periodBase,
  periodReturn,
  PERIODS,
  round7,
  snapPrice,
  isIntraday,
  mergeLive,
  toLogical,
  TOOL_CLICKS,
  lineBreak,
  TEXT_TYPES,
  parseLevels,
  FIB_EXT_LEVELS,
  FIB_LEVELS,
  type PeriodId,
  type Step,
  type Tool,
} from './chartDrawing.ts';
import { ChartIcon, type IconName } from './chartIcons.tsx';
import { SymbolSearchModal } from './SymbolSearchModal.tsx';
import { DEFAULT_TEXT, DrawingsPrimitive } from './DrawingsPrimitive.ts';
import { BandFillPrimitive } from './BandFillPrimitive.ts';
import { CountdownPrimitive, msToClose, sessionClose } from './CountdownPrimitive.ts';
import { SessionBreaksPrimitive } from './SessionBreaksPrimitive.ts';
import { VolumeProfilePrimitive } from './VolumeProfilePrimitive.ts';
import { adjustForDividends, type Dividend } from './dividendAdjust.ts';
import { pricePrecision } from './pricePrecision.ts';
import { indexAtOrBefore, type ChartSync } from './chartSync.ts';
import { linePoints, tailUpdate, type Point } from './chart/seriesUpdate.ts';
import { withMoves } from './chart/alertMoves.ts';
import { useModalFocus } from './chart/useModalFocus.ts';
import { useRovingToolbar } from './chart/useRovingToolbar.ts';
import { tabKeys } from './chart/keyNav.ts';
import { legible } from './chart/legible.ts';
import {
  defaultParams,
  IND_COLORS,
  TV_COLORS,
  IND_GROUPS,
  INDICATOR_DEFS,
  computeAll,
  lineColor as indLineColor,
  SOURCE_KINDS,
  MAIN_PANE,
  movePane,
  moveToNewPane,
  moveToPane,
  paneOf,
  paneOrder,
  removePane,
  indicatorLabel,
  normalizeIndicator,
  TEMPLATES,
  fmtVolume,
  hasVolume,
  NEEDS_VOLUME,
  type Indicator,
  type IndicatorDef,
  type IndKind,
  type Series,
} from './indicators.ts';

type ChartType = 'bars' | 'candles' | 'hollow' | 'heikin' | 'linebreak' | 'columns' | 'line' | 'markers' | 'step' | 'area' | 'baseline';
/** Icono de cada tipo de gráfico. */
const TYPE_ICON: Record<ChartType, IconName> = {
  bars: 'bars', candles: 'candles', hollow: 'hollow', heikin: 'heikin', linebreak: 'linebreak', columns: 'columns', line: 'line',
  markers: 'markers', step: 'stepLine', area: 'area', baseline: 'baseline',
};
/** Tipos que pintan apertura, máximo, mínimo y cierre; el resto, solo el cierre. */
const OHLC_TYPES = new Set<ChartType>(['bars', 'candles', 'hollow', 'heikin', 'linebreak']);
type ScaleMode = 'normal' | 'log' | 'percent' | 'indexed';

/**
 * Lo que se compara, como en TradingView: varios símbolos a la vez, cada uno «en %» (en la escala del precio, que
 * pasa a porcentaje) o «superpuesto» (con su propia escala, sin pasar a %). Antes era uno solo: se sigue leyendo.
 */
interface CompareEntry extends CompareWith { overlay?: boolean }
const MAX_COMPARE = 5;
const COMPARE_COLORS = ['#FF9800', '#AB47BC', '#26A69A', '#EC407A', '#5C6BC0'];
const isCompareWith = (v: unknown): v is CompareEntry =>
  typeof v === 'object' && v !== null && typeof (v as CompareWith).symbol === 'string' && typeof (v as CompareWith).name === 'string';
const validCompare = (v: unknown) => v === null || isCompareWith(v) || (Array.isArray(v) && v.length <= MAX_COMPARE && v.every(isCompareWith));
const compareList = (v: unknown): CompareEntry[] => (Array.isArray(v) ? v.filter(isCompareWith) : isCompareWith(v) ? [v] : []);
type DrawTool = Exclude<Tool, 'cursor'>;

const NO_DRAWINGS: ChartDrawing[] = [];
const NO_CANDLES: Candle[] = [];
const NO_DIVIDENDS: Dividend[] = [];
/** Distancia a la que el imán débil pega el punto al precio de la vela. */
const WEAK_MAGNET_PX = 24;
const HIT_PX = 6;
const HANDLE_PX = 8;
/** Con el dedo se apunta peor que con el ratón: las zonas para tocar un dibujo o su asa crecen esto. */
const TOUCH_SLOP = 10;
/** «6 jul 23»: fechas cortas para las que se ven en el gráfico. */
const shortDay = (t: string) => new Date(t.length > 10 ? t : `${t}T12:00:00Z`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: '2-digit' });
const esFixed = (v: number, d: number) => v.toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });
const RIGHT_OFFSET = 8;

const STEPS: [Step, string, string][] = [
  ['1m', '1m', '1 minuto'], ['5m', '5m', '5 minutos'], ['15m', '15m', '15 minutos'], ['30m', '30m', '30 minutos'],
  ['1h', '1h', '1 hora'], ['4h', '4h', '4 horas'], ['D', 'D', 'Diario'], ['W', 'S', 'Semanal'], ['M', 'M', 'Mensual'],
];
/** Intervalo como lo escribe TradingView en su barra: 1m, 1h, D, S, M. */
const STEP_SHORT: Record<Step, string> = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '4h': '4h', D: 'D', W: 'S', M: 'M' };
const STEP_GROUPS: [string, Step[]][] = [['Minutos', ['1m', '5m', '15m', '30m']], ['Horas', ['1h', '4h']], ['Días', ['D', 'W', 'M']]];
// Los intervalos básicos a la vista, como la barra de TradingView con sus favoritos de serie.
const DEFAULT_FAV_STEPS: Step[] = ['5m', '15m', '1h', '4h', 'D', 'W', 'M'];
const isStepList = (v: unknown) => Array.isArray(v) && v.every((x) => STEPS.some(([s]) => s === x));
const STEP_LABEL: Record<Step, string> = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '4h': '4h', D: '1D', W: '1S', M: '1M' };
/**
 * Tiempo de una vela para Lightweight Charts: la fecha de sesión tal cual o, en intradía, segundos desplazados
 * a la hora de la zona elegida (la del equipo si no hay ninguna), porque la librería pinta las marcas en UTC.
 */
function chartTime(t: string, tz?: string): Time {
  if (t.length === 10) return t as Time;
  const ms = Date.parse(t);
  return (ms / 1000 + tzOffsetMin(ms, tz) * 60) as UTCTimestamp;
}
const TIMES = new Map<string, Map<string, Time>>();
/**
 * `chartTime` recordado por zona y fecha: con zona horaria cuesta un Intl por vela, y las líneas de los indicadores
 * lo pedían para cada punto en cada precio en directo. Se vacía si crece demasiado (muchos valores e intervalos).
 */
function timeOf(t: string, tz?: string): Time {
  const key = tz ?? '';
  let m = TIMES.get(key);
  if (!m) TIMES.set(key, (m = new Map()));
  let v = m.get(t);
  if (v === undefined) {
    if (m.size > 200_000) m.clear();
    m.set(t, (v = chartTime(t, tz)));
  }
  return v;
}
const tzFormats = new Map<string, Intl.DateTimeFormat>();
/** Minutos que la zona `tz` va por delante de UTC en ese instante (con su horario de verano). */
export function tzOffsetMin(ms: number, tz?: string): number {
  if (!tz) return -new Date(ms).getTimezoneOffset();
  let f = tzFormats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
    tzFormats.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute));
  return Math.round((asUtc - (ms - (ms % 60_000))) / 60_000);
}
/** Zonas horarias del menú del reloj, como las de TradingView: la del equipo, la de la bolsa, UTC y las grandes plazas. */
const TIME_ZONES: [string, string][] = [
  ['local', 'La del equipo'], ['exchange', 'La de la bolsa'], ['UTC', 'UTC'],
  ['Europe/Madrid', 'Madrid'], ['Europe/London', 'Londres'], ['Europe/Berlin', 'Fráncfort'], ['America/New_York', 'Nueva York'],
  ['America/Chicago', 'Chicago'], ['Asia/Tokyo', 'Tokio'], ['Asia/Hong_Kong', 'Hong Kong'], ['Australia/Sydney', 'Sídney'],
];
const validZone = (v: unknown) => typeof v === 'string' && TIME_ZONES.some(([z]) => z === v);
/** Los tipos de gráfico de TradingView (los que no cambian el eje de tiempo). */
const CHART_TYPES: [ChartType, string][] = [
  ['bars', 'Barras'], ['candles', 'Velas'], ['hollow', 'Velas huecas'], ['heikin', 'Heikin Ashi'], ['linebreak', 'Ruptura de línea'],
  ['columns', 'Columnas'], ['line', 'Línea'], ['markers', 'Línea con marcadores'], ['step', 'Línea escalonada'],
  ['area', 'Área'], ['baseline', 'Línea base'],
];
const SCALES: [ScaleMode, string, string][] = [
  ['normal', 'Lineal', 'Escala lineal'],
  ['log', 'log', 'Escala logarítmica'],
  ['percent', '%', 'Escala en porcentaje'],
  ['indexed', 'Indexada a 100', 'Escala indexada a 100'],
];
const TOOL_INFO: Record<DrawTool, [label: string, shortcut?: string]> = {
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
const GROUPS: { id: string; label: string; tools: DrawTool[] }[] = [
  { id: 'lines', label: 'Líneas', tools: ['trend', 'ray', 'info', 'extended', 'hline', 'hray', 'vline', 'cross', 'channel', 'regression', 'pitchfork'] },
  { id: 'fib', label: 'Fibonacci y Gann', tools: ['fib', 'fibext', 'fibchannel', 'fibtime', 'fibfan', 'gannbox', 'gannsquare', 'gannfan'] },
  { id: 'patterns', label: 'Patrones', tools: ['xabcd', 'cypher', 'abcd', 'trianglepat', 'threedrives', 'hs', 'elliott', 'elliottabc'] },
  { id: 'forecast', label: 'Previsión y medición', tools: ['long', 'short', 'pricerange', 'daterange', 'datepricerange'] },
  { id: 'shapes', label: 'Formas', tools: ['brush', 'rect', 'rotrect', 'circle', 'ellipse', 'triangle', 'arc', 'curve', 'path', 'arrow'] },
  { id: 'text', label: 'Texto y notas', tools: ['text', 'anchoredtext', 'note', 'comment', 'callout', 'pricelabel', 'pricenote', 'signpost', 'flag', 'emoji'] },
  { id: 'measure', label: 'Medir y zoom', tools: ['measure', 'zoom'] },
];
/** Dibujos con aviso al cruzarlos: las rectas (las horizontales, como aviso de precio). */
const ALERT_LINES = new Set<ChartDrawingType>(['trend', 'ray', 'extended', 'info', 'hline', 'hray']);
type CursorKind = 'cross' | 'dot' | 'arrow' | 'eraser';
const CURSORS: [CursorKind, string, IconName][] = [['cross', 'Cruz', 'cursor'], ['dot', 'Punto', 'dot'], ['arrow', 'Flecha', 'arrowCursor'], ['eraser', 'Goma de borrar', 'eraser']];
const SHORTCUTS: Record<string, DrawTool> = { KeyT: 'trend', KeyH: 'hline', KeyJ: 'hray', KeyV: 'vline', KeyF: 'fib', KeyC: 'cross' };
const VOLUME_INDICATOR: Indicator = { id: 'volume-20', kind: 'volume', params: { n: 20 }, color: '#2962FF' };
// Un gráfico nuevo de TradingView trae solo el volumen.
const DEFAULT_INDICATORS: Indicator[] = [VOLUME_INDICATOR];
/** Marca de que el volumen ya se añadió una vez a los indicadores guardados: si luego se quita, no vuelve. */
const VOLUME_ADDED_KEY = 'watchlist.velas.volumenAnadido';
const IND_LIST = Object.values(INDICATOR_DEFS);
const LEVEL_COLOR = 'rgba(140, 143, 154, 0.85)';
/** Alto de cada panel de osciladores frente al del precio. */
const SUB_STRETCH = 0.32;
/** Con poco alto (móvil girado) cada oscilador se quedaba en 41 px y las leyendas se pisaban: se les da más sitio. */
/** Minutos de cada vela intradía (la cuenta atrás va al siguiente múltiplo). */
const INTRADAY_MINUTES: Partial<Record<Step, number>> = { '1m': 1, '5m': 5, '15m': 15, '30m': 30, '1h': 60, '4h': 240 };
interface SavedTemplate { name: string; indicators: Indicator[] }
const NO_TEMPLATES: SavedTemplate[] = [];
const isTemplates = (v: unknown) => Array.isArray(v) && v.length <= 30 && v.every((t) =>
  !!t && typeof t === 'object' && typeof (t as SavedTemplate).name === 'string' && isIndicators((t as SavedTemplate).indicators));
const NO_HEIGHTS: Record<string, number> = {};
const isHeights = (v: unknown) =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'number' && x > 0 && x < 50);
const subStretch = (h: number) => (h > 0 && h < 420 ? 0.55 : SUB_STRETCH);
const fold = (t: string) => t.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const alpha = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1, 7), 16);
  return Number.isNaN(n) ? hex : `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};
const STYLES: [NonNullable<ChartDrawing['style']>, string][] = [['solid', 'Continua'], ['dashed', 'Discontinua'], ['dotted', 'Punteada']];

const isIndicators = (v: unknown) => Array.isArray(v) && v.every((i) => normalizeIndicator(i) != null);

/** Vista e indicadores del gráfico: valen para todos los valores y se guardan en la cuenta (iguales en todos los dispositivos). */
const usePersisted = useAccountPref;

/** Color CSS (variables, color-mix…) resuelto a rgb, que es lo que entiende el gráfico. */
function resolveColor(css: string): string {
  const probe = document.createElement('span');
  probe.style.color = css;
  probe.style.display = 'none';
  document.body.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!ctx) return computed;
  ctx.fillStyle = computed;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

/** Tema oscuro según el fondo real de la app (vale para «sistema» sin mirar media queries aparte). */
function isDarkTheme() {
  const m = resolveColor('var(--surface)').match(/\d+/g)?.map(Number) ?? [255, 255, 255];
  return 0.2126 * m[0]! + 0.7152 * m[1]! + 0.0722 * m[2]! < 128;
}

/** Qué tema se ve (claro u oscuro, piel): cambia al tocarlo en Ajustes o en el sistema. */
const themeKey = () => {
  const d = document.documentElement;
  return `${d.dataset.theme ?? ''}|${d.dataset.skin ?? ''}|${d.className}|${matchMedia('(prefers-color-scheme: dark)').matches}`;
};
function subscribeTheme(onChange: () => void) {
  const mo = new MutationObserver(onChange);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-skin', 'class'] });
  const mq = matchMedia('(prefers-color-scheme: dark)');
  mq.addEventListener('change', onChange);
  return () => { mo.disconnect(); mq.removeEventListener('change', onChange); };
}
let surfaceOf = { key: '', color: '' };
/** El fondo resuelto se recalcula solo si cambia el tema (resolverlo toca el DOM). */
const surfaceSnapshot = () => {
  const key = themeKey();
  if (key !== surfaceOf.key) surfaceOf = { key, color: resolveColor('var(--surface)') };
  return surfaceOf.color;
};
/** Fondo del gráfico en el tema que se ve, resuelto a rgb: los textos de color de la leyenda se ajustan a él. */
const useChartSurface = () => useSyncExternalStore(subscribeTheme, surfaceSnapshot);

/** Colores del gráfico de TradingView (tema oscuro y claro), no los de la app: el gráfico es un calco del suyo. */
export const TV = {
  up: '#089981',
  down: '#F23645',
  dark: { text: '#B2B5BE', strong: '#D1D4DC', grid: 'rgba(42, 46, 57, 0.6)', scaleBorder: 'rgba(42, 46, 57, 0.6)', cross: '#9598A1', crossLabel: '#363A45' },
  light: { text: '#131722', strong: '#131722', grid: 'rgba(42, 46, 57, 0.06)', scaleBorder: 'rgba(42, 46, 57, 0.14)', cross: '#9598A1', crossLabel: '#131722' },
} as const;

/** Ajustes del gráfico (la ventana del engranaje de TradingView), guardados en la cuenta. */
export interface ChartSettings {
  up: string;
  down: string;
  borders: boolean;
  wicks: boolean;
  vertGrid: boolean;
  horzGrid: boolean;
  watermark: boolean;
  statusOhlc: boolean;
  statusChange: boolean;
  statusVolume: boolean;
  indValues: boolean;
  highLow: boolean;
  prevClose: boolean;
  sessionBreaks: boolean;
  dividends: boolean;
  /** Fondo del gráfico y color de la rejilla (vacío: los del tema) y trazo de la cruz del cursor. */
  bg: string;
  gridColor: string;
  crossStyle: string;
}
const CROSS_STYLES = [['dashed', 'Discontinua'], ['dotted', 'Punteada'], ['solid', 'Continua']] as const;
export const DEFAULT_CHART_SETTINGS: ChartSettings = {
  up: TV.up, down: TV.down, borders: true, wicks: true, vertGrid: true, horzGrid: true, watermark: false,
  statusOhlc: true, statusChange: true, statusVolume: false, indValues: true,
  highLow: false, prevClose: false, sessionBreaks: false, dividends: true,
  bg: '', gridColor: '', crossStyle: 'dashed',
};
const isSettings = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v)
  && Object.entries(v).every(([k, x]) => k in DEFAULT_CHART_SETTINGS && typeof x === typeof DEFAULT_CHART_SETTINGS[k as keyof ChartSettings]
    && (typeof x !== 'string' || (k === 'crossStyle' ? CROSS_STYLES.some(([c]) => c === x) : /^#[0-9a-f]{6}$/i.test(x) || ((k === 'bg' || k === 'gridColor') && x === ''))));
/** Colores elegidos en los ajustes: los lee themeColors() en cada repintado (se ponen al día en cada render). */
const CUSTOM = { up: TV.up as string, down: TV.down as string, grid: '', crossStyle: 'dashed' };

function themeColors() {
  const t = isDarkTheme() ? TV.dark : TV.light;
  return { ...t, grid: CUSTOM.grid || t.grid, up: CUSTOM.up, down: CUSTOM.down, accent: '#2962FF', crossStyle: CUSTOM.crossStyle };
}
type Colors = ReturnType<typeof themeColors>;

/**
 * Letra de la app para los ejes y etiquetas del gráfico. El lienzo no hereda nada: con «inherit» la librería
 * acababa en la letra por defecto del navegador (10 px sans-serif), más pequeña y distinta del resto de la app.
 */
const chartFont = () => '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';

/**
 * Precios de los ejes con coma decimal, como el resto de la app (16,42 y no 16.42): la librería formatea los
 * precios sin mirar el idioma. Un formateador por número de decimales, reutilizado.
 */
const ES_FORMATS = new Map<number, Intl.NumberFormat>();
function esPrice(digits: number) {
  let f = ES_FORMATS.get(digits);
  if (!f) ES_FORMATS.set(digits, (f = new Intl.NumberFormat('es-ES', { minimumFractionDigits: digits, maximumFractionDigits: digits })));
  const fmt = f;
  return { type: 'custom' as const, minMove: 10 ** -digits, formatter: (p: number) => fmt.format(p) };
}

/**
 * Cruz del cursor: líneas discontinuas suaves y etiquetas de precio y fecha con fondo neutro que contrasta en los
 * dos temas (la librería elige sola el color del texto encima).
 */
function crosshairOptions(c: Colors) {
  const style = c.crossStyle === 'solid' ? LineStyle.Solid : c.crossStyle === 'dotted' ? LineStyle.Dotted : LineStyle.LargeDashed;
  const line = { color: c.cross, width: 1 as const, style, labelBackgroundColor: c.crossLabel };
  return { vertLine: line, horzLine: line };
}

function mainSeriesOptions(kind: ChartType, c: Colors) {
  const candle = { upColor: c.up, downColor: c.down, borderUpColor: c.up, borderDownColor: c.down, wickUpColor: c.up, wickDownColor: c.down };
  switch (kind) {
    case 'bars': return { upColor: c.up, downColor: c.down, thinBars: false };
    case 'hollow': return { ...candle, upColor: 'rgba(0, 0, 0, 0)' };
    case 'columns': return { color: 'rgba(41, 98, 255, 0.5)' };
    case 'area': return { lineColor: c.accent, topColor: 'rgba(41, 98, 255, 0.28)', bottomColor: 'rgba(41, 98, 255, 0.05)', lineWidth: 2 as const };
    case 'baseline': return {
      topLineColor: c.up, topFillColor1: 'rgba(8, 153, 129, 0.28)', topFillColor2: 'rgba(8, 153, 129, 0.05)',
      bottomLineColor: c.down, bottomFillColor1: 'rgba(242, 54, 69, 0.05)', bottomFillColor2: 'rgba(242, 54, 69, 0.28)', lineWidth: 2 as const,
    };
    case 'line': case 'markers': case 'step': return { color: c.accent };
    default: return candle;
  }
}

/** Crea la serie principal del tipo pedido. */
function addMainSeries(chart: IChartApi, kind: ChartType, c: Colors): ISeriesApi<SeriesType> {
  const o = mainSeriesOptions(kind, c) as never;
  switch (kind) {
    case 'bars': return chart.addSeries(BarSeries, o);
    case 'columns': return chart.addSeries(HistogramSeries, o);
    case 'area': return chart.addSeries(AreaSeries, o);
    case 'baseline': return chart.addSeries(BaselineSeries, o);
    case 'line': case 'markers': case 'step':
      return chart.addSeries(LineSeries, {
        ...(o as object), lineWidth: 2, lineType: kind === 'step' ? LineType.WithSteps : LineType.Simple,
        pointMarkersVisible: kind === 'markers', pointMarkersRadius: 3,
      });
    default: return chart.addSeries(CandlestickSeries, o);
  }
}

/** Velas Heikin Ashi: cada una promedia la anterior, como en TradingView (los indicadores siguen con las reales). */
export function heikinAshi(bars: Candle[]): Candle[] {
  const out: Candle[] = [];
  for (const b of bars) {
    const prev = out.at(-1);
    const c = (b.o + b.h + b.l + b.c) / 4;
    const o = prev ? (prev.o + prev.c) / 2 : (b.o + b.c) / 2;
    out.push({ ...b, o, c, h: Math.max(b.h, o, c), l: Math.min(b.l, o, c) });
  }
  return out;
}

/** Antepone a las velas recientes (las que se actualizan en directo) las más antiguas que traiga la historia. */
function prependOlder(older: Candle[] | undefined, recent: Candle[]): Candle[] {
  const first = recent[0]?.t;
  if (!older?.length || !first) return recent;
  const before = older.filter((c) => c.t < first);
  return before.length ? [...before, ...recent] : recent;
}

/**
 * Fechas de las velas que solo cambian de identidad cuando cambia alguna fecha: el precio en directo cambia `bars`
 * cada dos segundos, pero lo que solo depende de las fechas (marcas, dividendos, comparación) no tiene que rehacerse.
 */
function useStableDates(bars: readonly Candle[]): string[] {
  const ref = useRef<string[]>([]);
  return useMemo(() => {
    const prev = ref.current;
    if (prev.length === bars.length && bars.every((b, i) => b.t === prev[i])) return prev;
    return (ref.current = bars.map((b) => b.t));
  }, [bars]);
}

const sameBar = (a: Candle, b: Candle) => a.t === b.t && a.o === b.o && a.h === b.h && a.l === b.l && a.c === b.c;
const fmtPct = (r: number) => `${r >= 0 ? '+' : ''}${(r * 100).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;

/** Aviso de que las velas no han llegado (red o servidor), con su botón para volver a pedirlas. */
function ChartError({ text, retrying, onRetry }: { text: string; retrying: boolean; onRetry: () => void }) {
  return (
    <p className="small xp-candles__msg" role="alert">
      {text}{' '}
      <button type="button" className="btn btn--small" disabled={retrying} onClick={onRetry}>
        {retrying ? 'Reintentando…' : 'Reintentar'}
      </button>
    </p>
  );
}

/** Color de una línea fija, ya resuelto para el gráfico. */
function lineColor(l: ChartLine, c: Colors) {
  if (l.status === 'broker' || l.status === 'consensus') return resolveColor(`var(--pm-${l.status})`);
  if (l.status && l.status !== 'unknown') return resolveColor(`var(--${l.status}-fg)`);
  return l.style === 'dotted' ? c.text : c.accent;
}

interface Props {
  symbol: string;
  name: string;
  /** ISIN, para el logo de la leyenda (sin él, el que se recuerde del símbolo o las iniciales). */
  isin?: string | null;
  /** Último precio conocido, para afinar los decimales. */
  price?: number | null;
  lines: ChartLine[];
  /** Símbolo de TradingView, si lo tiene: para el enlace de abrirlo allí. */
  tvSymbol: string | null;
  /** Operaciones propias (compras y ventas) marcadas sobre la vela de su fecha. */
  marks?: ChartMark[];
  /** Disposición de varios gráficos (solo en escritorio): el botón de la barra para elegirla. */
  layout?: { value: ChartLayout; set: (l: ChartLayout) => void };
  /** En una celda de la cuadrícula, el símbolo se cambia ahí (sin ir a la ficha de otro valor). */
  onPickSymbol?: () => void;
  /** Cursor compartido con los demás gráficos de la cuadrícula. */
  sync?: ChartSync;
  /** Lo que va al principio de la barra (el nombre y el precio del valor en la ficha), para no gastar otra fila. */
  head?: ReactNode;
}

/** Disposiciones de TradingView: uno, dos (lado a lado o uno encima de otro), tres y cuatro gráficos. */
export type ChartLayout = '1' | '2' | '2v' | '3' | '4';
export const CHART_LAYOUTS: { id: ChartLayout; label: string; icon: IconName }[] = [
  { id: '1', label: '1 gráfico', icon: 'lay1' },
  { id: '2', label: '2 gráficos, lado a lado', icon: 'lay2' },
  { id: '2v', label: '2 gráficos, uno encima de otro', icon: 'lay2v' },
  { id: '3', label: '3 gráficos', icon: 'lay3' },
  { id: '4', label: '4 gráficos', icon: 'lay4' },
];

/**
 * Gráfico de velas (Lightweight Charts, de TradingView) con las herramientas de Financial Hub: intervalos
 * diario, semanal y mensual, velas o línea, medias móviles, escala lineal, logarítmica o en porcentaje,
 * periodos con su rentabilidad y dibujos guardados en la cuenta (líneas, canales, Fibonacci, formas, texto y
 * posiciones), que se seleccionan, se arrastran y se editan. Las compras de la lista y la orden salen como
 * líneas discontinuas.
 */
export function CandleChart(props: Props) {
  // La zona horaria cambia todas las fechas del eje: el gráfico se vuelve a montar con ella.
  const [zone] = useAccountPref<string>('watchlist.velas.zonaHoraria', 'local', validZone);
  const tz = zone === 'local' ? undefined : zone === 'exchange' ? sessionClose(props.symbol).tz : zone;
  return <ChartView key={tz ?? 'local'} {...props} tz={tz} />;
}

function ChartView({ symbol, name, isin, price: quoted, lines, tvSymbol, marks, layout, onPickSymbol, sync, head, tz }: Props & { tz?: string }) {
  const tzRef = useRef(tz);
  const [zone, setZone] = usePersisted<string>('watchlist.velas.zonaHoraria', 'local', validZone);
  const linesKey = JSON.stringify(lines);
  const qc = useQueryClient();
  const candlesQ = useQuery({ ...candlesQuery(symbol), refetchInterval: 60_000 });
  const drawingsQ = useQuery(drawingsQuery(symbol));
  /**
   * Hasta que los dibujos del valor se han cargado bien no se puede dibujar: guardar sobre una lista que no se
   * conoce (cargando o fallida) sustituiría en el servidor todos los dibujos anteriores (ver `drawingsSave`).
   */
  const drawingsReady = drawingsQ.isSuccess;
  const save = useMutation(drawingsSave(qc, symbol));
  const drawings = drawingsQ.data ?? NO_DRAWINGS;
  const recent = candlesQ.data?.candles ?? NO_CANDLES;
  /** Toda la historia del valor: se pide solo al alejar el gráfico hasta el principio de los cinco años. */
  const [wantAllOf, setWantAllOf] = useState<string | null>(null);
  const wantAll = wantAllOf === symbol;
  const allQ = useQuery({
    queryKey: ['candles', symbol, 'max'],
    queryFn: () => api.allCandles(symbol),
    enabled: wantAll,
    staleTime: 6 * 3_600_000,
    retry: false,
  });
  const older = allQ.data?.candles;
  // Lo antiguo se antepone a las velas recientes, que son las que se actualizan en directo.
  const candles = useMemo(() => prependOlder(older, recent), [older, recent]);
  const flat = candles.length > 0 && candles.every((c) => c.o === c.c && c.h === c.c && c.l === c.c);

  const [step, setStep] = usePersisted<Step>(STEP_KEY, 'D', (v) => STEPS.some(([s]) => s === v));
  // Los fondos solo tienen valor liquidativo diario: sin intradía.
  const intraday = isIntraday(step) && !flat;
  /**
   * Horario ampliado de TradingView: en intradía se piden también las velas de la preapertura, de después del
   * cierre y de la sesión nocturna (EE. UU.), con su fondo sombreado. Sin ese horario en la bolsa, las de siempre.
   */
  const [extHours, setExtHours] = usePersisted<boolean>(EXT_KEY, false, (v) => typeof v === 'boolean');
  const intradayQ = useQuery({
    ...intradayQuery(symbol, isIntradayInterval(step) ? step : '1h', extHours),
    enabled: intraday,
    refetchInterval: 60_000,
  });
  /** Al pasar por un intervalo intradía se piden ya sus velas: al pulsarlo salen sin esperar. */
  const warm = (s: Step) => {
    if (isIntradayInterval(s) && !flat) void qc.prefetchQuery(intradayQuery(symbol, s, extHours));
  };
  // Precio casi en directo solo del gráfico abierto (se pausa con la pestaña en segundo plano).
  const liveQ = useQuery({
    queryKey: ['live', symbol],
    queryFn: () => api.live(symbol),
    enabled: candles.length > 0 && !flat,
    refetchInterval: 2_000,
    staleTime: 1_000,
    retry: false,
  });
  const liveQuote = liveQ.data;
  useEffect(() => {
    if (!liveQuote?.price) return;
    const { price, priceTime } = liveQuote;
    type Data = { candles: Candle[]; stale: boolean };
    const put = (key: unknown[], s: 'D' | Exclude<Step, 'D' | 'W' | 'M'>, p: number, at: string | undefined, session?: Candle['s']) =>
      qc.setQueryData<Data>(key, (d) => {
        if (!d) return d;
        const next = mergeLive(d.candles, p, at, s, session);
        return next === d.candles ? d : { ...d, candles: next };
      });
    put(['candles', symbol], 'D', price, priceTime);
    if (!intraday) return;
    const iv = step as Exclude<Step, 'D' | 'W' | 'M'>;
    // Con horario ampliado, en la preapertura y después del cierre la última vela es la del precio fuera de horario.
    const phase = liveQuote.marketState;
    if (extHours && (phase === 'PRE' || phase === 'POST') && liveQuote.extPrice) {
      put(['candles', symbol, step, 'ext'], iv, liveQuote.extPrice, liveQuote.extTime, phase === 'PRE' ? 'pre' : 'post');
    } else put(extHours ? ['candles', symbol, step, 'ext'] : ['candles', symbol, step], iv, price, priceTime);
  }, [liveQuote, qc, symbol, intraday, step, extHours]);
  const [chartType, setChartType] = usePersisted<ChartType>('watchlist.velas.tipo', 'candles', (v) => CHART_TYPES.some(([t]) => t === v));
  const [scale, setScale] = usePersisted<ScaleMode>('watchlist.velas.escala', 'normal', (v) => SCALES.some(([s]) => s === v));
  const [period, setPeriod] = usePersisted<PeriodId>('watchlist.velas.periodo', '1y', (v) => PERIODS.some(([p]) => p === v));
  const [storedInd, setIndicators] = usePersisted<Indicator[]>('watchlist.velas.indicadores', DEFAULT_INDICATORS, isIndicators);
  // Lo guardado puede venir en el formato antiguo de las medias: se lee ya normalizado.
  const indicators = useMemo(() => storedInd.map((i) => normalizeIndicator(i)!), [storedInd]);
  // Quien ya tenía indicadores guardados de antes del volumen lo recibe una vez, como los nuevos.
  const prefsReady = usePrefs().isSuccess;
  const [volumeAdded, setVolumeAdded] = usePersisted<boolean>(VOLUME_ADDED_KEY, false, (v) => v === true || v === 1 || v === '1');
  useEffect(() => {
    if (!prefsReady || volumeAdded) return;
    setVolumeAdded(true);
    if (!storedInd.some((i) => i.kind === 'volume')) setIndicators([...storedInd, VOLUME_INDICATOR]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefsReady, volumeAdded]);
  const [indQuery, setIndQuery] = useState('');
  const [magnet, setMagnet] = usePersisted<boolean>('watchlist.velas.iman', false, (v) => typeof v === 'boolean');
  // Imán débil (solo pega si el punto está cerca del precio de la vela) o fuerte (siempre), como en TradingView.
  const [magnetMode, setMagnetMode] = usePersisted<'weak' | 'strong'>('watchlist.velas.imanModo', 'weak', (v) => v === 'weak' || v === 'strong');
  /** La escala de precios se abre hasta que se ven todas las líneas: compras, orden, objetivos y horizontales dibujadas. */
  const [fitLines, setFitLines] = usePersisted<boolean>('watchlist.velas.todasLineas', false, (v) => typeof v === 'boolean');
  const [stay, setStay] = useState(false);
  const [lockAll, setLockAll] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [pickedTool, setTool] = useState<Tool>('cursor');
  // Cursores de TradingView: cruz, punto, flecha y goma de borrar (un clic quita el dibujo).
  const [cursorKind, setCursorKind] = usePersisted<CursorKind>('watchlist.velas.cursor', 'cross', (v) => CURSORS.some(([k]) => k === v));
  const cursorKindRef = useRef(cursorKind);
  cursorKindRef.current = cursorKind;
  // Sin los dibujos cargados solo valen el cursor y la regla (que no guarda nada).
  const tool: Tool = drawingsReady || pickedTool === 'measure' || pickedTool === 'zoom' ? pickedTool : 'cursor';
  const [selected, setSelectedOne] = useState<string | null>(null);
  // Selección múltiple (Ctrl + clic), como en TradingView: el resto de dibujos elegidos además de «selected».
  const [multi, setMulti] = useState<string[]>([]);
  const setSelected = (id: string | null) => {
    setSelectedOne(id);
    setMulti([]);
  };
  /** Ctrl + clic: suma o quita un dibujo de la selección. */
  const toggleInSelection = (id: string) => {
    if (!selected) return setSelectedOne(id);
    if (id === selected) {
      setSelectedOne(multi[0] ?? null);
      setMulti(multi.slice(1));
    } else setMulti(multi.includes(id) ? multi.filter((x) => x !== id) : [...multi, id]);
  };
  const [pending, setPending] = useState<ChartPoint[]>([]);
  const [groupTool, setGroupTool] = useState<Record<string, DrawTool>>({});
  const [flyout, setFlyout] = useState<{ group: string; top: number } | null>(null);
  /** Menú del clic derecho: posición dentro del gráfico y precio bajo el cursor. */
  const [menu, setMenu] = useState<{ x: number; y: number; price: number | null; scale?: boolean; plus?: boolean } | null>(null);
  const [drawTpls, setDrawTpls] = usePersisted<DrawTpl[]>('watchlist.velas.plantillasDibujo', [], (v) => Array.isArray(v) && v.every(isDrawTpl));
  /** «+» que sigue al cursor junto a la escala de precios (aviso o línea horizontal a ese precio). */
  const plusRef = useRef<HTMLButtonElement>(null);
  const [inverted, setInverted] = usePersisted<boolean>('watchlist.velas.invertida', false, (v) => typeof v === 'boolean');
  // «Mover la escala a la izquierda» de TradingView: la escala de precios (y la de cada panel) a un lado u otro.
  const [side, setSide] = usePersisted<'right' | 'left'>('watchlist.velas.escalaLado', 'right', (v) => v === 'right' || v === 'left');
  const sideRef = useRef(side);
  const [scaleLeftW, setScaleLeftW] = useState(0);
  sideRef.current = side;
  const [indLabels, setIndLabels] = usePersisted<boolean>('watchlist.velas.etiquetasIndicadores', true, (v) => typeof v === 'boolean');
  const [countdown, setCountdown] = usePersisted<boolean>('watchlist.velas.cuentaAtras', true, (v) => typeof v === 'boolean');
  const menuRef = useRef<HTMLDivElement>(null);
  const [indOpen, setIndOpen] = useState(false);
  /** Desplegable abierto de la barra de arriba (intervalos, tipo de gráfico, plantillas, captura). */
  const [topMenu, setTopMenu] = useState<'step' | 'type' | 'templates' | 'camera' | 'layout' | null>(null);
  const syncRef = useRef(sync);
  syncRef.current = sync;
  const selfRef = useRef({});
  const [settings, setSettings] = usePersisted<ChartSettings>('watchlist.velas.ajustes', DEFAULT_CHART_SETTINGS, isSettings);
  const cfg = useMemo(() => ({ ...DEFAULT_CHART_SETTINGS, ...settings }), [settings]);
  const sessionBreaksRef = useRef(cfg.sessionBreaks);
  sessionBreaksRef.current = cfg.sessionBreaks;
  CUSTOM.up = cfg.up;
  CUSTOM.down = cfg.down;
  CUSTOM.grid = cfg.gridColor;
  CUSTOM.crossStyle = cfg.crossStyle;
  const surface = useChartSurface();
  /** Color de un texto de la leyenda o de la ventana de datos que se lee sobre el fondo del gráfico (A4). */
  const ink = (color: string) => legible(color, cfg.bg || surface);
  const patchSettings = (patch: Partial<ChartSettings>) => setSettings((prev) => ({ ...DEFAULT_CHART_SETTINGS, ...prev, ...patch }));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [favSteps, setFavSteps] = usePersisted<Step[]>('watchlist.velas.intervalosFavoritos', DEFAULT_FAV_STEPS, isStepList);
  /** Intervalo personalizado: el de la fuente (`step`) por `mult` (2h = 2 × 1h). Con 1, el intervalo tal cual. */
  const [mult, setMult] = usePersisted<number>('watchlist.velas.multiplo', 1, (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 1440);
  const [customSteps, setCustomSteps] = usePersisted<string[]>('watchlist.velas.intervalosPropios', [], (v) =>
    Array.isArray(v) && v.length <= 20 && v.every((x) => typeof x === 'string' && parseInterval(x) != null));
  const [customText, setCustomText] = useState('');
  /** Lo que se escribe con números sobre el gráfico para cambiar de intervalo («5», «2h»…), como en TradingView. */
  const [typedInterval, setTypedInterval] = useState<string | null>(null);
  const pickInterval = (s: Step, n = 1) => { setStep(s); setMult(n); };
  const [full, setFull] = useState(false);
  // La escala de precio se ajusta sola hasta que se estira a mano (arrastrando el eje), como el «auto» de TradingView.
  const [autoOn, setAutoOn] = useState(true);
  const touch = useMedia(TOUCH);
  const landscapePhone = useMedia(LANDSCAPE_PHONE);
  /** Pantalla completa en un móvil girado: las barras en una fila y las velas con todo el alto. */
  const row = full && landscapePhone;
  const phone = useMedia(MOBILE);
  /**
   * Con el dedo, las opciones van en una sola barra con todos los botones iguales (antes eran cuatro filas, casi
   * 200 px, antes de ver una vela): el tipo de gráfico es un botón que alterna, el lápiz abre las herramientas de
   * dibujo y, en el móvil, el intervalo es un desplegable en vez de nueve botones.
   */
  const compact = touch && !row;
  const stepSelect = phone && !row;
  /** Con el dedo la barra de dibujo va plegada tras el lápiz hasta que se pide: quita ancho y forzaba el alto. */
  const [toolsOpen, setToolsOpen] = useState(false);
  // En escritorio la barra de dibujo se pliega con su flecha de abajo (y se recuerda), como en TradingView.
  const [barFolded, setBarFolded] = usePersisted<boolean>('watchlist.velas.barraPlegada', false, (v) => typeof v === 'boolean');
  const toolsFolded = touch ? !toolsOpen && tool === 'cursor' : barFolded;
  // Herramientas favoritas: estrella en cada submenú y barra flotante con ellas.
  const [favTools, setFavTools] = usePersisted<DrawTool[]>(
    'watchlist.velas.favDibujo', [],
    (v) => Array.isArray(v) && v.every((t) => typeof t === 'string' && t in TOOL_INFO),
  );
  const toggleFav = (t: DrawTool) => setFavTools((f) => (f.includes(t) ? f.filter((x) => x !== t) : [...f, t]));
  // Con el dedo y fuera de pantalla completa, el gesto vertical es de la página (antes el gráfico se lo quedaba y
  // no se podía bajar); el horizontal desplaza el gráfico y pellizcar amplía. A pantalla completa, todo es del gráfico.
  const scrollOpts = { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: !touch || full };
  const scrollRef = useRef(scrollOpts);
  scrollRef.current = scrollOpts;
  /** El encuadre lo ha movido la persona (arrastrar, rueda, pellizcar, acercar): el periodo deja de valer. */
  const [custom, setCustom] = useState(false);
  const userMoveRef = useRef(0);
  const [rangeText, setRangeText] = useState('');
  /** Desplazamiento de la página al entrar en pantalla completa, para volver al mismo sitio al salir. */
  const enterTopRef = useRef<number | null>(null);
  /** La pantalla completa la abrió el giro del móvil (y el giro de vuelta la cierra). */
  const autoFullRef = useRef(false);
  /** Qué parte del gráfico se veía en vertical: solo se abre solo si se veía al menos la mitad. */
  const visibleRef = useRef(0);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  /** Pantalla baja (móvil en horizontal): el panel de indicadores pliega lo que ya está en el gráfico. */

  /** Precios ajustados por dividendos (hacia atrás, como Yahoo o TradingView): lo de hoy no cambia. */
  const [adjustDiv, setAdjustDiv] = usePersisted<boolean>('watchlist.velas.dividendos', false, (v) => typeof v === 'boolean');
  const dividendsQ = useQuery({
    queryKey: ['dividends', symbol],
    queryFn: () => api.dividends(symbol),
    enabled: adjustDiv && !flat,
    staleTime: 6 * 3_600_000,
    retry: false,
  });
  const dividends = adjustDiv && !flat ? dividendsQ.data?.dividends ?? NO_DIVIDENDS : NO_DIVIDENDS;
  /**
   * Comparar con un índice u otro valor: se recuerda para todos los valores. Se dibuja en % desde el primer día
   * visible (la escala en % de la librería vuelve a tomar esa base al mover o acercar el gráfico) y siempre con
   * dividendos, que es lo justo frente a un fondo de acumulación.
   */
  const [compareRaw, setCompareRaw] = usePersisted<CompareEntry[] | CompareEntry | null>('watchlist.velas.comparar', null, validCompare);
  const compares = useMemo(() => compareList(compareRaw).filter((c) => c.symbol !== symbol), [compareRaw, symbol]);
  const setCompares = (fn: (l: CompareEntry[]) => CompareEntry[]) =>
    setCompareRaw((prev) => { const l = fn(compareList(prev)); return l.length ? l : null; });
  const removeCompare = (sym: string) => setCompares((l) => l.filter((x) => x.symbol !== sym));
  const toggleCompareOverlay = (sym: string) => setCompares((l) => l.map((x) => (x.symbol === sym ? { ...x, overlay: !x.overlay } : x)));
  const [cmpOpen, setCmpOpen] = useState(false);
  /** Búsqueda de símbolos de TradingView abierta (con lo que se empezó a escribir), o `null`. */
  const [symSearch, setSymSearch] = useState<string | null>(null);
  const cmpCandlesQs = useQueries({
    queries: compares.map((c) => ({ ...candlesQuery(c.symbol), refetchInterval: false as const })),
  });
  const cmpDivQs = useQueries({
    queries: compares.map((c) => ({
      queryKey: ['dividends', c.symbol],
      queryFn: () => api.dividends(c.symbol),
      staleTime: 6 * 3_600_000,
      retry: false,
    })),
  });
  const adjCandles = useMemo(() => adjustForDividends(candles, dividends), [candles, dividends]);
  const kind: ChartType = flat && OHLC_TYPES.has(chartType) ? 'line' : chartType;
  /**
   * Toda la historia intradía que tiene la fuente (con 1 h, años; con 1 m, unas semanas): se pide la primera vez
   * que el gráfico se acerca al principio de las velas recientes, o con «Máx» o un periodo largo, como en diario.
   */
  const [wantIntraAllOf, setWantIntraAllOf] = useState<string | null>(null);
  const intraAllQ = useQuery({
    queryKey: extHours ? ['candles', symbol, step, 'max', 'ext'] : ['candles', symbol, step, 'max'],
    queryFn: () => api.allCandles(symbol, isIntradayInterval(step) ? step : '1h', extHours),
    enabled: intraday && wantIntraAllOf === `${symbol}:${step}`,
    staleTime: 30 * 60_000,
    retry: false,
  });
  const recentIntraday = intradayQ.data?.candles ?? NO_CANDLES;
  const olderIntraday = intraday ? intraAllQ.data?.candles : undefined;
  const rawIntraday = useMemo(() => prependOlder(olderIntraday, recentIntraday), [olderIntraday, recentIntraday]);
  const intradayBars = useMemo(() => adjustForDividends(rawIntraday, dividends), [rawIntraday, dividends]);
  /** Intervalo de lo que se pinta (un fondo en intradía se ve en diario). */
  const shown: Step = intraday || !isIntraday(step) ? step : 'D';
  /** Un fondo en intradía se ve en diario: entonces el multiplicador no vale (2 h no son 2 días). */
  const effMult = shown === step ? mult : 1;
  const stepText = intervalLabel(shown, effMult);
  const allBars = useMemo(
    () => groupBars(intraday ? intradayBars : aggregate(adjCandles, shown), effMult, intraday),
    [adjCandles, intradayBars, intraday, shown, effMult],
  );
  /**
   * Repetición de barras de TradingView: se elige una vela y el gráfico vuelve a ella; luego las siguientes van
   * saliendo una a una (con el botón o solas, a la velocidad elegida). Los indicadores se calculan solo con lo visible.
   */
  const [replay, setReplay] = useState<{ end: number; playing: boolean; speed: number } | null>(null);
  const [replayPick, setReplayPick] = useState(false);
  const bars = useMemo(() => {
    const shownBars = replay ? allBars.slice(0, Math.max(2, Math.min(replay.end, allBars.length))) : allBars;
    // Ruptura de línea: solo las velas que rompen el máximo o el mínimo de las tres anteriores (y los indicadores, con ellas).
    return chartType === 'linebreak' && !flat ? lineBreak(shownBars, 3) : shownBars;
  }, [allBars, replay, chartType, flat]);
  const barDates = useStableDates(bars);
  useEffect(() => {
    if (!replay?.playing) return;
    const t = setInterval(() => {
      setReplay((r) => {
        if (!r) return r;
        if (r.end >= allBars.length) return { ...r, playing: false };
        return { ...r, end: r.end + 1 };
      });
    }, 1000 / replay.speed);
    return () => clearInterval(t);
  }, [replay?.playing, replay?.speed, allBars.length]);
  // Cambiar de intervalo o de valor sale de la repetición.
  useEffect(() => { setReplay(null); setReplayPick(false); }, [shown, symbol]);
  /** La comparación va en diario, semanal y mensual (las fuentes no dan intradía de los índices con dividendos). */
  const comparing = compares.length > 0 && !intraday;
  const cmpDataKey = cmpCandlesQs.map((q) => q.dataUpdatedAt).join() + '|' + cmpDivQs.map((q) => q.dataUpdatedAt).join();
  const cmpSeries = useMemo(() => compares.map((c, i) => {
    const raw = cmpCandlesQs[i]?.data?.candles;
    const bars = !comparing || !raw?.length ? NO_CANDLES : aggregate(adjustForDividends(raw, cmpDivQs[i]?.data?.dividends ?? NO_DIVIDENDS), shown);
    return { ...c, color: COMPARE_COLORS[i % COMPARE_COLORS.length]!, bars, error: !!cmpCandlesQs[i]?.isError };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [compares, comparing, cmpDataKey, shown]);
  /** Alguno en % pasa la escala del precio a porcentaje (los superpuestos llevan la suya). */
  const cmpPercent = comparing && cmpSeries.some((c) => !c.overlay);
  // Los decimales del tick del mercado (los de los cierres), como TradingView. Se miran las velas sin ajustar:
  // las ajustadas por dividendos tienen decimales de sobra.
  const rawBars = intraday ? rawIntraday : candles;
  const precision = useMemo(() => pricePrecision(rawBars, quoted, liveQuote?.price), [rawBars, quoted, liveQuote?.price]);
  // Sin volumen (fondos, datos sin él) su panel no sale vacío.
  const withVolume = useMemo(() => hasVolume(bars), [bars]);
  const haBars = useMemo(() => (kind === 'heikin' ? heikinAshi(bars) : bars), [kind, bars]);
  const visibleInd = useMemo(
    () => indicators.filter((i) => !i.hidden && (withVolume || !NEEDS_VOLUME.has(i.kind))),
    [indicators, withVolume],
  );
  /** Cifras de cada indicador visible, por línea y alineadas con las velas. */
  const indData = useMemo(
    () => computeAll(bars, visibleInd),
    [bars, visibleInd],
  );
  /** Barras que algún indicador visible pinta más allá de la última vela (la nube de Ichimoku, 25). */
  const ahead = useMemo(() => {
    let most = 0;
    for (const values of indData.values()) for (const line of Object.values(values)) most = Math.max(most, line.length - bars.length);
    return most;
  }, [indData, bars.length]);
  const aheadRef = useRef(ahead);
  aheadRef.current = ahead;
  // Las series y los paneles se rehacen solo si cambia qué se ve o su color; los parámetros solo cambian datos.
  const indKey = visibleInd.map((i) => `${i.id}:${i.kind}:${i.color}:${paneOf(i)}:${i.on ?? ''}:${JSON.stringify(i.style ?? {})}`).join('|');
  const returns = useMemo(() => new Map(PERIODS.map(([id]) => [id, periodReturn(adjCandles, id)])), [adjCandles]);

  const rootRef = useRef<HTMLDivElement>(null);
  // Barras con una sola parada de Tab: dentro, las flechas.
  const topBarRef = useRef<HTMLDivElement>(null);
  const toolsBarRef = useRef<HTMLDivElement>(null);
  const favBarRef = useRef<HTMLDivElement>(null);
  useRovingToolbar(topBarRef);
  useRovingToolbar(toolsBarRef);
  useRovingToolbar(favBarRef);
  /** Si el dispositivo comparte archivos (móvil): el botón de la barra comparte en vez de descargar. */
  const [shareable] = useState(canShareFiles);
  const stageRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<SeriesType> | null>(null);
  const primRef = useRef(new DrawingsPrimitive());
  // Cuenta atrás hasta el cierre de la vela (con la sesión abierta), bajo la etiqueta del último precio.
  const cdLive = useRef<{ on: boolean; open: boolean; step: Step; symbol: string; mult: number; last?: string }>({ on: true, open: false, step: 'D', symbol: '', mult: 1 });
  cdLive.current = { on: countdown, open: liveQuote?.marketState === 'REGULAR', step: shown, symbol, mult: effMult, last: bars.at(-1)?.t };
  const countdownRef = useRef<CountdownPrimitive | null>(null);
  const breaksRef = useRef(new SessionBreaksPrimitive());
  const extRef = useRef(new ExtendedHoursPrimitive());
  const profileRef = useRef(new VolumeProfilePrimitive());
  countdownRef.current ??= new CountdownPrimitive(() => {
    const { on, open, step: st, symbol: sym, mult: n, last: lastStart } = cdLive.current;
    if (!on || !open) return null;
    const now = new Date();
    const mins = INTRADAY_MINUTES[st];
    if (mins && n > 1 && lastStart) {
      // Intervalo personalizado: desde el principio de la última vela (las de 2 h arrancan en la apertura).
      const left = Date.parse(lastStart) + mins * n * 60_000 - now.getTime();
      return left > 0 ? left : null;
    }
    if (mins) {
      const ms = mins * 60_000;
      return ms - (now.getTime() % ms);
    }
    const { tz, h, m } = sessionClose(sym);
    const left = msToClose(now, tz, h, m);
    if (left <= 0) return null;
    if (st === 'D') return left;
    const wd = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(now);
    const day = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].indexOf(wd);
    if (st === 'W') return day < 0 ? null : left + (4 - day) * 86_400_000;
    const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now).split('-').map(Number);
    const last = new Date(Date.UTC(ymd[0]!, ymd[1]!, 0)).getUTCDate();
    return left + (last - ymd[2]!) * 86_400_000;
  });
  // Sube cada vez que se crea la serie: lo que se pinta sobre ella (las marcas) se vuelve a poner.
  const [seriesGen, bumpSeries] = useReducer((n: number) => n + 1, 0);
  // El ojo de la línea del símbolo oculta las velas (los indicadores siguen), como en TradingView.
  const [mainHidden, setMainHidden] = useState(false);
  useEffect(() => { seriesRef.current?.applyOptions({ visible: !mainHidden }); }, [mainHidden, seriesGen]);
  // Ajustes del gráfico: colores de las velas, bordes y mechas, rejilla y marca de agua del símbolo.
  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return;
    const c = themeColors();
    chart.applyOptions({
      grid: { vertLines: { visible: cfg.vertGrid, color: c.grid }, horzLines: { visible: cfg.horzGrid, color: c.grid } },
      crosshair: crosshairOptions(c),
    });
    series.applyOptions(mainSeriesOptions(kind, c));
    if (kind === 'candles' || kind === 'hollow' || kind === 'heikin') series.applyOptions({ borderVisible: cfg.borders, wickVisible: cfg.wicks });
    countdownRef.current?.setLast(barsRef.current.at(-1)?.c ?? null, (barsRef.current.at(-1)?.c ?? 0) < (barsRef.current.at(-1)?.o ?? 0) ? c.down : c.up);
    if (!cfg.watermark) return;
    const pane = chart.panes()[0];
    if (!pane) return;
    const mark = createTextWatermark(pane, {
      horzAlign: 'center', vertAlign: 'center',
      lines: [{ text: symbol.replace(/\.[A-Z]+$/, ''), color: isDarkTheme() ? 'rgba(178, 181, 190, 0.12)' : 'rgba(19, 23, 34, 0.08)', fontSize: 72, fontStyle: '600' }],
    });
    return () => { if (chartRef.current === chart) mark.detach(); };
  }, [cfg, seriesGen, kind, symbol]);
  const levelLinesRef = useRef<IPriceLine[]>([]);
  const indSeriesRef = useRef<IndSeries[]>([]);
  /** Clave de cada panel del gráfico, de arriba abajo (la del precio primero). */
  const paneKeysRef = useRef<string[]>([MAIN_PANE]);
  const applyStretchRef = useRef<() => void>(() => {});
  const [paneHeights, setPaneHeights] = usePersisted<Record<string, number>>('watchlist.velas.alturas', NO_HEIGHTS, isHeights);
  const [maxPane, setMaxPane] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const live2 = useRef({ maxPane, collapsed, paneHeights });
  live2.current = { maxPane, collapsed, paneHeights };
  /** El panel de cada oscilador visible (id → su elemento): su leyenda va dentro de él, no arriba del todo. */
  const [subPanes, setSubPanes] = useState<Map<string, HTMLElement>>(() => new Map());
  /** Cambia cuando un panel cambia de alto (al girar, al arrastrar el separador): recoloca las leyendas. */
  const [paneGen, bumpPanes] = useReducer((n: number) => n + 1, 0);
  const datesRef = useRef<string[]>([]);
  // Separadores de sesión: se encienden o apagan desde los ajustes sin esperar a que cambien las velas.
  useEffect(() => { breaksRef.current.set(datesRef.current, cfg.sessionBreaks && isIntraday(shown)); }, [cfg.sessionBreaks, shown]);
  const barsRef = useRef<Candle[]>([]);
  const fittedRef = useRef(false);
  /** Encuadre pendiente de que el gráfico tenga ancho. */
  const needFitRef = useRef(false);
  const fitRef = useRef<() => void>(() => {});
  /** Serie que tiene cargadas las velas: si es otra (gráfico recién creado), se cargan enteras. */
  const dataSeriesRef = useRef<ISeriesApi<SeriesType> | null>(null);
  /** Precios que la escala debe abarcar (con «Ver todas las líneas»), o null. */
  const fitPricesRef = useRef<number[] | null>(null);
  const stepRef = useRef(step);
  const savedRangeRef = useRef<LogicalRange | null>(null);
  const legendRef = useRef<((i: number | null) => void) | null>(null);
  /** Ventana de datos: la vela bajo el cursor, como la leyenda. */
  const dataRef = useRef<((i: number | null) => void) | null>(null);
  const [sideOpen, setSideOpen] = useState<'objects' | 'data' | null>(null);
  const undoRef = useRef<ChartDrawing[][]>([]);
  const redoRef = useRef<ChartDrawing[][]>([]);

  /** Guarda los dibujos y apunta el estado anterior para deshacer. */
  const commit = (next: ChartDrawing[]) => {
    if (!drawingsReady) return;
    undoRef.current = [...undoRef.current.slice(-99), drawings];
    redoRef.current = [];
    save.mutate(next);
    rerender();
  };
  const undo = () => {
    if (!drawingsReady) return;
    const prev = undoRef.current.at(-1);
    if (!prev) return;
    undoRef.current = undoRef.current.slice(0, -1);
    redoRef.current = [...redoRef.current, drawings];
    save.mutate(prev);
    setSelected(null);
    rerender();
  };
  const redo = () => {
    if (!drawingsReady) return;
    const next = redoRef.current.at(-1);
    if (!next) return;
    redoRef.current = redoRef.current.slice(0, -1);
    undoRef.current = [...undoRef.current, drawings];
    save.mutate(next);
    setSelected(null);
    rerender();
  };

  const create = (type: ChartDrawingType, pts: ChartPoint[]) => {
    let points = pts;
    if (type === 'long' || type === 'short') {
      // Objetivo a un 5 % y stop a un 2,5 % de la entrada; se ajustan arrastrando sus puntos.
      const e = pts[0]!;
      const s = type === 'long' ? 1 : -1;
      const ahead = shown === 'W' ? 8 : shown === 'M' ? 4 : 20;
      const end = fromLogical(datesRef.current, toLogical(datesRef.current, e.t, shown) + ahead, shown);
      points = [e, { t: end, p: round7(e.p * (1 + 0.05 * s)) }, { t: e.t, p: round7(e.p * (1 - 0.025 * s)) }];
    }
    const tpl = drawTpls.find((t) => t.type === type && t.def);
    const d: ChartDrawing = {
      id: newDrawingId(), type, points,
      ...(TEXT_TYPES.has(type) ? { text: type === 'emoji' ? '👍' : DEFAULT_TEXT } : {}),
      ...(tpl ? Object.fromEntries(Object.entries(tplStyle(tpl)).filter(([, v]) => v !== undefined)) : {}),
    };
    if (type === 'anchoredtext') {
      // Texto anclado: se queda en su sitio de la pantalla (fracción del panel) aunque se mueva el gráfico.
      const prim = primRef.current;
      const xy = prim.xy(points[0]!);
      if (xy && prim.width && prim.height) d.levels = [round7(xy[0] / prim.width), round7(xy[1] / prim.height)];
    }
    commit([...drawings, d]);
    setPending([]);
    if (!stay || TEXT_TYPES.has(type)) {
      setTool('cursor');
      setSelected(d.id);
    }
  };

  // Lo último de cada estado para los manejadores del gráfico, que se suscriben una sola vez.
  /** Avisos de precio de este valor: líneas en el gráfico que se arrastran para cambiar el precio. */
  const priceAlerts = usePriceAlerts();
  // Solo los de precio fijo van como línea en el gráfico (los de línea de tendencia o indicador no tienen precio fijo).
  const myAlerts = useMemo(() => priceAlerts.alerts.filter((a) => a.symbol === symbol && (a.kind ?? 'price') === 'price'), [priceAlerts.alerts, symbol]);
  /** Precio con el que abrir el diálogo de aviso (undefined: cerrado). */
  const [alertAt, setAlertAt] = useState<number | null | undefined>(undefined);
  /** Línea de tendencia con el diálogo de aviso abierto. */
  const [lineAlert, setLineAlert] = useState<ChartDrawing | null>(null);
  const alertLinesRef = useRef(new Map<string, IPriceLine>());
  /** Aviso elegido con el dedo: el primer toque lo elige (el gráfico deja de pasar el gesto a la página) y luego se arrastra. */
  const [alertSel, setAlertSel] = useState<string | null>(null);
  /** Abre el menú del gráfico en un punto (lo usa la pulsación larga, que en el iPhone no da «contextmenu»). */
  const menuAtRef = useRef<(x: number, y: number) => void>(() => {});
  /** Avisos movidos cuyo guardado aún no ha vuelto: el siguiente arrastre parte de ellos y no de la lista vieja. */
  const movedAlertsRef = useRef(new Map<string, PriceAlert>());
  const moveAlert = (id: string, to: number) => {
    const cur = liveQuote?.price ?? quoted ?? bars.at(-1)?.c ?? null;
    const next = withMoves(priceAlerts.alerts, movedAlertsRef.current).map((a): PriceAlert => (a.id !== id ? a : {
      ...a, price: Math.round(to * 10 ** precision) / 10 ** precision, op: cur != null && to > cur ? 'above' : 'below',
    }));
    const moved = next.find((a) => a.id === id);
    if (moved) movedAlertsRef.current.set(id, moved);
    priceAlerts.save(next).then(
      () => toast(`Aviso movido a ${esFixed(to, precision)}`),
      () => {
        movedAlertsRef.current.delete(id);
        toast('No se ha podido mover el aviso', { kind: 'error' });
      },
    );
  };
  const live = useRef({ tool, pending, drawings, selected, multi, magnet, magnetMode, lockAll, hidden, step: shown, alerts: myAlerts, alertSel });
  live.current = { tool, pending, drawings, selected, multi, magnet, magnetMode, lockAll, hidden, step: shown, alerts: myAlerts, alertSel };
  const replayPickRef = useRef(false);
  replayPickRef.current = replayPick;
  const startReplay = (end: number) => {
    setReplayPick(false);
    if (end >= 2 && end < allBars.length) setReplay({ end, playing: false, speed: 1 });
  };
  const act = useRef({ commit, create, moveAlert, setAlertSel, startReplay, toggleInSelection });
  act.current = { commit, create, moveAlert, setAlertSel, startReplay, toggleInSelection };

  const hasData = candles.length > 0;
  // Lee si la escala sigue en automático tras arrastrar, girar la rueda o hacer doble clic en el eje.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const read = () => requestAnimationFrame(() => {
      const opts = chartRef.current?.priceScale(sideRef.current).options();
      if (opts) setAutoOn(opts.autoScale);
    });
    box.addEventListener('pointerup', read);
    box.addEventListener('wheel', read, { passive: true });
    box.addEventListener('dblclick', read);
    return () => {
      box.removeEventListener('pointerup', read);
      box.removeEventListener('wheel', read);
      box.removeEventListener('dblclick', read);
    };
  }, [hasData]);
  const kindRef = useRef(kind);
  kindRef.current = kind;
  // Gráfico y serie: se crean de nuevo si cambia el tipo (velas o línea), conservando el encuadre.
  useEffect(() => {
    const box = boxRef.current;
    if (!box || !hasData) return;
    const colors = themeColors();
    const chart = createChart(box, {
      autoSize: true,
      // El logo de TradingView dentro del gráfico es la atribución que pide su licencia.
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: colors.text, fontFamily: chartFont(), fontSize: 12, attributionLogo: true, panes: { separatorColor: colors.grid, separatorHoverColor: 'rgba(41, 98, 255, 0.4)', enableResize: true } },
      grid: { vertLines: { color: colors.grid }, horzLines: { color: colors.grid } },
      rightPriceScale: { borderColor: colors.scaleBorder, visible: sideRef.current === 'right' },
      leftPriceScale: { borderColor: colors.scaleBorder, visible: sideRef.current === 'left' },
      // Al girar o cambiar el tamaño se conservan las mismas fechas a la vista: «1A» sigue siendo un año.
      timeScale: { borderColor: colors.scaleBorder, rightOffset: RIGHT_OFFSET, minBarSpacing: 0.05, lockVisibleTimeRangeOnResize: true },
      handleScroll: scrollRef.current,
      crosshair: { mode: CrosshairMode.Normal, ...crosshairOptions(colors) },
      localization: { locale: 'es-ES', percentageFormatter: (p: number) => `${esFixed(p, 2)} %` },
    });
    const series = addMainSeries(chart, kind, colors);
    const prim = primRef.current;
    prim.colors = { text: colors.text, up: colors.up, down: colors.down };
    // Las primitivas sobre la serie, en este orden de pintado; se sueltan todas al destruir el gráfico.
    const primitives = [prim, countdownRef.current!, extRef.current, breaksRef.current, profileRef.current];
    for (const p of primitives) series.attachPrimitive(p);
    // La escala automática abarca además las líneas fijas cuando se pide verlas todas.
    series.applyOptions({
      autoscaleInfoProvider: (base: () => AutoscaleInfo | null) => {
        let info = base();
        // Columnas: la escala se ajusta a lo que se ve (como TradingView), no desde 0, y las barras bajan hasta el borde.
        if (kind === 'columns') {
          const r = chart.timeScale().getVisibleLogicalRange();
          const seen = r ? barsRef.current.slice(Math.max(0, Math.floor(r.from)), Math.ceil(r.to) + 1) : [];
          if (seen.length) info = { ...info, priceRange: { minValue: Math.min(...seen.map((b) => b.c)), maxValue: Math.max(...seen.map((b) => b.c)) } };
        }
        const extra = fitPricesRef.current;
        if (!info?.priceRange || !extra?.length) return info;
        const { minValue, maxValue } = info.priceRange;
        return { ...info, priceRange: { minValue: Math.min(minValue, ...extra), maxValue: Math.max(maxValue, ...extra) } };
      },
    });
    chartRef.current = chart;
    seriesRef.current = series;
    bumpSeries();
    fittedRef.current = false;
    const onSize = (width: number) => {
      if (width > 0 && needFitRef.current) {
        needFitRef.current = false;
        fitRef.current();
      }
    };
    chart.timeScale().subscribeSizeChange(onSize);

    // Tema claro/oscuro: se repintan los colores al cambiarlo.
    const retheme = () => {
      const c = themeColors();
      chart.applyOptions({
        layout: { textColor: c.text, panes: { separatorColor: c.grid } },
        grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
        rightPriceScale: { borderColor: c.scaleBorder },
        leftPriceScale: { borderColor: c.scaleBorder },
        timeScale: { borderColor: c.scaleBorder },
        crosshair: crosshairOptions(c),
      });
      series.applyOptions(mainSeriesOptions(kind, c));
      prim.colors = { text: c.text, up: c.up, down: c.down };
      prim.update();
    };
    const observer = new MutationObserver(retheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    const media = matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', retheme);

    /** Punto del gráfico (fecha y precio) en unas coordenadas del panel; con el imán, pegado a la vela. */
    const pointAt = (x: number, y: number, snap: boolean, logical?: number | null): ChartPoint | null => {
      const l = logical ?? chart.timeScale().coordinateToLogical(x);
      const p = series.coordinateToPrice(y);
      if (l == null || p == null) return null;
      const bar = snap && live.current.magnet ? barsRef.current[Math.round(l)] : undefined;
      let price: number = p;
      if (bar) {
        const near = snapPrice(bar, p);
        const ny = series.priceToCoordinate(near);
        // El débil solo pega a menos de WEAK_MAGNET_PX píxeles del precio de la vela.
        if (live.current.magnetMode === 'strong' || (ny != null && Math.abs(ny - y) <= WEAK_MAGNET_PX)) price = near;
      }
      return { t: fromLogical(datesRef.current, l, live.current.step), p: round7(price) };
    };
    /** Dibujo bajo el puntero: primero las asas del seleccionado y luego los dibujos, del de encima al de abajo. */
    let slop = 0; // TOUCH_SLOP mientras se usa el dedo
    const hitTest = (x: number, y: number): { id: string; handle: number | null } | null => {
      const L = live.current;
      if (L.hidden) return null;
      const all = prim.drawings;
      const sel = all.find((d) => d.id === L.selected);
      if (sel && sel.type !== 'text' && sel.type !== 'anchoredtext' && prim.visible(sel)) {
        const i = prim.geo(sel).handles.findIndex((h) => !!h && Math.hypot(h[0] - x, h[1] - y) <= HANDLE_PX + slop);
        if (i >= 0) return { id: sel.id, handle: i };
      }
      for (let k = all.length - 1; k >= 0; k--) {
        const d = all[k]!;
        if (!prim.visible(d)) continue;
        const g = prim.geo(d);
        const near = HIT_PX + slop + (d.width ?? 2) / 2;
        if (g.lines.some((s) => distToSegment(x, y, ...s) <= near) || g.areas.some((a) => insidePolygon(x, y, a))) {
          return { id: d.id, handle: null };
        }
      }
      return null;
    };
    const local = (e: PointerEvent): [number, number] => {
      const rect = box.getBoundingClientRect();
      // Con la escala a la izquierda, las coordenadas del gráfico empiezan donde acaba ella.
      return [e.clientX - rect.left - chart.priceScale('left').width(), e.clientY - rect.top];
    };
    // Fuera del panel de precios (en los ejes) no se dibuja ni se selecciona.
    // Con osciladores debajo, solo cuenta el panel de arriba.
    const inPane = (x: number, y: number) =>
      x >= 0 && y >= 0 && x <= chart.timeScale().width() && y <= (chart.panes()[0]?.getHeight() ?? box.clientHeight - chart.timeScale().height());

    const onClick = (x: number, y: number) => {
      const L = live.current;
      if (replayPickRef.current) {
        const l = chart.timeScale().coordinateToLogical(x);
        if (l != null) act.current.startReplay(Math.round(l) + 1);
        return;
      }
      if (L.tool === 'cursor') {
        if (cursorKindRef.current === 'eraser') return;
        setSelected(hitTest(x, y)?.id ?? null);
        return;
      }
      const point = pointAt(x, y, true);
      if (!point) return;
      if (L.tool === 'zoom') {
        // Zona de zoom de TradingView: dos clics marcan las fechas que pasan a ocupar todo el gráfico.
        const m = prim.measure;
        if (m && !m.done) {
          const l1 = toLogical(datesRef.current, m.a.t, live.current.step);
          const l2 = toLogical(datesRef.current, point.t, live.current.step);
          if (Math.abs(l2 - l1) >= 2) chart.timeScale().setVisibleLogicalRange({ from: Math.min(l1, l2), to: Math.max(l1, l2) });
          prim.measure = null;
          prim.update();
          setTool('cursor');
        } else {
          prim.measure = { a: point, b: point, done: false };
          prim.update();
        }
        return;
      }
      if (L.tool === 'measure') {
        const m = prim.measure;
        prim.measure = m && !m.done ? { ...m, b: point, done: true } : { a: point, b: point, done: false };
        prim.update();
        return;
      }
      // La trayectoria se termina con un doble clic (un clic encima del último punto) o con Intro.
      const last = L.pending.at(-1);
      const lastXY = last ? prim.xy(last) : null;
      if (L.tool === 'path' && L.pending.length >= 2 && lastXY && Math.hypot(lastXY[0] - x, lastXY[1] - y) < 8) {
        act.current.create('path', L.pending);
        return;
      }
      if (L.tool === 'brush') return;
      const pts = [...L.pending, point];
      if (pts.length < TOOL_CLICKS[L.tool]) setPending(pts);
      else act.current.create(L.tool, pts);
    };
    const onCrosshair = (param: MouseEventParams<Time>) => {
      const i = param.logical == null ? null : Math.round(param.logical);
      legendRef.current?.(i != null && i >= 0 && i < barsRef.current.length ? i : null);
      dataRef.current?.(i != null && i >= 0 && i < barsRef.current.length ? i : null);
      // Solo lo que mueve la persona se pasa a los demás gráficos (lo que llega de ellos no rebota).
      if (param.sourceEvent && i != null && i >= 0 && i < barsRef.current.length) syncRef.current?.emit(selfRef.current, barsRef.current[i]!.t);
      const L = live.current;
      const plus = plusRef.current;
      if (plus) {
        const pt = param.point;
        const price = pt ? series.coordinateToPrice(pt.y) : null;
        const touchEvent = param.sourceEvent && 'touches' in (param.sourceEvent as object);
        if (!pt || price == null || L.tool !== 'cursor' || (param.paneIndex ?? 0) !== 0 || touchEvent || !barsRef.current.length) {
          if (!plus.matches(':hover')) plus.hidden = true;
        } else {
          const w = chart.priceScale(sideRef.current).width();
          plus.hidden = false;
          plus.style.top = `${Math.round(pt.y - 9)}px`;
          plus.style.left = sideRef.current === 'left' ? `${w + 2}px` : '';
          plus.style.right = sideRef.current === 'left' ? '' : `${w + 2}px`;
          plus.dataset.price = String(price);
        }
      }
      if (!param.point) return;
      if ((L.tool === 'measure' || L.tool === 'zoom') && prim.measure && !prim.measure.done) {
        const b = pointAt(param.point.x, param.point.y, true, param.logical);
        if (b) prim.measure = { ...prim.measure, b };
        prim.update();
      } else if (L.tool !== 'cursor' && L.tool !== 'measure' && L.tool !== 'zoom' && L.pending.length) {
        const cursor = pointAt(param.point.x, param.point.y, true, param.logical);
        prim.preview = cursor ? { type: L.tool, points: [...L.pending, cursor] } : null;
        prim.update();
      }
    };

    // Los clics se leen del puntero y no de subscribeClick: el gráfico se traga el segundo clic si llega
    // rápido (lo toma por un doble clic fallido), y al dibujar se hacen clics seguidos en sitios distintos.
    // Un arrastre no cuenta como clic: mueve el gráfico o, si empieza en un dibujo, el dibujo. Para eso se
    // apaga el desplazamiento del gráfico antes de que lo vea (escucha el ratón, que llega después del puntero).
    let down: { x: number; y: number } | null = null;
    let drag: {
      d: ChartDrawing; handle: number | null; l0: number; p0: number; x0: number; y0: number; next: ChartDrawing | null; clone?: boolean;
      /** Id del dibujo pulsado con Ctrl (si no se arrastra, entra o sale de la selección). */
      src?: string;
      /** Varios dibujos seleccionados que se mueven a la vez. */
      group?: ChartDrawing[]; moved?: ChartDrawing[];
    } | null = null;
    let alertDrag: { id: string; to: number | null } | null = null;
    // Mantener pulsado el gráfico con el dedo abre su menú (aviso de precio en ese punto, dibujar…).
    let press: number | undefined;
    const cancelPress = () => { window.clearTimeout(press); press = undefined; };
    // Con el dedo, una herramienta de dos puntos se dibuja arrastrando (del primer punto al segundo), como en
    // TradingView para móvil; tocar dos veces sigue valiendo.
    let sketch: ChartPoint | null = null;
    // Pincel: se pinta arrastrando; cada punto, a unos píxeles del anterior.
    let brush: { pts: ChartPoint[]; last: [number, number] } | null = null;
    const onDown = (e: PointerEvent) => {
      rootRef.current?.focus({ preventScroll: true });
      down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
      slop = e.pointerType === 'touch' ? TOUCH_SLOP : 0;
      const L = live.current;
      if (!down) return;
      if (L.tool === 'brush') {
        const [x, y] = local(e);
        const pt = inPane(x, y) ? pointAt(x, y, false) : null;
        if (pt) {
          brush = { pts: [pt], last: [x, y] };
          chart.applyOptions({ handleScroll: false, handleScale: false });
        }
        return;
      }
      if (L.tool !== 'cursor') {
        const [x, y] = local(e);
        if (e.pointerType === 'touch' && L.tool !== 'measure' && L.tool !== 'zoom' && !L.pending.length && TOOL_CLICKS[L.tool] === 2 && inPane(x, y)) {
          sketch = pointAt(x, y, true);
          if (sketch) chart.applyOptions({ handleScroll: false, handleScale: false });
        }
        return;
      }
      const [x, y] = local(e);
      if (!inPane(x, y)) return;
      // Una línea de aviso de precio se coge y se arrastra a otro precio.
      const grab = live.current.alerts.find((a) => {
        const ay = series.priceToCoordinate(a.price);
        return ay != null && Math.abs(ay - y) <= Math.max(6, slop);
      });
      // Con el dedo, en el gráfico de la ficha (que deja pasar el gesto vertical a la página), el primer toque
      // elige la línea; ya elegida, se arrastra.
      const pageScrolls = e.pointerType === 'touch' && getComputedStyle(box.closest('.xp-candles__chart') ?? box).touchAction !== 'none';
      if (grab && pageScrolls && live.current.alertSel !== grab.id) {
        act.current.setAlertSel(grab.id);
        down = null;
        return;
      }
      if (!grab && live.current.alertSel) act.current.setAlertSel(null);
      if (grab) {
        alertDrag = { id: grab.id, to: null };
        chart.applyOptions({ handleScroll: false, handleScale: false });
        return;
      }
      const hit = hitTest(x, y);
      if (!hit) {
        if (e.pointerType === 'touch') {
          const { clientX, clientY } = e;
          press = window.setTimeout(() => {
            press = undefined;
            down = null;
            menuAtRef.current(clientX, clientY);
          }, 550);
        }
        return;
      }
      // Goma de borrar: pulsar un dibujo lo quita (salvo que esté bloqueado), sin seleccionarlo ni moverlo.
      if (cursorKindRef.current === 'eraser') {
        const gone = L.drawings.find((dd) => dd.id === hit.id);
        if (gone && !gone.locked && !L.lockAll) act.current.commit(L.drawings.filter((dd) => dd.id !== gone.id));
        down = null;
        return;
      }
      const ctrl = (e.ctrlKey || e.metaKey) && hit.handle == null;
      const inGroup = L.multi.length > 0 && (hit.id === L.selected || L.multi.includes(hit.id));
      if (!ctrl && !inGroup) setSelected(hit.id);
      const d = L.drawings.find((dd) => dd.id === hit.id);
      const l0 = chart.timeScale().coordinateToLogical(x);
      const p0 = series.coordinateToPrice(y);
      if (!d || l0 == null || p0 == null) return;
      // Ctrl + arrastrar clona el dibujo y se lleva la copia; Ctrl + clic lo suma a la selección (TradingView).
      if (ctrl) {
        drag = { d: { ...d, id: newDrawingId(), locked: undefined }, handle: null, l0, p0, x0: x, y0: y, next: null, clone: true, src: d.id };
        chart.applyOptions({ handleScroll: false, handleScale: false });
        return;
      }
      if (d.locked || L.lockAll) return;
      const group = inGroup && hit.handle == null
        ? L.drawings.filter((dd) => (dd.id === L.selected || L.multi.includes(dd.id)) && !dd.locked)
        : undefined;
      drag = { d, handle: hit.handle, l0, p0, x0: x, y0: y, next: null, group };
      chart.applyOptions({ handleScroll: false, handleScale: false });
    };
    const onMove = (e: PointerEvent) => {
      if (press !== undefined && down && Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y) > TOUCH_SLOP) cancelPress();
      const [x, y] = local(e);
      const L = live.current;
      if (brush) {
        if (Math.hypot(x - brush.last[0], y - brush.last[1]) < 4 || brush.pts.length >= 400) return;
        const pt = pointAt(x, y, false);
        if (!pt) return;
        brush.pts.push(pt);
        brush.last = [x, y];
        prim.preview = { type: 'brush', points: brush.pts, color: undefined };
        prim.update();
        return;
      }
      if (sketch && L.tool !== 'cursor' && L.tool !== 'measure' && L.tool !== 'zoom') {
        const cur = pointAt(x, y, true);
        prim.preview = cur ? { type: L.tool, points: [sketch, cur] } : null;
        prim.update();
        return;
      }
      if (alertDrag) {
        const p = series.coordinateToPrice(y);
        if (p == null || p <= 0) return;
        alertDrag.to = p;
        alertLinesRef.current.get(alertDrag.id)?.applyOptions({ price: p });
        return;
      }
      if (drag) {
        const l = chart.timeScale().coordinateToLogical(x);
        const p = series.coordinateToPrice(y);
        if (l == null || p == null) return;
        let next: ChartDrawing;
        if (drag.d.type === 'anchoredtext' && drag.d.levels?.length === 2 && prim.width && prim.height) {
          const [fx, fy] = drag.d.levels as [number, number];
          const clamp = (v: number) => Math.min(0.98, Math.max(0, v));
          next = { ...drag.d, levels: [round7(clamp(fx + (x - drag.x0) / prim.width)), round7(clamp(fy + (y - drag.y0) / prim.height))] };
        } else if (drag.group) {
          const dl = Math.round(l - drag.l0);
          const dp = p - drag.p0;
          const moved = drag.group.map((g) => moveDrawing(g, dl, dp, datesRef.current, L.step));
          drag.moved = moved;
          drag.next = moved.find((m) => m.id === drag!.d.id) ?? null;
          prim.drawings = L.drawings.map((dd) => moved.find((m) => m.id === dd.id) ?? dd);
          prim.update();
          return;
        } else if (drag.handle == null) next = moveDrawing(drag.d, Math.round(l - drag.l0), p - drag.p0, datesRef.current, L.step);
        else {
          const pt = pointAt(x, y, true);
          if (!pt) return;
          next = dragHandle(drag.d, drag.handle, pt);
        }
        drag.next = next;
        prim.drawings = drag.clone ? [...L.drawings, next] : L.drawings.map((d) => (d.id === next.id ? next : d));
        prim.update();
        return;
      }
      if (e.target instanceof Node && box.contains(e.target)) {
        const hit = L.tool === 'cursor' && inPane(x, y) ? hitTest(x, y) : null;
        box.dataset.hover = hit ? (hit.handle != null ? 'handle' : 'drawing') : '';
      }
    };
    const onUp = (e: PointerEvent) => {
      cancelPress();
      if (brush) {
        const pts = brush.pts;
        brush = null;
        down = null;
        prim.preview = null;
        prim.update();
        chart.applyOptions({ handleScroll: scrollRef.current, handleScale: true });
        if (e.type !== 'pointercancel' && pts.length >= 2) act.current.create('brush', pts);
        return;
      }
      if (sketch) {
        const start = sketch;
        sketch = null;
        chart.applyOptions({ handleScroll: scrollRef.current, handleScale: true });
        const L = live.current;
        const moved = !!down && Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y) > 8;
        down = null;
        prim.preview = null;
        prim.update();
        if (e.type === 'pointercancel' || L.tool === 'cursor' || L.tool === 'measure' || L.tool === 'zoom') return;
        const [x, y] = local(e);
        const end = moved ? pointAt(x, y, true) : null;
        // Un toque sin arrastrar es el primer punto, como con el ratón.
        if (end) act.current.create(L.tool, [start, end]);
        else setPending([start]);
        return;
      }
      if (alertDrag) {
        const { id, to } = alertDrag;
        alertDrag = null;
        down = null;
        chart.applyOptions({ handleScroll: scrollRef.current, handleScale: true });
        if (to != null && e.type !== 'pointercancel') act.current.moveAlert(id, to);
        act.current.setAlertSel(null);
        return;
      }
      if (drag) {
        const { next, clone, src, moved } = drag;
        drag = null;
        down = null;
        chart.applyOptions({ handleScroll: scrollRef.current, handleScale: true });
        if (moved) {
          act.current.commit(live.current.drawings.map((dd) => moved.find((m) => m.id === dd.id) ?? dd));
          return;
        }
        if (!next && clone && src && e.type !== 'pointercancel') {
          act.current.toggleInSelection(src);
          return;
        }
        if (next && clone) {
          act.current.commit([...live.current.drawings, next]);
          setSelected(next.id);
        } else if (next) act.current.commit(live.current.drawings.map((d) => (d.id === next.id ? next : d)));
        return;
      }
      if (!down || Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y) > 4) {
        down = null;
        return;
      }
      down = null;
      const [x, y] = local(e);
      if (inPane(x, y)) onClick(x, y);
    };
    // Un movimiento de la persona marca el encuadre como suyo (el periodo elegido deja de valer).
    const mark = () => { userMoveRef.current = performance.now() + 700; };
    box.addEventListener('pointerdown', mark, true);
    box.addEventListener('wheel', mark, { passive: true, capture: true });
    box.addEventListener('pointerdown', onDown, true);
    const onLeave = () => syncRef.current?.emit(selfRef.current, null);
    box.addEventListener('pointerleave', onLeave);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    chart.subscribeCrosshairMove(onCrosshair);

    return () => {
      observer.disconnect();
      media.removeEventListener('change', retheme);
      box.removeEventListener('pointerdown', mark, true);
      box.removeEventListener('wheel', mark, true);
      box.removeEventListener('pointerdown', onDown, true);
      box.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      chart.unsubscribeCrosshairMove(onCrosshair);
      chart.timeScale().unsubscribeSizeChange(onSize);
      // La ruptura de línea tiene otras barras: al entrar o salir de ella no vale el encuadre de antes.
      savedRangeRef.current = kind === 'linebreak' || kindRef.current === 'linebreak' ? null : chart.timeScale().getVisibleLogicalRange();
      levelLinesRef.current = [];
      indSeriesRef.current = [];
      // chart.remove() no avisa a las primitivas: todas viven en refs y sobreviven al gráfico. Si no se sueltan, su
      // siguiente repintado cae sobre el gráfico ya destruido («Object is disposed»); la cuenta atrás, además, deja
      // su temporizador de un segundo vivo para siempre.
      for (const p of primitives) series.detachPrimitive(p);
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, [hasData, kind, symbol]);

  const showPeriod = (id: PeriodId) => {
    setCustom(false);
    userMoveRef.current = 0;
    const chart = chartRef.current;
    const n = datesRef.current.length;
    if (!chart || !n) return;
    const base = periodBase(candles, id);
    // En intradía el periodo empieza en la primera vela de la sesión siguiente a la de referencia.
    const start = base == null ? undefined : intraday ? candles[base + 1]?.t : candles[base]!.t;
    const from = start == null ? 0 : Math.max(0, toLogical(datesRef.current, start, shown));
    // Siempre se ven unas cuantas barras, aunque el periodo sea de uno o cinco días. A la derecha cabe además
    // lo que algún indicador proyecta al futuro (la nube de Ichimoku), como en TradingView.
    chart.timeScale().setVisibleLogicalRange({ from: Math.min(from, n - 15), to: n - 1 + Math.max(RIGHT_OFFSET, aheadRef.current + 3) });
  };
  fitRef.current = () => showPeriod(period);

  // Al acercarse al principio de lo cargado (o pedir «Máx»), se trae toda la historia del valor.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const ts = chart.timeScale();
    let frame = 0;
    const onRange = (r: LogicalRange | null) => {
      if (r && performance.now() < userMoveRef.current) {
        setCustom(true);
        // Las fechas a la vista, en vez del periodo: una vez por fotograma.
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          const d = datesRef.current;
          const a = d[Math.max(0, Math.ceil(r.from))];
          const b = d[Math.min(d.length - 1, Math.floor(r.to))];
          setRangeText(a && b ? `${shortDay(a)} – ${shortDay(b)}` : '');
        });
      }
      if (!r || r.from >= 30) return;
      const s = stepRef.current;
      if (isIntraday(s)) setWantIntraAllOf(`${symbol}:${s}`);
      else setWantAllOf(symbol);
    };
    ts.subscribeVisibleLogicalRangeChange(onRange);
    return () => {
      cancelAnimationFrame(frame);
      ts.unsubscribeVisibleLogicalRangeChange(onRange);
    };
  }, [hasData, kind, symbol]);

  // Datos: se actualizan sin perder el zoom; la primera vez (o al cambiar de intervalo) se encuadra el periodo.
  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;
    chart.applyOptions({ timeScale: { timeVisible: isIntraday(shown), secondsVisible: false } });
    if (!bars.length) {
      series.setData([]);
      datesRef.current = [];
      barsRef.current = [];
      extRef.current.set([], false);
      return;
    }
    const prevFirst = datesRef.current[0];
    const prev = barsRef.current;
    const before = chart.timeScale().getVisibleLogicalRange();
    datesRef.current = bars.map((b) => b.t);
    barsRef.current = bars;
    const prim = primRef.current;
    prim.dates = datesRef.current;
    prim.closes = bars.map((b) => b.c);
    prim.step = shown;
    prim.precision = precision;
    series.applyOptions({ priceFormat: esPrice(precision) });
    const src = kind === 'heikin' ? heikinAshi(bars) : bars;
    const at = new Map(bars.map((b, i) => [b, src[i]!]));
    const point = (raw: Candle) => {
      const c = at.get(raw) ?? raw;
      return OHLC_TYPES.has(kind)
        ? { time: timeOf(c.t, tzRef.current), open: c.o, high: c.h, low: c.l, close: c.c }
        : kind === 'columns'
          ? { time: timeOf(c.t, tzRef.current), value: c.c, color: c.c >= c.o ? 'rgba(8, 153, 129, 0.5)' : 'rgba(242, 54, 69, 0.5)' }
          : { time: timeOf(c.t, tzRef.current), value: c.c };
    };
    // Precio en directo: solo cambia (o se añade) la última vela, que se actualiza sin volver a cargar toda la serie.
    // La primera vela se compara entera: al activar o quitar el ajuste por dividendos cambia todo lo anterior a la
    // última fecha ex, también la primera vela, aunque las del final (posteriores a esa fecha) sigan igual.
    const grown = bars.length - prev.length;
    const tick = dataSeriesRef.current === series && stepRef.current === shown && prev.length > 1 && (grown === 0 || grown === 1)
      && sameBar(bars[0]!, prev[0]!) && sameBar(bars[prev.length - 2]!, prev[prev.length - 2]!)
      // update() solo admite la última vela o una posterior: si la última cambió de fecha hacia atrás, se recarga todo.
      && bars[prev.length - 1]!.t === prev[prev.length - 1]!.t;
    const line = series as ISeriesApi<'Candlestick' | 'Line'>;
    let done = false;
    if (tick) {
      try {
        for (const c of bars.slice(prev.length - 1)) line.update(point(c) as never);
        done = true;
      } catch {
        // Si el gráfico rechaza la vela (p. ej. cae antes que la última que tiene), se carga la serie entera.
      }
    }
    if (!done) line.setData(bars.map(point) as never);
    dataSeriesRef.current = series;
    // Al llegar la historia antigua, las barras se anteponen: se corre el zoom para que no salte.
    const added = prevFirst && stepRef.current === shown && bars[0]!.t < prevFirst ? bars.findIndex((b) => b.t >= prevFirst) : 0;
    if (fittedRef.current && added > 0) {
      if (period === 'max') showPeriod('max');
      else if (before) chart.timeScale().setVisibleLogicalRange({ from: before.from + added, to: before.to + added });
    }
    if (!fittedRef.current || stepRef.current !== shown) {
      const saved = savedRangeRef.current;
      if (!fittedRef.current && saved && stepRef.current === shown) chart.timeScale().setVisibleLogicalRange(saved);
      // Sin ancho todavía (el detalle se está colocando), el encuadre espera a que lo tenga: si no, las velas
      // quedarían apretadas en una franja de unos píxeles.
      else if (chart.timeScale().width() === 0) needFitRef.current = true;
      else showPeriod(period);
      fittedRef.current = true;
      stepRef.current = shown;
      savedRangeRef.current = null;
    }
    prim.update();
    breaksRef.current.set(datesRef.current, sessionBreaksRef.current && isIntraday(shown));
    extRef.current.set(bars.map((b) => b.s), isIntraday(shown));
    const lastBar = bars.at(-1);
    countdownRef.current?.setLast(lastBar ? lastBar.c : null, lastBar && lastBar.c < lastBar.o ? TV.down : TV.up);
    // El gráfico puede nacer después que los datos (p. ej. velas de 5m ya guardadas y las diarias aún de camino):
    // por eso también corre al crearse, y no solo al cambiar las velas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars, kind, hasData, symbol, precision]);

  // Compras y ventas: una flecha en la vela que contiene su fecha (con velas semanales o mensuales, varias se juntan).
  const marksKey = JSON.stringify(marks ?? []);
  useEffect(() => {
    const series = seriesRef.current;
    if (!series || !marks?.length || !barDates.length) return;
    const c = themeColors();
    const days = barDates.map((t) => t.slice(0, 10));
    const grouped = new Map<string, { bar: number; side: ChartMark['side']; n: number }>();
    for (const m of marks) {
      if (m.date < days[0]!) continue;
      let lo = 0;
      let hi = days.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (days[mid]! <= m.date) lo = mid;
        else hi = mid - 1;
      }
      const key = `${lo}-${m.side}`;
      const g = grouped.get(key) ?? { bar: lo, side: m.side, n: 0 };
      g.n++;
      grouped.set(key, g);
    }
    const out: SeriesMarker<Time>[] = [...grouped.values()]
      .sort((a, b) => a.bar - b.bar)
      .map((g) => ({
        time: timeOf(barDates[g.bar]!, tzRef.current),
        position: g.side === 'buy' ? 'belowBar' : 'aboveBar',
        shape: g.side === 'buy' ? 'arrowUp' : 'arrowDown',
        color: g.side === 'buy' ? c.up : c.down,
        text: `${g.side === 'buy' ? 'C' : 'V'}${g.n > 1 ? ` ×${g.n}` : ''}`,
        size: 2,
      }));
    const plugin = createSeriesMarkers(series, out);
    // Si el gráfico ya se ha destruido (se cierra la ficha), quitar las marcas pediría un repintado sobre él:
    // «Object is disposed».
    return () => { if (seriesRef.current === series) plugin.detach(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barDates, seriesGen, marksKey]);

  // Máximo y mínimo de lo que se ve y cierre anterior, en la escala (opciones de la escala de TradingView).
  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series || (!cfg.highLow && !cfg.prevClose)) return;
    const c = themeColors();
    const made: IPriceLine[] = [];
    if (cfg.prevClose && bars.length > 1) {
      // En intradía, el cierre de la sesión anterior; en diario o más, el de la vela anterior.
      const lastDay = bars.at(-1)!.t.slice(0, 10);
      const prev = intraday ? [...bars].reverse().find((b) => b.t.slice(0, 10) < lastDay) : bars.at(-2);
      if (prev) made.push(series.createPriceLine({ price: prev.c, color: c.cross, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: 'Cierre ant.' }));
    }
    let hl: IPriceLine[] = [];
    const update = () => {
      for (const l of hl) series.removePriceLine(l);
      hl = [];
      const r = chart.timeScale().getVisibleLogicalRange();
      if (!r || !cfg.highLow) return;
      const seen = barsRef.current.slice(Math.max(0, Math.floor(r.from)), Math.ceil(r.to) + 1);
      if (!seen.length) return;
      const hi = Math.max(...seen.map((b) => b.h));
      const lo = Math.min(...seen.map((b) => b.l));
      hl = [
        series.createPriceLine({ price: hi, color: c.text, lineWidth: 1, lineStyle: LineStyle.Dotted, lineVisible: false, axisLabelVisible: true, title: 'Máx.' }),
        series.createPriceLine({ price: lo, color: c.text, lineWidth: 1, lineStyle: LineStyle.Dotted, lineVisible: false, axisLabelVisible: true, title: 'Mín.' }),
      ];
    };
    let frame = 0;
    const onRange = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); };
    update();
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
    return () => {
      cancelAnimationFrame(frame);
      if (chartRef.current !== chart) return;
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
      for (const l of [...made, ...hl]) series.removePriceLine(l);
    };
  }, [cfg.highLow, cfg.prevClose, bars, seriesGen, intraday]);

  // Dividendos como eventos de TradingView: una «D» en la base de la vela de la fecha ex.
  const eventsQ = useQuery({
    queryKey: ['dividends', symbol],
    queryFn: () => api.dividends(symbol),
    enabled: cfg.dividends && !flat,
    staleTime: 6 * 3_600_000,
    retry: false,
  });
  useEffect(() => {
    const series = seriesRef.current;
    const list = eventsQ.data?.dividends;
    if (!series || !cfg.dividends || !list?.length || !barDates.length) return;
    const days = barDates.map((t) => t.slice(0, 10));
    const out: SeriesMarker<Time>[] = [];
    for (const d of list) {
      if (d.date < days[0]! || d.date > days.at(-1)!) continue;
      const i = days.findIndex((t) => t >= d.date);
      if (i < 0) continue;
      out.push({ time: timeOf(barDates[i]!, tzRef.current), position: 'belowBar', shape: 'circle', color: '#2962FF', text: `D ${esFixed(d.amount, 3)}`, size: 1 });
    }
    out.sort((a, b) => Number(a.time) - Number(b.time) || String(a.time).localeCompare(String(b.time)));
    const plugin = createSeriesMarkers(series, out);
    return () => { if (seriesRef.current === series) plugin.detach(); };
  }, [eventsQ.data, cfg.dividends, barDates, seriesGen]);

  // Perfil de volumen del rango visible (VRVP), como indicador: el primero visible manda.
  const profileInd = visibleInd.find((i) => i.kind === 'vpvr');
  const profileKey = profileInd ? `${profileInd.params.rows}|${profileInd.params.va}|${profileInd.params.w}` : '';
  useEffect(() => {
    const [rows, va, width] = profileKey.split('|').map(Number);
    profileRef.current.set(bars, profileKey ? { rows: rows!, va: va!, width: width! } : null);
  }, [bars, profileKey, seriesGen]);

  // Indicadores: los de precio encima de las velas y cada oscilador en su panel, debajo.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    for (const r of indSeriesRef.current) for (const se of r.lines.values()) chart.removeSeries(se);
    while (chart.panes().length > 1) chart.removePane(chart.panes().length - 1);
    const order = paneOrder(visibleInd);
    // Escala de cada panel: el primero que llega se queda la derecha; los que no casan con él (un RSI de 0 a 100 en
    // el panel de un MACD, un oscilador sobre el precio) van con escala propia oculta para no aplastarse.
    const family = (d: IndicatorDef) => (d.range ? `r${d.range.join()}` : d.format === 'volume' ? 'vol' : d.pane === 'price' ? 'price' : `k${d.kind}`);
    const owner = new Map<string, string>([[MAIN_PANE, 'price']]);
    const scaleOf = new Map<string, string | undefined>();
    // Los que van sobre otro, después de aquel (para usar su escala).
    const ordered = [...visibleInd].sort((x, y) => (x.on === y.id ? 1 : y.on === x.id ? -1 : 0));
    // El perfil de volumen no tiene series: lo pinta su primitiva.
    indSeriesRef.current = ordered.filter((ind) => INDICATOR_DEFS[ind.kind].lines.length).map((ind) => {
      const def = INDICATOR_DEFS[ind.kind];
      const key = paneOf(ind);
      const pane = order.indexOf(key);
      // Sobre otro indicador va en la escala de aquel (una media del RSI, de 0 a 100), no en la del precio.
      const baseDef = ind.on ? INDICATOR_DEFS[visibleInd.find((o) => o.id === ind.on)?.kind ?? ind.kind] : def;
      const fam = family(baseDef);
      if (!owner.has(key)) owner.set(key, fam);
      const overlay = key === MAIN_PANE && !!def.overlay;
      const own = overlay || owner.get(key) !== fam ? `ov-${ind.id}` : undefined;
      // Encima de su indicador de base, en su misma escala (si este la tiene propia).
      const scaleId = ind.on && scaleOf.has(ind.on) && paneOf(visibleInd.find((o) => o.id === ind.on)!) === key ? scaleOf.get(ind.on) : own;
      scaleOf.set(ind.id, scaleId);
      const digits = def.precision ?? precision;
      const common = {
        // Como en TradingView, cada indicador marca su último valor en la escala (menos el volumen superpuesto).
        priceLineVisible: false, lastValueVisible: !overlay, crosshairMarkerVisible: false,
        ...(scaleId ? { priceScaleId: scaleId } : {}),
        priceFormat: def.format === 'volume'
          ? { type: 'volume' as const }
          : esPrice(digits),
      };
      const lines = new Map<string, ISeriesApi<'Line' | 'Histogram'>>();
      for (const l of def.lines) {
        const color = indLineColor(ind, l);
        const own = ind.style?.[l.key];
        lines.set(
          l.key,
          l.style === 'histogram'
            ? chart.addSeries(HistogramSeries, { ...common, color, visible: !own?.off }, pane)
            : chart.addSeries(LineSeries, {
                ...common, color, visible: !own?.off, lineWidth: (own?.width ?? l.width ?? 1) as 1 | 2 | 3 | 4,
                lineStyle: l.style === 'dashed' ? LineStyle.Dashed : LineStyle.Solid,
                lineVisible: l.style !== 'dots', pointMarkersVisible: l.style === 'dots', pointMarkersRadius: 1.6,
              }, pane),
        );
      }
      if (overlay) lines.values().next().value?.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
      else if (scaleId) lines.values().next().value?.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.1 } });
      // Los niveles y la escala van en la primera línea; si solo hay histograma (AO), en el histograma.
      const first = lines.get((def.lines.find((l) => l.style !== 'histogram') ?? def.lines[0]!).key)!;
      for (const v of def.levels ?? []) first.createPriceLine({ price: v, color: LEVEL_COLOR, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: '' });
      const range = def.range;
      if (range) {
        first.applyOptions({ autoscaleInfoProvider: () => ({ priceRange: { minValue: range[0], maxValue: range[1] } }) });
        // Escala fija de verdad (0 a 100 en el RSI): sin el margen de la librería, que la estiraba hasta 120.
        first.priceScale().applyOptions({ scaleMargins: { top: 0.04, bottom: 0.04 } });
      }
      let fill: BandFillPrimitive | null = null;
      if (def.fill) {
        fill = new BandFillPrimitive();
        lines.get(def.fill.a)!.attachPrimitive(fill);
      }
      // Osciladores con zona de sobrecompra y sobreventa: la franja entre las dos referencias, sombreada.
      let band: BandFillPrimitive | null = null;
      if (def.band || def.levels?.length === 2) {
        band = new BandFillPrimitive();
        first.attachPrimitive(band);
      }
      return { ind, def, lines, fill, band, pane: key, points: new Map() };
    });
    paneKeysRef.current = order;
    applyStretchRef.current();
    // Los paneles nuevos no tienen elemento hasta que la librería los pinta: se buscan en el siguiente fotograma.
    const frame = requestAnimationFrame(() => {
      if (chartRef.current !== chart) return;
      const panes = new Map<string, HTMLElement>();
      for (const r of indSeriesRef.current) {
        if (r.pane === MAIN_PANE) continue;
        const el = chart.panes()[order.indexOf(r.pane)]?.getHTMLElement();
        if (el) panes.set(r.ind.id, el);
      }
      setSubPanes(panes);
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [indKey, hasData, kind, symbol]);
  useEffect(() => {
    if (!subPanes.size) return;
    const ro = new ResizeObserver(() => bumpPanes());
    for (const el of subPanes.values()) ro.observe(el);
    return () => ro.disconnect();
  }, [subPanes]);

  useEffect(() => {
    // Las cifras de después de la última vela (la nube de Ichimoku proyectada) van en las fechas de las próximas
    // barras, las mismas en las que se coloca un dibujo hecho a la derecha de la última vela.
    const future: string[] = [];
    const timeAt = (i: number) => {
      if (i < barDates.length) return timeOf(barDates[i]!, tzRef.current);
      const k = i - barDates.length;
      while (future.length <= k) future.push(fromLogical(barDates, barDates.length + future.length, shown));
      return timeOf(future[k]!, tzRef.current);
    };
    for (const { ind, def, lines, fill, band, points } of indSeriesRef.current) {
      const values = indData.get(ind.id);
      if (!values) continue;
      for (const [key, se] of lines) {
        const next = linePoints(values[key] ?? [], bars, def.lines.find((l) => l.key === key), timeAt);
        // Con el precio en directo solo cambia el último punto (o se añade uno): se actualiza ese, sin recargar la línea.
        const tail = tailUpdate(points.get(key), next);
        let done = false;
        if (tail) {
          try {
            for (const p of tail) se.update(p);
            done = true;
          } catch {
            // Si la librería lo rechaza, se carga la línea entera.
          }
        }
        if (!done) se.setData(next);
        points.set(key, next);
      }
      if (band) {
        const [lo, hi] = def.band ?? [def.levels![0]!, def.levels![1]!];
        band.set(bars.map(() => hi), bars.map(() => lo), alpha(ind.color, 0.1));
      }
      if (fill && def.fill) fill.set(values[def.fill.a] ?? [], values[def.fill.b] ?? [], def.fill.up ?? alpha(ind.color, 0.1), def.fill.down);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [indData, indKey, hasData, kind, symbol]);

  // Los indicadores en euros (medias, bandas, ATR…) llevan los decimales del precio, que pueden afinarse después
  // de crearlos (llega el precio en directo con más cifras, o se pasa a intradía): se ponen al día aquí.
  useEffect(() => {
    for (const { def, lines } of indSeriesRef.current) {
      if (def.precision != null || def.format === 'volume') continue;
      for (const se of lines.values()) se.applyOptions({ priceFormat: esPrice(precision) });
    }
  }, [precision, indKey, hasData, kind, symbol]);

  // La escala elegida (log, %) es solo del precio. Los paneles de osciladores van siempre en escala normal:
  // los paneles nuevos heredan las opciones de la escala derecha, y en logarítmica el volumen sale saturado
  // y el MACD (con negativos) se queda en escalones. Va después del efecto que recrea los paneles.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const mode = scale === 'indexed' ? PriceScaleMode.IndexedTo100
      : cmpPercent || scale === 'percent' ? PriceScaleMode.Percentage : scale === 'log' ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal;
    chart.panes().forEach((p, i) => p.priceScale(side).applyOptions({ mode: i === 0 ? mode : PriceScaleMode.Normal, invertScale: i === 0 && inverted }));
  }, [scale, cmpPercent, hasData, kind, indKey, symbol, inverted, side]);
  // «Etiquetas de los últimos valores de los indicadores» del menú de la escala.
  useEffect(() => {
    for (const r of indSeriesRef.current) {
      const overlay = r.pane === MAIN_PANE && !!r.def.overlay;
      for (const se of r.lines.values()) se.applyOptions({ lastValueVisible: indLabels && !overlay });
    }
  }, [indLabels, indKey, hasData, kind, symbol]);

  // Las líneas de lo que se compara: «en %» en la escala del precio; «superpuesto», cada uno con su escala propia
  // (sin etiqueta en el eje, que se lee en la leyenda), como «Nueva escala de precios» de TradingView.
  useEffect(() => {
    const chart = chartRef.current;
    const from = barDates[0];
    if (!chart || !comparing || !from) return;
    const lines = cmpSeries.filter((c) => c.bars.length).map((c) => {
      const line = chart.addSeries(LineSeries, {
        color: c.color,
        lineWidth: 2,
        priceLineVisible: false,
        crosshairMarkerVisible: false,
        lastValueVisible: !c.overlay,
        priceFormat: esPrice(2),
        ...(c.overlay ? { priceScaleId: `cmp-${c.symbol}` } : {}),
      });
      if (c.overlay) line.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.1 } });
      line.setData(c.bars.filter((b) => b.t >= from).map((b) => ({ time: timeOf(b.t, tzRef.current), value: b.c })));
      return line;
    });
    return () => { if (chartRef.current === chart) for (const l of lines) chart.removeSeries(l); };
  }, [comparing, cmpSeries, barDates, seriesGen, hasData, kind, symbol]);

  // La escala a un lado u otro: todas las series que iban en la escala de precios del lado contrario se pasan a
  // la del lado elegido (las superpuestas, con escala propia oculta, se quedan como están).
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const other = side === 'left' ? 'right' : 'left';
    chart.applyOptions({ leftPriceScale: { visible: side === 'left' }, rightPriceScale: { visible: side === 'right' } });
    for (const p of chart.panes()) {
      for (const se of p.getSeries()) if ((se.options().priceScaleId ?? 'right') === other) se.applyOptions({ priceScaleId: side });
    }
    // La leyenda se aparta del ancho de la escala izquierda (se mide ya pintada).
    const raf = requestAnimationFrame(() => setScaleLeftW(side === 'left' ? chart.priceScale('left').width() : 0));
    return () => cancelAnimationFrame(raf);
  }, [side, seriesGen, hasData, kind, symbol, indKey, cmpSeries, comparing, barDates]);

  // Avisos de precio: línea de puntos con «Aviso ▲/▼»; se arrastra para cambiar el precio.
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    const color = resolveColor('var(--chart-3)');
    const lines = new Map<string, IPriceLine>();
    for (const a of myAlerts) {
      lines.set(a.id, series.createPriceLine({
        price: a.price, color, lineWidth: a.id === alertSel ? 3 : 1, lineStyle: a.id === alertSel ? LineStyle.Solid : LineStyle.Dotted, axisLabelVisible: true,
        title: `Aviso ${a.op === 'above' ? '▲' : '▼'}`,
      }));
    }
    alertLinesRef.current = lines;
    return () => {
      if (seriesRef.current !== series) return;
      for (const l of lines.values()) series.removePriceLine(l);
    };
  }, [myAlerts, alertSel, seriesGen, hasData, kind, symbol]);

  // Compras de la lista y orden: líneas discontinuas fijas.
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    for (const l of levelLinesRef.current) series.removePriceLine(l);
    const colors = themeColors();
    levelLinesRef.current = lines.map((l) => series.createPriceLine({
      price: l.price,
      color: lineColor(l, colors),
      lineWidth: 1,
      lineStyle: l.style === 'dotted' ? LineStyle.Dotted : LineStyle.Dashed, axisLabelVisible: true, title: l.title,
    }));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- las líneas cambian cuando cambia su contenido
  }, [linesKey, hasData, kind]);

  // «Ver todas las líneas»: precios de las líneas fijas y de las horizontales dibujadas que la escala debe abarcar.
  const fitKey = fitLines
    ? [...lines.map((l) => l.price), ...drawings.filter((d) => d.type === 'hline' || d.type === 'hray').map((d) => d.points[0]!.p)].join(',')
    : '';
  useEffect(() => {
    const chart = chartRef.current;
    fitPricesRef.current = fitKey ? fitKey.split(',').map(Number) : null;
    // Vuelve la escala automática (si se había estirado a mano) para que tome las líneas al momento.
    chart?.priceScale(sideRef.current).applyOptions({ autoScale: true });
  }, [fitKey, hasData, kind]);

  useEffect(() => {
    const prim = primRef.current;
    prim.drawings = drawings;
    prim.selected = selected;
    prim.multi = new Set(multi);
    prim.hidden = hidden;
    if (tool === 'cursor' || !pending.length) prim.preview = null;
    if (tool !== 'measure' && tool !== 'zoom') prim.measure = null;
    prim.update();
  }, [drawings, selected, multi, tool, pending, hidden, hasData, kind]);

  // Con el punto, la flecha o la goma no se ven las líneas de la cruz (solo sus etiquetas en los ejes con el punto).
  useEffect(() => {
    const lines = cursorKind === 'cross' || tool !== 'cursor';
    const labels = cursorKind !== 'arrow' || tool !== 'cursor';
    chartRef.current?.applyOptions({ crosshair: { vertLine: { visible: lines, labelVisible: labels }, horzLine: { visible: lines, labelVisible: labels } } });
  }, [cursorKind, tool, hasData, kind, symbol]);

  // La cruz que llega de otro gráfico de la cuadrícula, en la vela de esa fecha (o la anterior).
  useEffect(() => {
    if (!sync) return;
    return sync.on((from, t) => {
      const chart = chartRef.current;
      const series = seriesRef.current;
      if (from === selfRef.current || !chart || !series) return;
      const i = t == null ? -1 : indexAtOrBefore(barsRef.current, t);
      const b = barsRef.current[i];
      if (b) chart.setCrosshairPosition(b.c, timeOf(b.t, tzRef.current), series);
      else chart.clearCrosshairPosition();
      // La leyenda y la ventana de datos siguen a la cruz, como en TradingView.
      legendRef.current?.(b ? i : null);
      dataRef.current?.(b ? i : null);
    });
  }, [sync]);

  // A ventana completa (sin la API del navegador) la página de detrás no se desplaza.
  useEffect(() => {
    if (!full || document.fullscreenElement) return;
    const html = document.documentElement;
    const before = html.style.overflow;
    html.style.overflow = 'hidden';
    return () => { html.style.overflow = before; };
  }, [full]);

  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  useEffect(() => {
    chartRef.current?.applyOptions({ handleScroll: scrollRef.current });
  }, [touch, full, hasData, kind]);

  // Qué parte del gráfico se ve (en vertical): decide si girar el móvil lo pone a pantalla completa.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => {
      if (!matchMedia(LANDSCAPE_PHONE).matches && e) visibleRef.current = e.intersectionRatio;
    }, { threshold: [0, 0.25, 0.5, 0.75, 1] });
    io.observe(root);
    return () => io.disconnect();
  }, []);

  // Girar el móvil con el gráfico a la vista lo pone a pantalla completa (como en TradingView), salvo que se esté
  // escribiendo, dibujando o con un panel abierto; al volver a vertical se cierra y la página vuelve a donde estaba.
  // Es la de CSS: el navegador solo deja la de verdad tras un toque, y Safari del iPhone ni eso.
  const busyRef = useRef(false);
  busyRef.current = pickedTool !== 'cursor' || indOpen || !!flyout || !!menu;
  useEffect(() => {
    if (landscapePhone) {
      if (full || !rotateFullEnabled() || busyRef.current || visibleRef.current < 0.5) return;
      const a = document.activeElement;
      if (a instanceof HTMLElement && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
      if (document.querySelector('dialog[open]')) return;
      enterTopRef.current = window.scrollY;
      autoFullRef.current = true;
      setFull(true);
    } else if (autoFullRef.current) {
      autoFullRef.current = false;
      setFull(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landscapePhone]);

  // «Gráfico» del selector de la ficha con el móvil ya en horizontal: a pantalla completa (la de CSS, como al girar).
  useEffect(() => {
    const onFull = () => {
      if (full) return;
      enterTopRef.current = window.scrollY;
      autoFullRef.current = true;
      setFull(true);
    };
    window.addEventListener('ficha:chart-full', onFull);
    return () => window.removeEventListener('ficha:chart-full', onFull);
  }, [full]);

  // Alto de cada panel: el que se le dio arrastrando el separador (guardado en la cuenta) o el de serie; un panel
  // maximizado se queda todo el sitio y uno plegado, una franja. Se recalcula al girar o al cambiar de pantalla.
  applyStretchRef.current = () => {
    const chart = chartRef.current;
    if (!chart) return;
    const h = boxRef.current?.clientHeight ?? 0;
    const order = paneKeysRef.current;
    chart.panes().forEach((p, i) => {
      const k = order[i] ?? '';
      let f = i === 0 ? 1 : (paneHeights[k] ?? subStretch(h));
      if (maxPane && order.includes(maxPane)) f = k === maxPane ? 1 : 0.0001;
      else if (collapsed.includes(k)) f = 0.0001;
      p.setStretchFactor(f);
    });
  };
  useEffect(() => applyStretchRef.current(), [full, landscapePhone, paneHeights, maxPane, collapsed]);
  // Tras arrastrar un separador se guardan los altos (relativos al del precio), como TradingView.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const save = () => requestAnimationFrame(() => {
      const chart = chartRef.current;
      if (!chart || live2.current.maxPane || live2.current.collapsed.length) return;
      const panes = chart.panes();
      const main = panes[0]?.getStretchFactor() ?? 1;
      const next: Record<string, number> = {};
      panes.forEach((p, i) => { if (i > 0) next[paneKeysRef.current[i] ?? ''] = Math.round((p.getStretchFactor() / main) * 1000) / 1000; });
      const prev = live2.current.paneHeights;
      if (Object.entries(next).some(([k, v]) => Math.abs((prev[k] ?? -1) - v) > 0.01)) setPaneHeights(next);
    });
    box.addEventListener('pointerup', save);
    return () => box.removeEventListener('pointerup', save);
  }, [hasData, setPaneHeights]);

  // Al salir de pantalla completa, el gráfico vuelve a quedar donde estaba (antes caía fuera de la vista tras girar).
  const wasFull = useRef(false);
  useEffect(() => {
    if (full) {
      wasFull.current = true;
      return;
    }
    if (!wasFull.current) return;
    wasFull.current = false;
    setToolsOpen(false);
    const y = enterTopRef.current;
    enterTopRef.current = null;
    if (y == null) return;
    // Tras girar, la página tarda unos fotogramas en recolocarse: se vuelve a poner en su sitio hasta que se asienta.
    const back = () => window.scrollTo({ top: y, behavior: 'instant' as ScrollBehavior });
    requestAnimationFrame(back);
    const timers = [120, 300].map((ms) => window.setTimeout(back, ms));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [full]);

  // Un solo desplegable a la vez: al abrir un menú de la barra o un submenú se cierra el panel de comparar.
  useEffect(() => {
    if (topMenu || flyout || menu) setCmpOpen(false);
  }, [topMenu, flyout, menu]);
  // Los menús desplegables se cierran al pulsar fuera.
  useEffect(() => {
    if (!flyout && !indOpen && !menu && !cmpOpen && !topMenu) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.xp-candles__dd, [aria-haspopup="menu"]')) setTopMenu(null);
      if (!(e.target as Element).closest?.('.xp-candles__flyout, .xp-candles__panel, .xp-indmodal__backdrop, .xp-inddlg__backdrop, [data-popover]')) {
        setFlyout(null);
        setIndOpen(false);
        setCmpOpen(false);
        setMenu(null);
      }
    };
    const onLeave = () => setMenu(null);
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('blur', onLeave);
    window.addEventListener('resize', onLeave);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('blur', onLeave);
      window.removeEventListener('resize', onLeave);
    };
  }, [flyout, indOpen, menu, cmpOpen, topMenu]);

  // El menú del clic derecho no se sale del gráfico: si no cabe, se abre hacia la izquierda o hacia arriba.
  useLayoutEffect(() => {
    const el = menuRef.current;
    const stage = stageRef.current;
    if (!menu || !el || !stage) return;
    const x = menu.x + el.offsetWidth > stage.clientWidth - 4 ? Math.max(4, menu.x - el.offsetWidth) : menu.x;
    // Tampoco debajo de la barra de abajo del móvil ni fuera de la pantalla (el gráfico puede seguir más abajo).
    const bar = document.querySelector<HTMLElement>('.bottombar');
    const barTop = bar && bar.offsetHeight > 0 ? bar.getBoundingClientRect().top : window.innerHeight;
    const limit = Math.min(stage.clientHeight, barTop - stage.getBoundingClientRect().top) - 4;
    const y = menu.y + el.offsetHeight > limit ? Math.max(4, limit - el.offsetHeight) : menu.y;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.querySelector<HTMLElement>('[role=menuitem]')?.focus({ preventScroll: true });
  }, [menu]);

  const chooseTool = (t: Tool) => {
    if (!drawingsReady && t !== 'cursor' && t !== 'measure' && t !== 'zoom') return;
    const next = t !== 'cursor' && t === tool ? 'cursor' : t;
    setTool(next);
    setPending([]);
    setFlyout(null);
    if (next !== 'cursor') {
      setSelected(null);
      const group = GROUPS.find((g) => g.tools.includes(next));
      if (group) setGroupTool((m) => ({ ...m, [group.id]: next }));
    }
  };
  const selectedDrawing = hidden ? undefined : drawings.find((d) => d.id === selected);
  const patchSelected = (patch: Partial<ChartDrawing>) => {
    if (!selectedDrawing) return;
    // El estilo (color, grosor, trazo, bloqueo, visibilidad) se aplica a toda la selección; el resto, solo al principal.
    const shared = Object.keys(patch).every((k) => ['color', 'width', 'style', 'locked', 'hideOn'].includes(k));
    const ids = new Set(shared ? [selectedDrawing.id, ...multi] : [selectedDrawing.id]);
    commit(drawings.map((d) => (ids.has(d.id) ? { ...d, ...patch } : d)));
  };
  // Clonar, copiar y pegar, y el orden de pintado (traer al frente, enviar al fondo), como en TradingView.
  const clipboardRef = useRef<ChartDrawing | null>(null);
  const cloneSelected = () => {
    if (!selectedDrawing) return;
    const copy: ChartDrawing = { ...selectedDrawing, id: newDrawingId(), locked: undefined };
    commit([...drawings, copy]);
    setSelected(copy.id);
  };
  const orderSelected = (where: 'front' | 'back') => {
    if (!selectedDrawing) return;
    const rest = drawings.filter((d) => d.id !== selectedDrawing.id);
    commit(where === 'front' ? [...rest, selectedDrawing] : [selectedDrawing, ...rest]);
  };
  const removeSelected = () => {
    if (!selectedDrawing) return;
    const ids = new Set([selectedDrawing.id, ...multi]);
    commit(drawings.filter((d) => !ids.has(d.id) || (d.locked && d.id !== selectedDrawing.id)));
    setSelected(null);
  };
  // Confirmación de la app (la nativa sacaba de la pantalla completa en el móvil). Quita también la medición.
  const removeAll = async () => {
    if (!drawings.length) return;
    const many = drawings.length > 1;
    const ok = await confirmAction({
      title: many ? 'Borrar los dibujos' : 'Borrar el dibujo',
      message: many ? `Se borrarán los ${drawings.length} dibujos de este valor.` : 'Se borrará el dibujo de este valor.',
      confirmLabel: 'Borrar',
      danger: true,
    });
    if (!ok) return;
    commit([]);
    setSelected(null);
    primRef.current.measure = null;
    primRef.current.update();
  };
  const zoom = (factor: number) => {
    userMoveRef.current = performance.now() + 700;
    const ts = chartRef.current?.timeScale();
    const r = ts?.getVisibleLogicalRange();
    if (!ts || !r) return;
    ts.setVisibleLogicalRange({ from: r.to - (r.to - r.from) * factor, to: r.to });
  };
  /**
   * La imagen que se comparte o descarga, a la densidad real de la pantalla: título (nombre; ticker, intervalo y
   * fecha), la leyenda (última vela e indicadores visibles con sus cifras), el gráfico con los dibujos y sin la cruz
   * ni los botones, y un pie con la fuente y el retraso. No lleva importes tuyos: solo precios de mercado.
   */
  const buildImage = () => {
    const chart = chartRef.current;
    const shot = chart?.takeScreenshot(true, false);
    if (!chart || !shot) return null;
    const css = getComputedStyle(rootRef.current ?? document.documentElement);
    const color = (v: string, fb: string) => css.getPropertyValue(v).trim() || fb;
    const text = color('--text', '#000');
    const text2 = color('--text-2', '#666');
    const scale = shot.width / Math.max(1, boxRef.current?.clientWidth ?? shot.width);
    const date = new Date().toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
    const i = bars.length - 1;
    const bar = bars[i];
    const prev = bars[i - 1];
    const rows: { text: string; color: string }[][] = [];
    if (bar) {
      const up = !prev || bar.c >= prev.c;
      const tone = up ? color('--up', '#089981') : color('--down', '#f23645');
      const row = [{ text: `C ${priceText(bar.c)}`, color: tone }];
      if (prev) row.push({ text: `${bar.c >= prev.c ? '+' : ''}${priceText(bar.c - prev.c)} (${fmtPct((bar.c - prev.c) / prev.c)})`, color: tone });
      rows.push(row);
    }
    for (const ind of indicators) {
      if (ind.hidden) continue;
      const def = INDICATOR_DEFS[ind.kind];
      const d = def.precision ?? precision;
      const values = indData.get(ind.id);
      const row = [{ text: indicatorLabel(ind), color: ind.color }];
      for (const l of def.lines) {
        const v = values?.[l.key]?.[i];
        if (v == null) continue;
        row.push({ text: def.format === 'volume' ? fmtVolume(v) : esFixed(v, d), color: indLineColor(ind, l) });
      }
      // Sin cifra en la última vela (p. ej. volumen en un valor que no lo publica) no aporta nada a la imagen.
      if (row.length > 1) rows.push(row);
    }
    if (comparing) {
      for (const c of cmpSeries) {
        if (c.bars.length) rows.push([{ text: `vs ${c.name} (${c.overlay ? 'superpuesto' : 'en %'}, con dividendos)`, color: c.color }]);
      }
    }
    const source = liveQuote?.source;
    return composeImage({
      body: shot,
      scale,
      background: color('--surface', '#fff'),
      font: css.fontFamily,
      title: [
        { text: name, color: text, weight: 650 },
        { text: `${symbol} · ${effMult > 1 ? stepText : STEP_LABEL[shown]} · ${date}`, color: text2 },
      ],
      rows,
      footer: { text: `${source ? `Datos de ${source}` : 'Datos de mercado'} · pueden ir retrasados`, color: text2 },
    });
  };
  const imageName = () => `${symbol}-${candles.at(-1)?.t.slice(0, 10) ?? 'grafico'}.png`;
  const screenshot = () => {
    const canvas = buildImage();
    canvas?.toBlob((b) => b && downloadImage(b, imageName()), 'image/png');
  };
  const copyImage = async () => {
    const canvas = buildImage();
    if (!canvas) return;
    try {
      const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
      if (!blob) throw new Error('sin imagen');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      toast('Imagen copiada');
    } catch {
      toast('No se ha podido copiar la imagen');
    }
  };
  const share = async () => {
    const canvas = buildImage();
    if (!canvas) return;
    const how = await shareImage(canvas, imageName(), `${name} (${symbol})`);
    if (how === 'downloaded') toast('Imagen descargada');
  };
  // Safari del iPhone no pone en pantalla completa nada que no sea un vídeo, y dentro de un marco sin permiso
  // se rechaza: entonces el gráfico ocupa toda la ventana con CSS.
  const toggleFull = () => {
    autoFullRef.current = false;
    if (document.fullscreenElement) return void document.exitFullscreen();
    if (full) return setFull(false);
    const root = rootRef.current;
    enterTopRef.current = window.scrollY;
    if (typeof root?.requestFullscreen === 'function') root.requestFullscreen().catch(() => setFull(true));
    else setFull(true);
  };
  /** «Ir a» de TradingView: centra la vista en una fecha, con el mismo zoom. */
  const goToDate = (date: string) => {
    const chart = chartRef.current;
    const r = chart?.timeScale().getVisibleLogicalRange();
    if (!chart || !r || !datesRef.current.length) return;
    const at = toLogical(datesRef.current, date, shown);
    const half = (r.to - r.from) / 2;
    chart.timeScale().setVisibleLogicalRange({ from: at - half, to: at + half });
  };
  /** «auto» de TradingView: la escala de precio vuelve a ajustarse sola a lo que se ve. */
  const autoScaleNow = () => {
    const chart = chartRef.current;
    if (!chart) return;
    const on = !autoOn;
    chart.priceScale(sideRef.current).applyOptions({ autoScale: on });
    setAutoOn(on);
  };
  /** Vuelve a la vista del periodo elegido, con las escalas de precio ajustadas solas (como Alt+R en TradingView). */
  const resetView = () => {
    const chart = chartRef.current;
    if (!chart) return;
    for (const pane of chart.panes()) pane.priceScale(sideRef.current).applyOptions({ autoScale: true });
    setAutoOn(true);
    showPeriod(period);
  };
  // El doble clic en el eje de tiempo se suscribe una vez por gráfico: llama a la última versión (con el periodo y el
  // intervalo de ahora, no los de cuando se creó el gráfico), como fitRef.
  const resetViewRef = useRef(resetView);
  resetViewRef.current = resetView;
  const priceText = (p: number) => esFixed(p, precision);
  const openMenuAt = (clientX: number, clientY: number) => {
    const stage = stageRef.current?.getBoundingClientRect();
    const box = boxRef.current?.getBoundingClientRect();
    if (!stage || !box) return;
    const p = seriesRef.current?.coordinateToPrice(clientY - box.top);
    setFlyout(null);
    setIndOpen(false);
    // Sobre la escala de precios sale su propio menú, como en TradingView.
    const scaleW = chartRef.current?.priceScale(sideRef.current).width() ?? 0;
    const onScale = sideRef.current === 'left' ? clientX < box.left + scaleW : clientX > box.right - scaleW;
    setMenu({ x: clientX - stage.left, y: clientY - stage.top, price: p == null || !Number.isFinite(p) ? null : p, scale: onScale });
  };
  menuAtRef.current = openMenuAt;
  /** Línea horizontal a un precio (desde el «+» de la escala). */
  const addHLine = (p: number) => {
    const last = bars.at(-1);
    if (!last || !drawingsReady) return;
    const d: ChartDrawing = { id: newDrawingId(), type: 'hline', points: [{ t: last.t, p: round7(p) }] };
    commit([...drawings, d]);
    setSelected(d.id);
  };
  const openPlus = (e: React.MouseEvent<HTMLButtonElement>) => {
    const stage = stageRef.current?.getBoundingClientRect();
    const price = Number(e.currentTarget.dataset.price);
    if (!stage || !Number.isFinite(price)) return;
    const r = e.currentTarget.getBoundingClientRect();
    setFlyout(null);
    setMenu({ x: r.right - stage.left, y: r.bottom - stage.top + 2, price, plus: true });
  };
  const openMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    openMenuAt(e.clientX, e.clientY);
  };
  /** Ejecuta la opción del menú y lo cierra, devolviendo el foco al gráfico para seguir con el teclado. */
  const pick = (fn: () => void) => () => {
    setMenu(null);
    rootRef.current?.focus({ preventScroll: true });
    fn();
  };
  const menuKeys = (e: React.KeyboardEvent) => {
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      setMenu(null);
      rootRef.current?.focus({ preventScroll: true });
    }
  };
  const openFlyout = (group: string, el: HTMLElement) => {
    if (flyout?.group === group) return setFlyout(null);
    const top = el.getBoundingClientRect().top - (stageRef.current?.getBoundingClientRect().top ?? 0);
    setFlyout({ group, top });
  };
  // «Ir a la última vela» (»|) de TradingView: aparece al alejarse del final; y doble clic en el eje de tiempo
  // lo restablece.
  const [awayFromEnd, setAwayFromEnd] = useState<{ bottom: number; right: number } | null>(null);
  useEffect(() => {
    const chart = chartRef.current;
    const box = boxRef.current;
    if (!chart || !box) return;
    const ts = chart.timeScale();
    const check = () => {
      const r = ts.getVisibleLogicalRange();
      const away = !!r && r.to < barsRef.current.length - 2;
      setAwayFromEnd((prev) => {
        if (!away) return null;
        const next = { bottom: ts.height() + 10, right: chart.priceScale('right').width() + 10 };
        return prev && prev.bottom === next.bottom && prev.right === next.right ? prev : next;
      });
    };
    ts.subscribeVisibleLogicalRangeChange(check);
    const onDbl = (e: MouseEvent) => {
      const b = box.getBoundingClientRect();
      if (e.clientY > b.bottom - ts.height()) resetViewRef.current();
    };
    box.addEventListener('dblclick', onDbl);
    return () => {
      ts.unsubscribeVisibleLogicalRangeChange(check);
      box.removeEventListener('dblclick', onDbl);
    };
  }, [hasData, kind, symbol]);
  // Dónde está cada panel (para sus botones): se mide tras crearlos y cuando cambian de alto.
  const [paneBoxes, setPaneBoxes] = useState<{ key: string; top: number; right: number }[]>([]);
  useLayoutEffect(() => {
    const chart = chartRef.current;
    const box = boxRef.current;
    if (!chart || !box) return setPaneBoxes([]);
    const base = box.getBoundingClientRect().top;
    const right = chart.priceScale('right').width();
    const next = chart.panes().flatMap((p, i) => {
      const r = p.getHTMLElement()?.getBoundingClientRect();
      return r ? [{ key: paneKeysRef.current[i] ?? MAIN_PANE, top: Math.round(r.top - base), right }] : [];
    });
    setPaneBoxes((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, [paneGen, subPanes, maxPane, collapsed, full, hasData]);
  // «Mover a» de TradingView: al panel de arriba o de abajo (juntos), a uno nuevo, o encima del precio.
  const indMoves = (ind: Indicator): [string, () => void][] => {
    const order = paneOrder(visibleInd);
    const k = order.indexOf(paneOf(ind));
    const alone = visibleInd.filter((i) => paneOf(i) === paneOf(ind)).length === 1;
    const out: [string, () => void][] = [];
    if (k > 0) out.push([k === 1 ? 'Panel del precio (superponer)' : 'Panel de arriba', () => setIndicators(moveToPane(indicators, ind.id, order[k - 1]!))]);
    if (k >= 0 && k < order.length - 1) out.push(['Panel de abajo', () => setIndicators(moveToPane(indicators, ind.id, order[k + 1]!))]);
    if (k > 0 && !alone) out.push(['Panel nuevo encima', () => setIndicators(moveToNewPane(indicators, ind.id, 'above'))]);
    if (k === 0 || !alone) out.push(['Panel nuevo debajo', () => setIndicators(moveToNewPane(indicators, ind.id, 'below'))]);
    return out;
  };
  // Arrastrar un indicador de la leyenda: se ilumina el panel bajo el puntero y al soltar va a ese panel.
  const [dropPane, setDropPane] = useState<{ top: number; height: number } | null>(null);
  const paneAtY = (y: number) => {
    const chart = chartRef.current;
    const box = boxRef.current;
    if (!chart || !box) return null;
    const base = box.getBoundingClientRect().top;
    const panes = chart.panes();
    for (let i = 0; i < panes.length; i++) {
      const r = panes[i]!.getHTMLElement()?.getBoundingClientRect();
      if (r && y >= r.top && y <= r.bottom) return { key: paneKeysRef.current[i] ?? MAIN_PANE, top: r.top - base, height: r.height };
    }
    return null;
  };
  const dragIndicator = (ind: Indicator, y: number, drop: boolean) => {
    const at = y < 0 ? null : paneAtY(y);
    if (!drop) return setDropPane(at && at.key !== paneOf(ind) ? { top: at.top, height: at.height } : null);
    setDropPane(null);
    if (at && at.key !== paneOf(ind)) setIndicators(moveToPane(indicators, ind.id, at.key));
  };
  // Ajustes de un indicador (la rueda de su leyenda), como el diálogo de TradingView.
  const [indDialog, setIndDialog] = useState<string | null>(null);
  const updateIndicator = (id: string, patch: Partial<Indicator>) =>
    setIndicators(indicators.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  // El color de TradingView para el primero de cada tipo; si ya hay uno igual, el de la paleta para distinguirlos.
  const newIndicator = (kind: IndKind, n: number, params?: Record<string, number>, color?: string): Indicator => ({
    id: newDrawingId(), kind, params: { ...defaultParams(kind), ...params },
    color: color ?? ((!indicators.some((i) => i.kind === kind) && TV_COLORS[kind]) || IND_COLORS[n % IND_COLORS.length]!),
  });
  const addIndicator = (kind: IndKind) => setIndicators([...indicators, newIndicator(kind, indicators.length)]);
  /** Plantilla: añade lo que falte (un indicador igual que ya está no se repite, solo se vuelve a mostrar). */
  const applyTemplate = (items: (typeof TEMPLATES)[number]['items']) => {
    const next = [...indicators];
    for (const it of items) {
      const cand = newIndicator(it.kind, next.length, it.params, it.color);
      const at = next.findIndex((i) => i.kind === cand.kind && JSON.stringify(i.params) === JSON.stringify(cand.params));
      if (at >= 0) next[at] = { ...next[at]!, hidden: false };
      else next.push(cand);
    }
    setIndicators(next);
  };
  // Plantillas propias: guardan los indicadores tal cual (con sus paneles) y al cargarlas los sustituyen, como en TradingView.
  const [myTemplates, setMyTemplates] = usePersisted<SavedTemplate[]>('watchlist.velas.plantillas', NO_TEMPLATES, isTemplates);
  const [tplName, setTplName] = useState('');
  const saveTemplate = () => {
    const name = tplName.trim().slice(0, 60);
    if (!name || !indicators.length) return;
    setMyTemplates([...myTemplates.filter((t) => t.name !== name), { name, indicators }].slice(-30));
    setTplName('');
    setTopMenu(null);
    toast(`Plantilla «${name}» guardada`);
  };
  const q = fold(indQuery.trim());
  const catalog = IND_GROUPS.map(([g, label]) => ({
    g, label, items: IND_LIST.filter((d) => d.group === g && (withVolume || !NEEDS_VOLUME.has(d.kind))
      && (!q || fold(`${d.name} ${d.short} ${label}`).includes(q))),
  })).filter((c) => c.items.length);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') {
      if (full && !document.fullscreenElement && tool === 'cursor' && !selected && !indOpen) setFull(false);
      chooseTool('cursor');
      setSelected(null);
      setIndOpen(false);
      setCmpOpen(false);
      setFlyout(null);
      setTopMenu(null);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedDrawing && !selectedDrawing.locked && !lockAll) {
      e.preventDefault();
      removeSelected();
    } else if (mod && e.code === 'KeyC' && selectedDrawing) {
      clipboardRef.current = selectedDrawing;
    } else if (mod && e.code === 'KeyV' && clipboardRef.current) {
      e.preventDefault();
      const copy: ChartDrawing = { ...clipboardRef.current, id: newDrawingId(), locked: undefined };
      commit([...drawings, copy]);
      setSelected(copy.id);
    } else if (e.key === 'Enter' && tool === 'path' && pending.length >= 2) {
      e.preventDefault();
      create('path', pending);
    } else if (mod && (e.code === 'KeyZ' || e.code === 'KeyY')) {
      e.preventDefault();
      if (e.code === 'KeyY' || e.shiftKey) redo();
      else undo();
    } else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyA') {
      // Alt + A: aviso de precio al precio del cursor (o al último), como en TradingView.
      e.preventDefault();
      const at = Number(plusRef.current && !plusRef.current.hidden ? plusRef.current.dataset.price : NaN);
      setAlertAt(Number.isFinite(at) ? at : bars.at(-1)?.c ?? null);
    } else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyR') {
      e.preventDefault();
      resetView();
    } else if (e.altKey && !mod && !e.shiftKey && (e.code === 'KeyP' || e.code === 'KeyL' || e.code === 'KeyI')) {
      // Atajos de la escala de TradingView: porcentaje, logarítmica e invertir.
      e.preventDefault();
      if (e.code === 'KeyI') setInverted(!inverted);
      else {
        const m: ScaleMode = e.code === 'KeyP' ? 'percent' : 'log';
        setScale(scale === m ? 'normal' : m);
      }
    } else if (!e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && tool === 'cursor' && !selectedDrawing) {
      // Flechas: una vela atrás o adelante, como en TradingView.
      const ts = chartRef.current?.timeScale();
      if (!ts) return;
      e.preventDefault();
      ts.scrollToPosition(ts.scrollPosition() + (e.key === 'ArrowLeft' ? -1 : 1), false);
    } else if (mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      zoom(e.key === 'ArrowUp' ? 0.7 : 1 / 0.7);
    } else if (e.key === 'End' && !mod) {
      e.preventDefault();
      chartRef.current?.timeScale().scrollToRealTime();
    } else if (!e.altKey && !mod && e.key === '/') {
      // «/» abre los indicadores, como en TradingView.
      e.preventDefault();
      setIndOpen(true);
    } else if (!e.altKey && !mod && /^[0-9]$/.test(e.key) && tool === 'cursor') {
      // Escribir un número abre el cambio de intervalo con él («5» → 5 minutos, «2» y «h» → 2 horas).
      e.preventDefault();
      setTypedInterval(e.key);
    } else if (!e.altKey && !mod && /^[a-zA-Z]$/.test(e.key) && tool === 'cursor') {
      // Escribir una letra sobre el gráfico abre el buscador de valores con ella, como en TradingView.
      e.preventDefault();
      if (document.fullscreenElement) void document.exitFullscreen();
      if (onPickSymbol) onPickSymbol();
      else setSymSearch(e.key.toUpperCase());
    } else if (e.altKey && !mod) {
      const t = e.shiftKey ? (e.code === 'KeyR' ? 'rect' : undefined) : SHORTCUTS[e.code];
      if (t) {
        e.preventDefault();
        chooseTool(t);
      }
    }
  };

  /** Lo que dice el lector de pantalla del lienzo: el valor, el intervalo y la última vela con su variación. */
  const chartLabel = (() => {
    const last = bars.at(-1);
    const prev = bars.at(-2);
    const iv = effMult > 1 ? intervalTitle(shown, effMult) : STEPS.find(([s]) => s === shown)?.[2] ?? stepText;
    const head = `Gráfico de ${name}, intervalo ${iv.toLowerCase()}`;
    if (!last) return head;
    const chg = prev && prev.c ? `, variación ${fmtPct((last.c - prev.c) / prev.c)}` : '';
    return `${head}: último cierre ${esFixed(last.c, precision)}${chg}`;
  })();
  const toolTitle = (t: DrawTool) => (TOOL_INFO[t][1] ? `${TOOL_INFO[t][0]} (${TOOL_INFO[t][1]})` : TOOL_INFO[t][0]);
  // Sin instrucciones de uso de las herramientas: solo avisos de datos o de guardado.
  const notes = [
    (intraday ? intradayQ.data?.stale : candlesQ.data?.stale) && 'Datos guardados: la fuente no responde',
    save.isError && 'No se pudo guardar el dibujo',
    adjustDiv && !flat && dividendsQ.isError && 'No se pudieron cargar los dividendos: precios sin ajustar',
  ].filter((n): n is string => !!n);
  const toggle = (icon: IconName, label: string, on: boolean, onClick: () => void, disabled = false) => (
    <button type="button" className={on ? 'on' : ''} aria-pressed={on} title={label} aria-label={label} disabled={disabled} onClick={onClick}>
      <ChartIcon name={icon} />
    </button>
  );
  const flyoutGroup = flyout && GROUPS.find((g) => g.id === flyout.group);
  const periodScale = (
    <>
        <div className="xp-candles__periods" role="group" aria-label="Periodo">
          {PERIODS.map(([id, label]) => {
            const r = returns.get(id) ?? null;
            return (
              <button
                key={id}
                type="button"
                className={period === id && !custom ? 'on' : ''}
                aria-pressed={period === id && !custom}
                disabled={r == null && id !== 'max'}
                title={r == null ? 'Sin datos de tan atrás' : `${label}: ${fmtPct(r)}`}
                onClick={() => { setPeriod(id); showPeriod(id); }}
              >
                {/* Solo la etiqueta, como TradingView; la rentabilidad del rango va en el título. */}
                {label}
              </button>
            );
          })}
        </div>
        {custom && rangeText && <span className="xp-candles__range num" title="Fechas a la vista">{rangeText}</span>}
        <GoToDate onGo={goToDate} />
        <Clock tz={tz} zone={zone} onZone={setZone} />
        {/* Como TradingView: «%», «log» y «auto» como interruptores de texto, abajo a la derecha. */}
        <div className="xp-candles__scales" role="group" aria-label="Escala">
          {SCALES.filter(([s]) => s === 'log' || s === 'percent').map(([s, label, title]) => (
            <button key={s} type="button" className={scale === s ? 'on' : ''} aria-pressed={scale === s} title={title} onClick={() => setScale(scale === s ? 'normal' : s)}>
              {label}
            </button>
          ))}
          <button type="button" className={autoOn ? 'on' : ''} aria-pressed={autoOn} title="Escala automática" onClick={autoScaleNow}>auto</button>
        </div>
    </>
  );

  return (
    <div
      className={`xp-candles${full ? ' is-full' : ''}${row ? ' is-row' : ''}${compact ? ' is-compact' : ''}`}
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      style={{ '--tv-up': cfg.up, '--tv-down': cfg.down, '--scale-left': `${scaleLeftW}px` } as CSSProperties}
    >
      <div className="xp-candles__top" ref={topBarRef} role="toolbar" aria-label="Opciones del gráfico">
        {head && <div className="xp-candles__head">{head}</div>}
        {full && <BackClose onBack={toggleFull} />}
        {full && touch && (
          <button type="button" className="xp-candles__exit" aria-label="Salir de pantalla completa" onClick={toggleFull}>
            <ChartIcon name="close" /> Salir
          </button>
        )}
        {stepSelect ? (
          <select
            className="xp-candles__step-select"
            aria-label="Intervalo"
            value={effMult === 1 ? step : ''}
            onChange={(e) => {
              const next = STEPS.find(([s]) => s === e.target.value)?.[0];
              if (next) pickInterval(next);
            }}
          >
            {STEPS.map(([s, label]) => (
              <option key={s} value={s} disabled={flat && isIntraday(s)}>{label}</option>
            ))}
          </select>
        ) : (
        <>
        {/* Como TradingView: el símbolo (abre el buscador), «+» para comparar, los intervalos favoritos con un
            desplegable de todos, y el tipo de gráfico como un icono con su desplegable. */}
        <button type="button" className="xp-candles__sym" title="Buscar otro valor" onClick={() => (onPickSymbol ? onPickSymbol() : setSymSearch(''))}>
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="8" cy="8" r="5" /><path d="M12 12l4 4" /></svg>
          <span>{symbol.replace(/\.[A-Z]+$/, '')}</span>
        </button>
        <button
          type="button"
          className={`xp-candles__tb${compares.length ? ' on' : ''}`}
          data-popover
          title="Comparar o añadir símbolo"
          aria-label="Comparar o añadir símbolo"
          aria-expanded={cmpOpen}
          onClick={() => { setIndOpen(false); setCmpOpen(!cmpOpen); }}
        >
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><circle cx="9" cy="9" r="7" /><path d="M9 5.5v7M5.5 9h7" /></svg>
        </button>
        <span className="xp-candles__sep" aria-hidden="true" />
        <div className="xp-candles__steps" role="group" aria-label="Intervalo">
          {STEPS.filter(([s]) => favSteps.includes(s) || (s === step && effMult === 1)).map(([s, , title]) => (
            <button
              key={s}
              type="button"
              className={`xp-candles__tb${step === s && effMult === 1 ? ' on' : ''}`}
              aria-pressed={step === s && effMult === 1}
              title={flat && isIntraday(s) ? `${title}: los fondos solo tienen un valor al día` : title}
              disabled={flat && isIntraday(s)}
              onClick={() => pickInterval(s)}
              onPointerEnter={() => warm(s)}
              onFocus={() => warm(s)}
            >
              {STEP_SHORT[s]}
            </button>
          ))}
          {effMult > 1 && (
            <button type="button" className="xp-candles__tb on" aria-pressed title={intervalTitle(step, effMult)}>{stepText}</button>
          )}
          <button type="button" className="xp-candles__tb xp-candles__caret" data-popover aria-haspopup="menu" aria-expanded={topMenu === 'step'} title="Intervalos" aria-label="Todos los intervalos" onClick={() => setTopMenu(topMenu === 'step' ? null : 'step')}>
            <ChartIcon name="caret" />
          </button>
          {topMenu === 'step' && (
            <div className="xp-candles__dd" role="menu" aria-label="Intervalos" data-popover>
              {STEP_GROUPS.map(([label, list]) => (
                <div key={label} role="group" aria-label={label}>
                  <div className="xp-candles__dd-title">{label}</div>
                  {list.map((s) => {
                    const title = STEPS.find(([x]) => x === s)![2];
                    const fav = favSteps.includes(s);
                    return (
                      <div key={s} className={`xp-candles__dd-row${step === s && effMult === 1 ? ' on' : ''}`}>
                        <button type="button" role="menuitemradio" aria-checked={step === s && effMult === 1} disabled={flat && isIntraday(s)} onClick={() => { pickInterval(s); setTopMenu(null); }}>{title}</button>
                        <button
                          type="button"
                          className={`xp-candles__star${fav ? ' on' : ''}`}
                          title={fav ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                          aria-label={`${fav ? 'Quitar' : 'Añadir'} ${title} ${fav ? 'de' : 'a'} favoritos`}
                          aria-pressed={fav}
                          onClick={() => setFavSteps(fav ? favSteps.filter((x) => x !== s) : STEPS.map(([x]) => x).filter((x) => x === s || favSteps.includes(x)))}
                        >
                          <svg width="16" height="16" viewBox="0 0 18 18" fill={fav ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" aria-hidden="true"><path d="M9 2l2.2 4.5 4.8.7-3.5 3.4.8 4.9L9 13.2l-4.3 2.3.8-4.9L2 7.2l4.8-.7z" /></svg>
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
              <div role="group" aria-label="Personalizados">
                <div className="xp-candles__dd-title">Personalizados</div>
                {customSteps.map((txt) => {
                  const c = parseInterval(txt)!;
                  const on = step === c.step && effMult === c.n;
                  return (
                    <div key={txt} className={`xp-candles__dd-row${on ? ' on' : ''}`}>
                      <button type="button" role="menuitemradio" aria-checked={on} disabled={flat && isIntraday(c.step)} onClick={() => { pickInterval(c.step, c.n); setTopMenu(null); }}>{intervalTitle(c.step, c.n)}</button>
                      <button type="button" className="xp-candles__star" title="Quitar" aria-label={`Quitar el intervalo ${intervalTitle(c.step, c.n)}`} onClick={() => setCustomSteps(customSteps.filter((x) => x !== txt))}>
                        <ChartIcon name="close" />
                      </button>
                    </div>
                  );
                })}
                <form
                  className="xp-candles__dd-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const c = parseInterval(customText);
                    if (!c) return toast('Escribe un intervalo como 3m, 2h, 2D o 2S');
                    const txt = intervalLabel(c.step, c.n);
                    if (c.n > 1 && !customSteps.includes(txt)) setCustomSteps([...customSteps, txt]);
                    pickInterval(c.step, c.n);
                    setCustomText('');
                    setTopMenu(null);
                  }}
                >
                  <input type="text" inputMode="text" aria-label="Intervalo personalizado" placeholder="3m, 2h, 2D…" value={customText} onChange={(e) => setCustomText(e.target.value)} />
                  <button type="submit" className="btn btn--small">Añadir</button>
                </form>
              </div>
            </div>
          )}
        </div>
        <span className="xp-candles__sep" aria-hidden="true" />
        <div className="xp-candles__steps" role="group" aria-label="Tipo de gráfico">
          <button type="button" className="xp-candles__tb" data-popover aria-haspopup="menu" aria-expanded={topMenu === 'type'} title={CHART_TYPES.find(([t]) => t === kind)?.[1]} aria-label={`Tipo de gráfico: ${CHART_TYPES.find(([t]) => t === kind)?.[1]}`} onClick={() => setTopMenu(topMenu === 'type' ? null : 'type')}>
            <ChartIcon name={TYPE_ICON[kind]} />
          </button>
          {topMenu === 'type' && (
            <div className="xp-candles__dd" role="menu" aria-label="Tipo de gráfico" data-popover>
              {CHART_TYPES.map(([t, label]) => (
                <div key={t} className={`xp-candles__dd-row${kind === t ? ' on' : ''}`}>
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={kind === t}
                    disabled={flat && OHLC_TYPES.has(t)}
                    title={flat && OHLC_TYPES.has(t) ? 'Este valor solo tiene un precio al día' : undefined}
                    onClick={() => { setChartType(t); setTopMenu(null); }}
                  >
                    <ChartIcon name={TYPE_ICON[t]} /> {label}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
        <span className="xp-candles__sep" aria-hidden="true" />
        </>
        )}
        {compact ? (
          <button
            type="button"
            className="xp-candles__kind"
            title={flat ? 'Este valor solo tiene un precio al día' : kind === 'candles' ? 'Velas. Pulsa para ver la línea' : 'Línea. Pulsa para ver las velas'}
            aria-label={`Tipo de gráfico: ${kind === 'candles' ? 'velas' : 'línea'}`}
            disabled={flat}
            onClick={() => setChartType(kind === 'candles' ? 'line' : 'candles')}
          >
            <ChartIcon name={kind === 'candles' ? 'candles' : 'line'} />
          </button>
        ) : null}
        {compact && (
          <button
            type="button"
            className="xp-candles__draw"
            title="Herramientas de dibujo"
            aria-label="Herramientas de dibujo"
            aria-pressed={!toolsFolded}
            onClick={() => {
              if (toolsFolded) { setToolsOpen(true); return; }
              if (tool !== 'cursor') chooseTool('cursor');
              setToolsOpen(false);
            }}
          >
            <ChartIcon name="pencil" />
          </button>
        )}
        <button type="button" className="btn btn--small" data-popover title="Indicadores" aria-label="Indicadores" aria-expanded={indOpen} onClick={() => { setCmpOpen(false); setIndOpen(!indOpen); }}>
          <span className="xp-candles__fx" aria-hidden="true">ƒx</span><span className="xp-candles__lbl"> Indicadores</span>
        </button>
        {!compact && (
          <span className="xp-candles__steps">
            <button type="button" className="xp-candles__tb" title="Plantillas de indicadores" aria-label="Plantillas de indicadores" aria-haspopup="menu" aria-expanded={topMenu === 'templates'} onClick={() => setTopMenu(topMenu === 'templates' ? null : 'templates')}>
              <ChartIcon name="templates" />
            </button>
            {topMenu === 'templates' && (
              <div className="xp-candles__dd" role="menu" aria-label="Plantillas de indicadores">
                <form className="xp-candles__dd-form" onSubmit={(e) => { e.preventDefault(); saveTemplate(); }}>
                  <input value={tplName} onChange={(e) => setTplName(e.target.value)} placeholder="Nombre de la plantilla" aria-label="Nombre de la plantilla" maxLength={60} />
                  <button type="submit" className="btn btn--small" disabled={!tplName.trim() || !indicators.length}>Guardar</button>
                </form>
                {myTemplates.length > 0 && <div className="xp-candles__dd-title">Mis plantillas</div>}
                {myTemplates.map((t) => (
                  <div key={t.name} className="xp-candles__dd-row">
                    <button type="button" role="menuitem" onClick={() => { setIndicators(t.indicators); setTopMenu(null); }}>{t.name}</button>
                    <button type="button" className="xp-candles__star xp-candles__del" title="Borrar la plantilla" aria-label={`Borrar la plantilla ${t.name}`} onClick={() => setMyTemplates(myTemplates.filter((x) => x.name !== t.name))}>
                      <ChartIcon name="close" />
                    </button>
                  </div>
                ))}
                <div className="xp-candles__dd-title">Predefinidas</div>
                {TEMPLATES.map((t) => (
                  <div key={t.id} className="xp-candles__dd-row">
                    <button type="button" role="menuitem" title={t.title} onClick={() => { applyTemplate(t.items); setTopMenu(null); }}>{t.label}</button>
                  </div>
                ))}
              </div>
            )}
          </span>
        )}
        {!compact && (
          <button type="button" className="xp-candles__tb" title="Crear un aviso de precio" onClick={() => setAlertAt(bars.at(-1)?.c ?? null)}>
            <ChartIcon name="bell" /><span className="xp-candles__lbl"> Alerta</span>
          </button>
        )}
        {!compact && (
          <button
            type="button"
            className={`xp-candles__tb${replay || replayPick ? ' on' : ''}`}
            title={replay ? 'Salir de la repetición' : 'Repetición de barras: elige una vela para volver a ella'}
            aria-pressed={!!replay || replayPick}
            disabled={flat}
            onClick={() => { if (replay || replayPick) { setReplay(null); setReplayPick(false); } else setReplayPick(true); }}
          >
            <ChartIcon name="replay" /><span className="xp-candles__lbl"> Repetición</span>
          </button>
        )}
        {compact && <button
          type="button"
          className={`btn btn--small${compares.length ? ' is-on' : ''}`}
          data-popover
          title="Comparar"
          aria-label="Comparar"
          aria-expanded={cmpOpen}
          onClick={() => { setIndOpen(false); setCmpOpen(!cmpOpen); }}
        >
          <ChartIcon name="compare" /><span className="xp-candles__lbl"> Comparar</span>
        </button>}
        <div className="segmented segmented--small" role="group" aria-label="Dividendos">
          <button
            type="button"
            className={adjustDiv && !flat ? 'on' : ''}
            aria-pressed={adjustDiv && !flat}
            disabled={flat}
            title={flat ? 'Los fondos ya reinvierten o reparten en su valor liquidativo'
              : adjustDiv && dividendsQ.isSuccess && !dividends.length ? 'Ajustado por dividendos: este valor no tiene dividendos en las fuentes'
              : adjustDiv ? 'Precios ajustados por dividendos (rentabilidad total). Pulsa para ver los precios tal cual cotizaron'
              : 'Ajustar por dividendos: baja lo anterior a cada fecha ex para ver la rentabilidad total, sin los saltos del cobro'}
            onClick={() => setAdjustDiv(!adjustDiv)}
          >
            Div.
          </button>
        </div>
        <div className="segmented segmented--small" role="group" aria-label="Horario ampliado">
          <button
            type="button"
            className={`xp-candles__ext${extHours && !flat ? ' on' : ''}`}
            aria-pressed={extHours && !flat}
            aria-label="Horario ampliado"
            disabled={flat}
            title={flat ? 'Los fondos no cotizan fuera de horario'
              : `${extHours ? 'Horario ampliado: se ven las velas de la preapertura (sol), de después del cierre y de la sesión nocturna (luna). Pulsa para ver solo la sesión'
                : 'Horario ampliado: ver también las velas de la preapertura y de después del cierre'}${intraday ? '' : ' (en los intervalos intradía)'}`}
            onClick={() => setExtHours(!extHours)}
          >
            <Icon name="sun" size={13} /><span className="xp-candles__lbl"> Pre/Post</span>
          </button>
        </div>
        {!compact && (
        <div className="xp-candles__icons">
          <button type="button" title="Deshacer (Ctrl+Z)" aria-label="Deshacer" disabled={!undoRef.current.length} onClick={undo}><ChartIcon name="undo" /></button>
          <button type="button" title="Rehacer (Ctrl+Y)" aria-label="Rehacer" disabled={!redoRef.current.length} onClick={redo}><ChartIcon name="redo" /></button>
        </div>
        )}
        <div className="xp-candles__icons xp-candles__push">
          {tvSymbol && (
            <a
              href={`https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tvSymbol)}`}
              target="_blank"
              rel="noreferrer"
              title="Abrir en TradingView"
              aria-label="Abrir en TradingView"
            >
              <svg width="20" height="16" viewBox="0 0 36 28" fill="currentColor" aria-hidden="true">
                <path d="M14 22H7V11H0V4h14v18zM28 22h-8l7.5-18h8L28 22z" />
                <circle cx="20" cy="8" r="4" />
              </svg>
            </a>
          )}
          <button type="button" title="Árbol de objetos" aria-label="Árbol de objetos" aria-pressed={sideOpen === 'objects'} onClick={() => setSideOpen(sideOpen === 'objects' ? null : 'objects')}>
            <ChartIcon name="layers" />
          </button>
          <button type="button" title="Ventana de datos" aria-label="Ventana de datos" aria-pressed={sideOpen === 'data'} onClick={() => setSideOpen(sideOpen === 'data' ? null : 'data')}>
            <ChartIcon name="dataWindow" />
          </button>
          {layout && (
            <span className="xp-candles__steps">
              <button type="button" title="Seleccionar disposición" aria-label="Seleccionar disposición" aria-haspopup="menu" aria-expanded={topMenu === 'layout'} onClick={() => setTopMenu(topMenu === 'layout' ? null : 'layout')}>
                <ChartIcon name={CHART_LAYOUTS.find((l) => l.id === layout.value)?.icon ?? 'lay1'} />
              </button>
              {topMenu === 'layout' && (
                <div className="xp-candles__dd xp-candles__dd--right" role="menu" aria-label="Disposición">
                  {CHART_LAYOUTS.map((l) => (
                    <div key={l.id} className="xp-candles__dd-row">
                      <button type="button" role="menuitemradio" aria-checked={layout.value === l.id} className={layout.value === l.id ? 'is-on' : undefined} onClick={() => { setTopMenu(null); layout.set(l.id); }}>
                        <ChartIcon name={l.icon} /> {l.label}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </span>
          )}
          <button type="button" title="Ajustes del gráfico" aria-label="Ajustes del gráfico" aria-expanded={settingsOpen} data-popover onClick={() => { setIndOpen(false); setCmpOpen(false); setSettingsOpen(!settingsOpen); }}>
            <ChartIcon name="settings" />
          </button>
          {/* Con el dedo y a pantalla completa ya está «Salir» al principio de la barra. */}
          {!(compact && full) && (
          <button type="button" title={full ? 'Salir de pantalla completa' : 'Pantalla completa'} aria-label="Pantalla completa" aria-pressed={full} onClick={toggleFull}>
            <ChartIcon name="fullscreen" />
          </button>
          )}
        </div>
        {row && periodScale}
      </div>

      <div className="xp-candles__stage" ref={stageRef} style={cfg.bg ? { background: cfg.bg } : undefined}>
        {toolsFolded && compact ? null : toolsFolded ? (
          <div className="xp-candles__tools is-folded" ref={toolsBarRef} role="toolbar" aria-orientation="vertical" aria-label="Herramientas de dibujo">
            <button type="button" title="Herramientas de dibujo" aria-label="Mostrar las herramientas de dibujo" aria-expanded={false} onClick={() => (touch ? setToolsOpen(true) : setBarFolded(false))}>
              <ChartIcon name={touch ? 'pencil' : 'foldRight'} />
            </button>
            {tool !== 'cursor' && toggle(tool, toolTitle(tool), true, () => chooseTool('cursor'))}
          </div>
        ) : (
        <div className="xp-candles__tools" ref={toolsBarRef} role="toolbar" aria-orientation="vertical" aria-label="Herramientas de dibujo">
          {touch && !compact && (
            <button type="button" title="Plegar" aria-label="Plegar las herramientas de dibujo" aria-expanded onClick={() => setToolsOpen(false)}>
              <ChartIcon name="close" />
            </button>
          )}
          {compact && (
            <>
              <button type="button" title="Deshacer" aria-label="Deshacer" disabled={!undoRef.current.length} onClick={undo}><ChartIcon name="undo" /></button>
              <button type="button" title="Rehacer" aria-label="Rehacer" disabled={!redoRef.current.length} onClick={redo}><ChartIcon name="redo" /></button>
              <hr />
            </>
          )}
          <div className="xp-candles__group">
            {toggle(CURSORS.find(([k]) => k === cursorKind)![2], CURSORS.find(([k]) => k === cursorKind)![1], tool === 'cursor', () => chooseTool('cursor'))}
            <button
              type="button"
              className="xp-candles__more"
              data-popover
              aria-label="Más cursores"
              aria-expanded={flyout?.group === 'cursors'}
              onClick={(e) => openFlyout('cursors', e.currentTarget.parentElement!)}
            >
              <ChartIcon name="caret" />
            </button>
          </div>
          {GROUPS.map((g) => {
            const cur = groupTool[g.id] ?? g.tools[0]!;
            return (
              <div className="xp-candles__group" key={g.id}>
                {toggle(cur, toolTitle(cur), tool === cur, () => chooseTool(cur), !drawingsReady && cur !== 'measure' && cur !== 'zoom')}
                {g.tools.length > 1 && (
                  <button
                    type="button"
                    className="xp-candles__more"
                    data-popover
                    aria-label={`Más herramientas: ${g.label}`}
                    aria-expanded={flyout?.group === g.id}
                    onClick={(e) => openFlyout(g.id, e.currentTarget.parentElement!)}
                  >
                    <ChartIcon name="caret" />
                  </button>
                )}
              </div>
            );
          })}
          <hr />
          {toggle('zoomIn', 'Acercar', false, () => zoom(0.7))}
          {toggle('zoomOut', 'Alejar', false, () => zoom(1 / 0.7))}
          {toggle('fitLines', 'Ver todas las líneas: órdenes, compras, objetivos y consenso', fitLines, () => setFitLines(!fitLines))}
          <hr />
          <div className="xp-candles__group">
            {toggle('magnet', magnetMode === 'strong' ? 'Imán fuerte: pega siempre los puntos a la apertura, máximo, mínimo o cierre' : 'Imán débil: pega los puntos a la vela cuando están cerca', magnet, () => setMagnet(!magnet))}
            <button
              type="button"
              className="xp-candles__more"
              data-popover
              aria-label="Modo del imán"
              aria-expanded={flyout?.group === 'magnet'}
              onClick={(e) => openFlyout('magnet', e.currentTarget.parentElement!)}
            >
              <ChartIcon name="caret" />
            </button>
          </div>
          {toggle('stay', 'Seguir dibujando', stay, () => setStay(!stay))}
          {toggle('lock', 'Bloquear dibujos', lockAll, () => setLockAll(!lockAll))}
          {toggle('eye', 'Ocultar dibujos', hidden, () => { setHidden(!hidden); setSelected(null); })}
          <button type="button" title="Eliminar dibujos" aria-label="Eliminar dibujos" disabled={!drawings.length} onClick={() => void removeAll()}>
            <ChartIcon name="trash" />
          </button>
          {!touch && (
            <button type="button" className="xp-candles__fold" title="Ocultar la barra de dibujo" aria-label="Ocultar la barra de dibujo" aria-expanded onClick={() => { setBarFolded(true); setFlyout(null); }}>
              <ChartIcon name="foldLeft" />
            </button>
          )}
        </div>
        )}

        <div className="xp-candles__pane">
          {/* El lienzo es una imagen con su descripción (intervalo, último cierre y variación); los mensajes y el «+» van
              fuera de ella, porque lo que hay dentro de una imagen no lo lee el lector de pantalla. */}
          <div
            className={`xp-candles__chart${tool !== 'cursor' ? ' is-drawing' : ` is-cursor-${cursorKind}`}${selected || alertSel ? ' has-selection' : ''}`}
            ref={boxRef}
            onContextMenu={hasData ? openMenu : undefined}
            aria-label={chartLabel}
            role="img"
          />
          {hasData && (
            <button
              ref={plusRef}
              type="button"
              className="xp-candles__plus"
              hidden
              title="Aviso o línea horizontal a este precio"
              aria-label="Añadir a este precio"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={openPlus}
            >
              <ChartIcon name="plus" />
            </button>
          )}
          {candlesQ.isLoading && <p className="muted small xp-candles__msg" role="status">Cargando velas…</p>}
          {/* Un fallo al pedirlas no es lo mismo que no tener velas: se dice y se deja reintentar. */}
          {!hasData && candlesQ.isError && (
            <ChartError text="No se han podido cargar las velas." retrying={candlesQ.isFetching} onRetry={() => void candlesQ.refetch()} />
          )}
          {!candlesQ.isLoading && !candlesQ.isError && !hasData && <p className="muted small xp-candles__msg">No hay velas de este valor en las fuentes de datos.</p>}
          {hasData && intraday && intradayQ.isLoading && <p className="muted small xp-candles__msg" role="status">Cargando velas de {STEP_LABEL[step]}…</p>}
          {hasData && intraday && !intradayBars.length && intradayQ.isError && (
            <ChartError text={`No se han podido cargar las velas de ${STEP_LABEL[step]}.`} retrying={intradayQ.isFetching} onRetry={() => void intradayQ.refetch()} />
          )}
          {hasData && intraday && !intradayQ.isLoading && !intradayQ.isError && !intradayBars.length && (
            <p className="muted small xp-candles__msg">No hay velas de {STEP_LABEL[step]} de este valor en las fuentes de datos.</p>
          )}
          {!touch && favTools.length > 0 && !replay && (
            <div className="xp-candles__favbar" ref={favBarRef} role="toolbar" aria-label="Herramientas favoritas">
              {favTools.map((t) => (
                <Fragment key={t}>{toggle(t, toolTitle(t), tool === t, () => chooseTool(t), !drawingsReady && t !== 'measure' && t !== 'zoom')}</Fragment>
              ))}
            </div>
          )}
          {replayPick && <div className="xp-candles__replay-hint" role="status">Pulsa la vela desde la que quieres repetir</div>}
          {replay && (
            <div className="xp-candles__replay" role="toolbar" aria-label="Repetición de barras">
              <button type="button" title={replay.playing ? 'Pausa' : 'Reproducir'} aria-label={replay.playing ? 'Pausa' : 'Reproducir'} onClick={() => setReplay({ ...replay, playing: !replay.playing })}>
                <ChartIcon name={replay.playing ? 'pause' : 'play'} />
              </button>
              <button type="button" title="Siguiente vela" aria-label="Siguiente vela" disabled={replay.end >= allBars.length} onClick={() => setReplay({ ...replay, playing: false, end: Math.min(allBars.length, replay.end + 1) })}>
                <ChartIcon name="stepFwd" />
              </button>
              <select aria-label="Velocidad" value={replay.speed} onChange={(e) => setReplay({ ...replay, speed: Number(e.target.value) })}>
                {[0.5, 1, 3, 10].map((v) => <option key={v} value={v}>{v.toLocaleString('es-ES')}x</option>)}
              </select>
              <span className="num">{bars.at(-1)?.t.slice(0, 16).replace('T', ' ')}</span>
              <button type="button" title="Elegir otra vela" onClick={() => { setReplay(null); setReplayPick(true); }}>Otra vela</button>
              <button type="button" title="Salir de la repetición" aria-label="Salir de la repetición" onClick={() => setReplay(null)}><ChartIcon name="close" /></button>
            </div>
          )}
          {typedInterval != null && (
            <form
              className="xp-candles__typed"
              role="dialog"
              aria-label="Cambiar intervalo"
              onSubmit={(e) => {
                e.preventDefault();
                const c = parseInterval(typedInterval);
                if (c && !(flat && isIntraday(c.step))) pickInterval(c.step, c.n);
                else toast('Intervalo no válido');
                setTypedInterval(null);
                boxRef.current?.closest<HTMLElement>('.xp-candles')?.focus();
              }}
            >
              <label>Cambiar intervalo
                <input
                  autoFocus
                  value={typedInterval}
                  onChange={(e) => setTypedInterval(e.target.value)}
                  onBlur={() => setTypedInterval(null)}
                  onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setTypedInterval(null); } }}
                />
              </label>
              <small>{(() => { const c = parseInterval(typedInterval); return c ? intervalTitle(c.step, c.n) : 'Ej.: 5, 2h, D, S, M'; })()}</small>
            </form>
          )}
          {awayFromEnd && (
            <button
              type="button"
              className="xp-candles__latest"
              style={{ bottom: awayFromEnd.bottom, right: awayFromEnd.right }}
              title="Ir a la última vela"
              aria-label="Ir a la última vela"
              onClick={() => chartRef.current?.timeScale().scrollToRealTime()}
            >
              <ChartIcon name="latest" />
            </button>
          )}
          {dropPane && <div className="xp-candles__drop" style={{ top: dropPane.top, height: dropPane.height }} aria-hidden="true" />}
          {/* Botones de cada panel al pasar el ratón, arriba a la derecha (como TradingView): subir, bajar, maximizar,
              plegar y quitar. El del precio solo se maximiza. */}
          {paneBoxes.length > 1 && paneBoxes.map((p, i) => {
            const isMax = maxPane === p.key;
            const isMin = collapsed.includes(p.key);
            const btn = (icon: IconName, title: string, run: () => void, disabled = false) => (
              <button type="button" title={title} aria-label={title} disabled={disabled} onClick={run}><ChartIcon name={icon} /></button>
            );
            return (
              <div key={p.key} className="xp-candles__panebar" style={{ top: p.top + 4, right: p.right + 6 }} role="toolbar" aria-label={i === 0 ? 'Panel del precio' : `Panel ${i + 1}`}>
                {i > 0 && btn('up', 'Subir el panel', () => setIndicators(movePane(indicators, p.key, -1)), i === 1)}
                {i > 0 && btn('down', 'Bajar el panel', () => setIndicators(movePane(indicators, p.key, 1)), i === paneBoxes.length - 1)}
                {btn(isMax ? 'restore' : 'maximize', isMax ? 'Restaurar el panel' : 'Maximizar el panel', () => setMaxPane(isMax ? null : p.key))}
                {i > 0 && btn(isMin ? 'maximize' : 'minimize', isMin ? 'Desplegar el panel' : 'Plegar el panel', () => setCollapsed(isMin ? collapsed.filter((k) => k !== p.key) : [...collapsed, p.key]))}
                {i > 0 && btn('close', 'Quitar el panel', () => setIndicators(removePane(indicators, p.key)))}
              </div>
            );
          })}
          {(drawingsQ.isError || drawingsQ.isPending) && (
            <p className="xp-candles__drawnote muted small" role={drawingsQ.isError ? 'alert' : 'status'}>
              {drawingsQ.isError ? (
                <>
                  No se han podido cargar tus dibujos, así que dibujar está desactivado.{' '}
                  <button type="button" className="btn btn--small" onClick={() => void drawingsQ.refetch()}>Reintentar</button>
                </>
              ) : 'Cargando tus dibujos…'}
            </p>
          )}
          {hasData && (
            <Legend
              name={name}
              logo={<CompanyLogo isin={isin} symbol={symbol} name={name} size={18} className="xp-candles__logo" />}
              step={shown}
              stepLabel={effMult > 1 ? stepText : undefined}
              bars={kind === 'heikin' ? haBars : bars}
              flat={flat}
              indicators={indicators.filter((i) => withVolume || !NEEDS_VOLUME.has(i.kind))}
              indData={indData}
              precision={precision}
              setter={legendRef}
              onToggle={(ind) => updateIndicator(ind.id, { hidden: !ind.hidden })}
              onSettings={(ind) => setIndDialog(ind.id)}
              onRemove={(ind) => setIndicators(indicators.filter((i) => i.id !== ind.id))}
              subPanes={subPanes}
              paneGen={paneGen}
              moves={indMoves}
              onDrag={dragIndicator}
              maxPane={maxPane && paneBoxes.some((p) => p.key === maxPane) ? maxPane : null}
              exchange={tvSymbol?.includes(':') ? tvSymbol.split(':')[0]! : null}
              marketState={liveQuote?.marketState ?? null}
              extTitle={quoteExtTitle(liveQuote) ?? null}
              mainHidden={mainHidden}
              onToggleMain={() => setMainHidden(!mainHidden)}
              cfg={cfg}
              ink={ink}
              compare={compares.length ? cmpSeries.map((c, k) => ({
                symbol: c.symbol,
                label: `${c.name}${BENCHMARKS.some((b) => b.symbol === c.symbol) ? '' : ` (${c.symbol})`}`,
                color: c.color,
                overlay: !!c.overlay,
                bars: c.bars,
                note: !comparing ? 'solo en D, S y M' : c.error ? 'sin datos' : adjustDiv || k > 0 ? '' : `${symbol} sin dividendos: activa «Div.»`,
                onRemove: () => removeCompare(c.symbol),
                onToggleOverlay: () => toggleCompareOverlay(c.symbol),
              })) : []}
            />
          )}
          {selectedDrawing && (
            <EditBar
              key={selectedDrawing.id}
              drawing={selectedDrawing}
              locked={lockAll}
              onPatch={patchSelected}
              onRemove={removeSelected}
              onClone={cloneSelected}
              onOrder={orderSelected}
              templates={drawTpls.filter((t) => t.type === selectedDrawing.type)}
              onTemplates={setDrawTpls}
              count={1 + multi.length}
              onAlert={ALERT_LINES.has(selectedDrawing.type) ? () => {
                const d = selectedDrawing;
                if (d.type === 'hline' || d.type === 'hray') setAlertAt(d.points[0]!.p);
                else setLineAlert(d);
              } : undefined}
            />
          )}
        </div>

        {flyout?.group === 'cursors' && (
          <div className="xp-candles__flyout" role="menu" aria-label="Cursores" style={{ top: flyout.top }}>
            {CURSORS.map(([k, label, icon]) => (
              <button key={k} type="button" role="menuitemradio" aria-checked={cursorKind === k} className={cursorKind === k ? 'on' : ''} onClick={() => { setCursorKind(k); chooseTool('cursor'); setFlyout(null); }}>
                <ChartIcon name={icon} />
                <span>{label}</span>
              </button>
            ))}
          </div>
        )}
        {flyout?.group === 'magnet' && (
          <div className="xp-candles__flyout" role="menu" aria-label="Imán" style={{ top: flyout.top }}>
            {([['weak', 'Imán débil'], ['strong', 'Imán fuerte']] as const).map(([k, label]) => (
              <button key={k} type="button" role="menuitemradio" aria-checked={magnet && magnetMode === k} className={magnet && magnetMode === k ? 'on' : ''} onClick={() => { setMagnetMode(k); setMagnet(true); setFlyout(null); }}>
                <ChartIcon name={k === 'strong' ? 'magnetStrong' : 'magnet'} />
                <span>{label}</span>
              </button>
            ))}
          </div>
        )}
        {flyoutGroup && (
          <div className="xp-candles__flyout" role="menu" aria-label={flyoutGroup.label} style={{ top: flyout.top }}>
            {flyoutGroup.tools.map((t) => (
              <div key={t} className="xp-candles__flyrow">
                <button type="button" role="menuitemradio" aria-checked={tool === t} className={tool === t ? 'on' : ''} disabled={!drawingsReady && t !== 'measure' && t !== 'zoom'} onClick={() => chooseTool(t)}>
                  <ChartIcon name={t} />
                  <span>{TOOL_INFO[t][0]}</span>
                  {TOOL_INFO[t][1] && <kbd>{TOOL_INFO[t][1]}</kbd>}
                </button>
                {!touch && (
                  <button
                    type="button"
                    className={`xp-candles__star${favTools.includes(t) ? ' is-on' : ''}`}
                    aria-pressed={favTools.includes(t)}
                    title={favTools.includes(t) ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                    aria-label={`${favTools.includes(t) ? 'Quitar de favoritos' : 'Añadir a favoritos'}: ${TOOL_INFO[t][0]}`}
                    onClick={() => toggleFav(t)}
                  >
                    <ChartIcon name={favTools.includes(t) ? 'starOn' : 'star'} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {menu && (
          <div
            ref={menuRef}
            className="xp-candles__flyout xp-candles__menu"
            role="menu"
            aria-label="Opciones del gráfico"
            style={{ left: menu.x, top: menu.y }}
            onKeyDown={menuKeys}
            onContextMenu={(e) => e.preventDefault()}
          >
            {menu.plus && menu.price != null ? (
              <>
                <button type="button" role="menuitem" onClick={pick(() => setAlertAt(menu.price))}>
                  <ChartIcon name="bell" /><span>Aviso de precio en {priceText(menu.price)}</span><kbd>Alt + A</kbd>
                </button>
                <button type="button" role="menuitem" disabled={!drawingsReady} onClick={pick(() => addHLine(menu.price!))}>
                  <ChartIcon name="hline" /><span>Línea horizontal en {priceText(menu.price)}</span>
                </button>
                <button type="button" role="menuitem" onClick={pick(() => void navigator.clipboard?.writeText(priceText(menu.price!)))}>
                  <ChartIcon name="copy" /><span>Copiar precio {priceText(menu.price)}</span>
                </button>
              </>
            ) : menu.scale ? (
              <>
                <button type="button" role="menuitem" onClick={pick(resetView)}>
                  <ChartIcon name="reset" /><span>Restablecer escala de precios</span><kbd>Alt + R</kbd>
                </button>
                <hr />
                <button type="button" role="menuitemcheckbox" aria-checked={autoOn} onClick={pick(autoScaleNow)}>
                  <Check on={autoOn} /><span>Escala automática</span>
                </button>
                <hr />
                {(['normal', 'percent', 'indexed', 'log'] as ScaleMode[]).map((m) => (
                  <button key={m} type="button" role="menuitemradio" aria-checked={scale === m} onClick={pick(() => setScale(m))}>
                    <Check on={scale === m} /><span>{{ normal: 'Normal', percent: 'Porcentaje', indexed: 'Indexada a 100', log: 'Logarítmica' }[m]}</span>
                    {m === 'percent' && <kbd>Alt + P</kbd>}{m === 'log' && <kbd>Alt + L</kbd>}
                  </button>
                ))}
                <hr />
                <button type="button" role="menuitemcheckbox" aria-checked={inverted} onClick={pick(() => setInverted(!inverted))}>
                  <Check on={inverted} /><span>Invertir escala</span><kbd>Alt + I</kbd>
                </button>
                <button type="button" role="menuitem" onClick={pick(() => setSide(side === 'left' ? 'right' : 'left'))}>
                  <ChartIcon name="scaleSide" /><span>{side === 'left' ? 'Mover la escala a la derecha' : 'Mover la escala a la izquierda'}</span>
                </button>
                <hr />
                <button type="button" role="menuitemcheckbox" aria-checked={indLabels} onClick={pick(() => setIndLabels(!indLabels))}>
                  <Check on={indLabels} /><span>Últimos valores de los indicadores</span>
                </button>
                <button type="button" role="menuitemcheckbox" aria-checked={countdown} onClick={pick(() => setCountdown(!countdown))}>
                  <Check on={countdown} /><span>Cuenta atrás hasta el cierre de la vela</span>
                </button>
              </>
            ) : (<>
            <button type="button" role="menuitem" onClick={pick(resetView)}>
              <ChartIcon name="reset" /><span>Restablecer visualización del gráfico</span><kbd>Alt + R</kbd>
            </button>
            {menu.price != null && (
              <button type="button" role="menuitem" onClick={pick(() => void navigator.clipboard?.writeText(priceText(menu.price!)))}>
                <ChartIcon name="copy" /><span>Copiar precio {priceText(menu.price)}</span>
              </button>
            )}
            <hr />
            <button type="button" role="menuitem" onClick={pick(() => zoom(0.7))}>
              <ChartIcon name="zoomIn" /><span>Acercar</span>
            </button>
            <button type="button" role="menuitem" onClick={pick(() => zoom(1 / 0.7))}>
              <ChartIcon name="zoomOut" /><span>Alejar</span>
            </button>
            {(drawings.length > 0 || indicators.length > 0) && <hr />}
            {drawings.length > 0 && (
              <button type="button" role="menuitem" onClick={pick(() => { setHidden(!hidden); setSelected(null); })}>
                <ChartIcon name="eye" /><span>{hidden ? 'Mostrar dibujos' : 'Ocultar dibujos'}</span>
              </button>
            )}
            {drawings.length > 0 && (
              <button type="button" role="menuitem" onClick={pick(removeAll)}>
                <ChartIcon name="trash" /><span>Eliminar {drawings.length === 1 ? 'el dibujo' : `${drawings.length} dibujos`}</span>
              </button>
            )}
            <button type="button" role="menuitem" onClick={pick(() => setIndOpen(true))}>
              <ChartIcon name="indicators" /><span>Añadir indicador…</span><kbd>/</kbd>
            </button>
            {indicators.length > 0 && (
              <button type="button" role="menuitem" onClick={pick(() => setIndicators([]))}>
                <ChartIcon name="indicators" /><span>Eliminar {indicators.length === 1 ? 'el indicador' : `${indicators.length} indicadores`}</span>
              </button>
            )}
            <button type="button" role="menuitem" onClick={pick(() => setAlertAt(menu.price))}>
              <ChartIcon name="bell" /><span>{menu.price != null ? `Aviso de precio en ${priceText(menu.price)}` : 'Aviso de precio…'}</span>
            </button>
            <hr />
            {shareable && (
              <button type="button" role="menuitem" onClick={pick(() => void share())}>
                <ChartIcon name="share" /><span>Compartir imagen</span>
              </button>
            )}
            <button type="button" role="menuitem" onClick={pick(screenshot)}>
              <ChartIcon name="camera" /><span>Descargar imagen</span>
            </button>
            {typeof ClipboardItem !== 'undefined' && (
              <button type="button" role="menuitem" onClick={pick(() => void copyImage())}>
                <ChartIcon name="copy" /><span>Copiar imagen</span>
              </button>
            )}
            <button type="button" role="menuitem" onClick={pick(toggleFull)}>
              <ChartIcon name="fullscreen" /><span>{full ? 'Salir de pantalla completa' : 'Pantalla completa'}</span>
            </button>
            <hr />
            <button type="button" role="menuitem" onClick={pick(() => setSettingsOpen(true))}>
              <ChartIcon name="settings" /><span>Ajustes del gráfico…</span>
            </button>
            </>)}
          </div>
        )}

        {settingsOpen && (
          <SettingsPanel
            cfg={cfg}
            onPatch={patchSettings}
            onReset={() => setSettings(DEFAULT_CHART_SETTINGS)}
            onClose={() => setSettingsOpen(false)}
            extra={{ countdown, setCountdown, indLabels, setIndLabels, inverted, setInverted, scale, setScale, side, setSide }}
          />
        )}
        {indDialog && indicators.some((i) => i.id === indDialog) && (() => {
          const ind = indicators.find((i) => i.id === indDialog)!;
          return (
            <IndicatorDialog
              key={ind.id}
              ind={ind}
              symbol={symbol}
              name={name}
              bases={SOURCE_KINDS.includes(ind.kind) ? indicators.filter((o) => o.id !== ind.id && o.on !== ind.id && INDICATOR_DEFS[o.kind].lines.length) : []}
              peers={indicators.filter((o) => o.id !== ind.id && !o.on && !o.params.src).map((o) => ({ kind: o.kind, params: o.params, label: indicatorLabel(o) }))}
              onApply={(next) => { setIndicators(indicators.map((i) => (i.id === ind.id ? next : i))); setIndDialog(null); }}
              onClose={() => setIndDialog(null)}
            />
          );
        })()}
        {cmpOpen && (
          <SymbolSearchModal
            title="Comparar símbolo"
            compare
            added={compares.map((c) => c.symbol)}
            groups={[
              { title: 'En el gráfico', items: compares },
              { title: 'Índices de referencia', items: BENCHMARKS.filter((b) => b.symbol !== symbol && !compares.some((c) => c.symbol === b.symbol)).map((b) => ({ ...b, note: b.hint })) },
            ]}
            overlaid={compares.filter((c) => c.overlay).map((c) => c.symbol)}
            exclude={symbol}
            onPick={(r, alt) => {
              const was = compares.find((c) => c.symbol === r.symbol);
              if (was) {
                if (alt) toggleCompareOverlay(r.symbol);
                else removeCompare(r.symbol);
              } else {
                const name = BENCHMARKS.find((b) => b.symbol === r.symbol)?.name ?? r.name;
                setCompares((l) => [...l, { symbol: r.symbol, name, ...(alt ? { overlay: true } : {}) }].slice(-MAX_COMPARE));
              }
            }}
            onClose={() => { setCmpOpen(false); rootRef.current?.focus({ preventScroll: true }); }}
          />
        )}
        {symSearch !== null && (
          <SymbolSearchModal
            title="Búsqueda de símbolos"
            initial={symSearch}
            added={[symbol]}
            onPick={(r) => {
              setSymSearch(null);
              if (r.symbol !== symbol) window.dispatchEvent(new CustomEvent('chart:open', { detail: { symbol: r.symbol, name: r.name, isin: r.isin ?? null, exchange: r.exchange, type: r.type } }));
            }}
            onClose={() => { setSymSearch(null); rootRef.current?.focus({ preventScroll: true }); }}
          />
        )}
        {indOpen && (
          <IndicatorsModal
            query={indQuery}
            onQuery={setIndQuery}
            indicators={indicators}
            catalog={catalog}
            onAdd={addIndicator}
            onTemplate={applyTemplate}
            onSettings={(id) => setIndDialog(id)}
            onToggle={(ind) => updateIndicator(ind.id, { hidden: !ind.hidden })}
            onRemove={(id) => setIndicators(indicators.filter((i) => i.id !== id))}
            onRemoveAll={() => setIndicators([])}
            onClose={() => { setIndOpen(false); rootRef.current?.focus({ preventScroll: true }); }}
          />
        )}
        {sideOpen && (
          <SidePanel
            tab={sideOpen}
            onTab={setSideOpen}
            onClose={() => setSideOpen(null)}
            drawings={drawings}
            selected={selected}
            onSelect={(id) => setSelected(id)}
            onCommit={commit}
            indicators={indicators}
            onIndicators={setIndicators}
            bars={kind === 'heikin' ? haBars : bars}
            indData={indData}
            precision={precision}
            setter={dataRef}
            tz={tz}
            stepLabel={effMult > 1 ? stepText : undefined}
            step={shown}
            ink={ink}
          />
        )}
      </div>

      {!row && (
        <div className="xp-candles__bottom">
          {periodScale}
        </div>
      )}

      {lineAlert && (
        <TrendAlertDialog
          symbol={symbol}
          name={name}
          drawing={lineAlert}
          current={liveQuote?.price ?? quoted ?? bars.at(-1)?.c ?? null}
          currency={liveQuote?.currency}
          onClose={() => setLineAlert(null)}
        />
      )}
      {alertAt !== undefined && (
        <PriceAlertDialog
          symbol={symbol}
          name={name}
          current={liveQuote?.price ?? quoted ?? bars.at(-1)?.c ?? null}
          currency={liveQuote?.currency}
          initial={alertAt}
          onClose={() => setAlertAt(undefined)}
        />
      )}
      {/* Solo cuando hay algo que decir: la herramienta en curso, el dibujo elegido o un problema. */}
      {notes.length > 0 && <p className="muted small xp-candles__note">{notes.join(' · ')}</p>}
    </div>
  );
}

interface LegendProps {
  name: string;
  /** Logo de la empresa junto al nombre, como en TradingView. */
  logo?: ReactNode;
  step: Step;
  /** Intervalo personalizado (2h, 3m…), si lo es. */
  stepLabel?: string;
  bars: Candle[];
  flat: boolean;
  indicators: Indicator[];
  indData: Map<string, Record<string, Series>>;
  precision: number;
  setter: MutableRefObject<((i: number | null) => void) | null>;
  onToggle: (ind: Indicator) => void;
  onSettings: (ind: Indicator) => void;
  onRemove: (ind: Indicator) => void;
  /** Panel propio de cada oscilador visible: su fila de la leyenda va arriba a la izquierda de ese panel. */
  subPanes: Map<string, HTMLElement>;
  paneGen: number;
  /** La comparación puesta (o nada): su fila en la leyenda, con la ✕ para quitarla. */
  compare: {
    symbol: string;
    label: string;
    color: string;
    overlay: boolean;
    bars: Candle[];
    note: string;
    onRemove: () => void;
    onToggleOverlay: () => void;
  }[];
  /** Opciones de «Mover a» de un indicador (panel de arriba, de abajo, nuevo…), como en TradingView. */
  moves: (ind: Indicator) => [label: string, run: () => void][];
  /** Arrastre del nombre del indicador hacia otro panel: mientras se mueve y al soltar. */
  onDrag: (ind: Indicator, clientY: number, drop: boolean) => void;
  /** Panel maximizado: solo se ve su leyenda. */
  maxPane: string | null;
  /** Bolsa (de TradingView: «NASDAQ») y si cotiza ahora (el punto de la línea del símbolo). */
  exchange: string | null;
  marketState: string | null;
  /** Preapertura o después del cierre: precio fuera de horario para el título del sol o la luna. */
  extTitle?: string | null;
  /** Serie principal oculta (el ojo de la línea del símbolo). */
  mainHidden: boolean;
  onToggleMain: () => void;
  /** Qué enseña la línea de estado (ajustes del gráfico). */
  cfg: ChartSettings;
  /** Color de un texto que se lee sobre el fondo del gráfico (el de cada indicador puede no llegar a 4,5:1). */
  ink: (color: string) => string;
}

/**
 * Leyenda de arriba a la izquierda: la vela bajo el cursor (o la última) y el valor de cada indicador. Al pasar por
 * un indicador (o tocarlo, en el móvil) aparecen sus acciones, como en TradingView: ocultar o mostrar, ajustes y
 * quitar. Los ocultos siguen en la leyenda, atenuados, para poder volver a mostrarlos.
 */
function Legend({ name, logo, step, stepLabel, bars, flat, indicators, indData, precision, setter, onToggle, onSettings, onRemove, compare, subPanes, paneGen, moves, onDrag, maxPane, exchange, marketState, extTitle, mainHidden, onToggleMain, cfg, ink }: LegendProps) {
  // La flecha de TradingView que pliega las filas de los indicadores del panel del precio.
  const [folded, setFolded] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  // El menú «Mover a» se cierra al pulsar fuera o con Escape (antes obligaba a elegir un panel).
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.xp-candles__legend-menu, .xp-candles__legend-actions')) setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setMenu(null); }
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [menu]);
  // Arrastrar el nombre de un indicador lo lleva a otro panel (o encima del precio); un toque sin mover abre sus acciones.
  const drag = useRef<{ id: string; y0: number; moved: boolean } | null>(null);
  const dragProps = (ind: Indicator) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      drag.current = { id: ind.id, y0: e.clientY, moved: false };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const d = drag.current;
      if (!d || d.id !== ind.id) return;
      if (!d.moved && Math.abs(e.clientY - d.y0) < 6) return;
      d.moved = true;
      onDrag(ind, e.clientY, false);
    },
    onPointerUp: (e: React.PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      if (d?.moved) {
        onDrag(ind, e.clientY, true);
        e.preventDefault();
        // El clic que sigue al soltar no abre las acciones.
        (e.currentTarget as HTMLElement).dataset.dragged = '1';
      }
    },
    onPointerCancel: () => {
      if (drag.current?.moved) onDrag(ind, -1, true);
      drag.current = null;
    },
  });
  // Indicador con las acciones abiertas por un toque: Safari no enfoca los botones al tocarlos, así que el foco
  // no basta en el móvil.
  const [open, setOpen] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [tops, setTops] = useState<Map<string, number>>(() => new Map());
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const base = root.getBoundingClientRect().top;
    const next = new Map<string, number>();
    // Varios indicadores en un mismo panel: sus filas, una debajo de otra desde arriba del panel.
    const used = new Map<HTMLElement, number>();
    for (const [id, el] of subPanes) {
      if (!el.isConnected) continue;
      const k = used.get(el) ?? 0;
      used.set(el, k + 1);
      next.set(id, Math.round(el.getBoundingClientRect().top - base) + 2 + k * 20);
    }
    setTops((prev) => (prev.size === next.size && [...next].every(([id, t]) => prev.get(id) === t) ? prev : next));
  }, [subPanes, paneGen]);
  useEffect(() => {
    setter.current = setHover;
    return () => { setter.current = null; };
  }, [setter]);
  const i = hover != null && hover < bars.length ? hover : bars.length - 1;
  const bar = bars[i];
  if (!bar) return null;
  const prev = bars[i - 1];
  const change = prev ? bar.c - prev.c : null;
  const f = (v: number) => v.toLocaleString('es-ES', { minimumFractionDigits: precision, maximumFractionDigits: precision });
  const tone = change == null ? '' : change >= 0 ? 'up' : 'down';
  return (
    <div className="xp-candles__legend" ref={rootRef}>
      <div className="xp-candles__legend-sym" hidden={!!maxPane && maxPane !== MAIN_PANE}>
        <span className="xp-candles__legend-symactions">
          <button type="button" title={mainHidden ? 'Mostrar' : 'Ocultar'} aria-label={`${mainHidden ? 'Mostrar' : 'Ocultar'} ${name}`} aria-pressed={!mainHidden} onClick={onToggleMain}>
            <ChartIcon name={mainHidden ? 'eyeOff' : 'eye'} />
          </button>
        </span>
      <div aria-hidden="true" className={mainHidden ? 'is-hidden' : undefined}>
        <span className="xp-candles__id">
          {logo}<strong>{name}</strong> · {stepLabel ?? STEP_LABEL[step]}{exchange ? ` · ${exchange}` : ''}
          {(marketState === 'PRE' || marketState === 'POST') && <> <SessionIcon phase={marketState} size={12} title={extTitle ?? undefined} /></>}
          {marketState && marketState !== 'PRE' && marketState !== 'POST' && (
            <i
              className={`xp-candles__mkt is-${marketState === 'REGULAR' ? 'open' : 'closed'}`}
              title={marketState === 'REGULAR' ? 'Mercado abierto' : 'Mercado cerrado'}
            />
          )}
          {' '}
        </span>
        {cfg.statusOhlc && !flat && <>A <b className={tone}>{f(bar.o)}</b> M <b className={tone}>{f(bar.h)}</b> m <b className={tone}>{f(bar.l)}</b></>}
        {cfg.statusOhlc && <>{' '}C <b className={tone}>{f(bar.c)}</b></>}
        {cfg.statusVolume && bar.v != null && <>{' '}Vol <b className={tone}>{fmtVolume(bar.v)}</b></>}
        {cfg.statusChange && change != null && prev && <b className={`${tone} xp-candles__chg`}><span className="xp-candles__abs"> {change >= 0 ? '+' : ''}{f(change)}</span> ({fmtPct(change / prev.c)})</b>}
      </div>
      </div>
      {compare.map((c) => {
        // El cierre del comparado en la vela que señala el cursor (o la última anterior, si ese día no cotizó).
        let k = c.bars.length - 1;
        while (k >= 0 && c.bars[k]!.t > bar.t) k--;
        const cb = c.bars[k];
        const cp = c.bars[k - 1];
        const cchg = cb && cp ? (cb.c - cp.c) / cp.c : null;
        return (
          <div key={c.symbol} className="xp-candles__legend-ind xp-candles__legend-cmp" style={{ color: ink(c.color) }} hidden={!!maxPane && maxPane !== MAIN_PANE}>
            <span className="xp-candles__legend-head">
              <span className="xp-candles__legend-name">{c.label}</span>
              <button type="button" className="xp-candles__legend-x" title={c.overlay ? 'Pasar a la escala en %' : 'Superponer con su propia escala'} aria-label={`${c.label}: ${c.overlay ? 'pasar a la escala en %' : 'superponer con su propia escala'}`} onClick={c.onToggleOverlay}>
                <ChartIcon name={c.overlay ? 'percent' : 'layers'} />
              </button>
              <button type="button" className="xp-candles__legend-x" title="Quitar la comparación" aria-label={`Quitar la comparación con ${c.label}`} onClick={c.onRemove}>
                <ChartIcon name="close" />
              </button>
            </span>
            {cb && <b>{cb.c.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b>}
            {cchg != null && <b className={cchg >= 0 ? 'up' : 'down'}>{fmtPct(cchg)}</b>}
            {c.note && <small>{c.note}</small>}
          </div>
        );
      })}
      {indicators.map((ind) => {
        const def = INDICATOR_DEFS[ind.kind];
        const values = indData.get(ind.id);
        const d = def.precision ?? precision;
        const label = indicatorLabel(ind);
        return (
          <div
            key={ind.id}
            hidden={(!!maxPane && paneOf(ind) !== maxPane && !(ind.hidden && maxPane === MAIN_PANE)) || (folded && !tops.has(ind.id))}
            className={`xp-candles__legend-ind${ind.hidden ? ' is-hidden' : ''}${open === ind.id ? ' is-open' : ''}${tops.has(ind.id) ? ' is-sub' : ''}`}
            // Los osciladores, dentro de su panel (como en TradingView): arriba no se sabía qué cifra era de qué panel.
            style={{ color: ink(ind.color), top: tops.get(ind.id) }}
          >
            {/* Solo el nombre y sus acciones reciben el puntero (y van juntos, como en TradingView): las cifras dejan
                pasar el toque al gráfico, que si no se perdía al dibujar o mover la cruz por arriba. */}
            <span className="xp-candles__legend-head">
              {/* El nombre es un botón para que, en el móvil, tocarlo enseñe las acciones. */}
              <button
                type="button"
                className="xp-candles__legend-name"
                aria-label={`${label}: acciones`}
                aria-expanded={open === ind.id}
                title="Arrastra para llevarlo a otro panel"
                {...dragProps(ind)}
                onClick={(e) => {
                  const el = e.currentTarget as HTMLElement;
                  if (el.dataset.dragged) return void delete el.dataset.dragged;
                  setOpen(open === ind.id ? null : ind.id);
                }}
              >
                {label}
              </button>
              <span className="xp-candles__legend-actions">
                <button type="button" title={ind.hidden ? 'Mostrar' : 'Ocultar'} aria-label={`${ind.hidden ? 'Mostrar' : 'Ocultar'} ${label}`} aria-pressed={!ind.hidden} onClick={() => onToggle(ind)}>
                  <ChartIcon name={ind.hidden ? 'eyeOff' : 'eye'} />
                </button>
                <button type="button" title="Ajustes" aria-label={`Ajustes de ${label}`} onClick={() => onSettings(ind)}>
                  <ChartIcon name="settings" />
                </button>
                <button type="button" title="Quitar" aria-label={`Quitar ${label}`} onClick={() => onRemove(ind)}>
                  <ChartIcon name="close" />
                </button>
                <button type="button" title="Más" aria-label={`Más opciones de ${label}`} aria-expanded={menu === ind.id} onClick={() => setMenu(menu === ind.id ? null : ind.id)}>
                  <ChartIcon name="more" />
                </button>
              </span>
              {menu === ind.id && (
                <span className="xp-candles__legend-menu" role="menu" aria-label={`Mover ${label}`}>
                  <span className="xp-candles__legend-menu-title">Mover a</span>
                  {moves(ind).map(([text, run]) => (
                    <button key={text} type="button" role="menuitem" onClick={() => { setMenu(null); setOpen(null); run(); }}>{text}</button>
                  ))}
                  <button type="button" role="menuitem" className="xp-candles__legend-menu-cancel" onClick={() => { setMenu(null); setOpen(null); }}>Cancelar</button>
                </span>
              )}
            </span>
            {cfg.indValues && !ind.hidden && def.lines.map((l) => {
              const v = values?.[l.key]?.[i];
              return (
                <b key={l.key} style={{ color: ink(indLineColor(ind, l)) }}>
                  {v == null ? '—' : def.format === 'volume' ? fmtVolume(v) : v.toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d })}
                </b>
              );
            })}
          </div>
        );
      })}
      {indicators.some((i) => !tops.has(i.id)) && !maxPane && (
        <button type="button" className="xp-candles__legend-fold" title={folded ? 'Mostrar los indicadores' : 'Ocultar los indicadores'} aria-label={folded ? 'Mostrar los indicadores de la leyenda' : 'Ocultar los indicadores de la leyenda'} aria-expanded={!folded} onClick={() => setFolded(!folded)}>
          <ChartIcon name={folded ? 'down' : 'up'} />
        </button>
      )}
    </div>
  );
}

/** Plantilla de estilo de un tipo de dibujo (5.7 de TradingView): color, grosor, trazo y niveles. */
interface DrawTpl {
  id: string;
  name: string;
  type: ChartDrawing['type'];
  color?: string;
  width?: number;
  style?: ChartDrawing['style'];
  levels?: number[];
  /** Se aplica sola a los dibujos nuevos de ese tipo. */
  def?: boolean;
}
const isDrawTpl = (v: unknown): v is DrawTpl => {
  const t = v as DrawTpl;
  return !!t && typeof t.id === 'string' && typeof t.name === 'string' && typeof t.type === 'string';
};
const tplStyle = (t: DrawTpl): Partial<ChartDrawing> => ({ color: t.color, width: t.width, style: t.style, levels: t.levels });

interface EditBarProps {
  drawing: ChartDrawing;
  /** Todos los dibujos bloqueados. */
  locked: boolean;
  onPatch: (patch: Partial<ChartDrawing>) => void;
  onRemove: () => void;
  /** Clonar el dibujo y llevarlo al frente o al fondo (el orden en que se pintan). */
  onClone: () => void;
  onOrder: (where: 'front' | 'back') => void;
  /** Aviso al cruzar la línea (las de tendencia, rayos y horizontales). */
  onAlert?: () => void;
  /** Plantillas de estilo de este tipo de dibujo. */
  templates: DrawTpl[];
  onTemplates: (next: (all: DrawTpl[]) => DrawTpl[]) => void;
  /** Dibujos seleccionados (con Ctrl + clic), para decirlo en la barra. */
  count: number;
}

const FIB_DEFAULTS: Partial<Record<ChartDrawing['type'], readonly number[]>> = { fib: FIB_LEVELS, fibext: FIB_EXT_LEVELS, fibchannel: [0, 0.382, 0.5, 0.618, 1, 1.618, 2.618] };
/** Barra flotante del dibujo seleccionado: color, grosor, estilo, texto, bloqueo y borrar. */
function EditBar({ drawing: d, locked, onPatch, onRemove, onClone, onOrder, onAlert, templates, onTemplates, count }: EditBarProps) {
  const [text, setText] = useState(d.text ?? '');
  const [tplName, setTplName] = useState('');
  const saveTpl = () => {
    const name = tplName.trim();
    if (!name) return;
    const t: DrawTpl = { id: newDrawingId(), name: name.slice(0, 40), type: d.type, color: d.color, width: d.width, style: d.style, levels: d.levels };
    onTemplates((all) => [...all.filter((x) => !(x.type === d.type && x.name === t.name)), t].slice(-60));
    setTplName('');
  };
  const fibDefault = FIB_DEFAULTS[d.type];
  const levelsText = (l: readonly number[]) => l.map((x) => x.toLocaleString('es-ES')).join('; ');
  const [levels, setLevels] = useState(() => (fibDefault ? levelsText(d.levels ?? fibDefault) : ''));
  const color = d.color ?? DEFAULT_DRAWING_COLOR;
  const lineLike = !TEXT_TYPES.has(d.type) && !['long', 'short', 'pricelabel', 'flag'].includes(d.type);
  const off = locked || !!d.locked;
  return (
    <div className="xp-candles__edit" role="toolbar" aria-label="Dibujo seleccionado">
      {count > 1 && <span className="xp-candles__count" title="Ctrl + clic suma o quita dibujos de la selección">{count} dibujos</span>}
      {d.type !== 'long' && d.type !== 'short' && DRAWING_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          className={`xp-candles__swatch${color === c ? ' on' : ''}`}
          style={{ background: c }}
          aria-label={`Color ${c}`}
          aria-pressed={color === c}
          disabled={off}
          onClick={() => onPatch({ color: c })}
        />
      ))}
      {lineLike && (
        <>
          <select aria-label="Grosor" value={d.width ?? 2} disabled={off} onChange={(e) => onPatch({ width: Number(e.target.value) })}>
            {[1, 2, 3, 4].map((w) => <option key={w} value={w}>{w} px</option>)}
          </select>
          <select aria-label="Estilo de línea" value={d.style ?? 'solid'} disabled={off} onChange={(e) => onPatch({ style: e.target.value as ChartDrawing['style'] })}>
            {STYLES.map(([s, label]) => <option key={s} value={s}>{label}</option>)}
          </select>
        </>
      )}
      {TEXT_TYPES.has(d.type) && (
        <input
          aria-label="Texto"
          value={text}
          maxLength={200}
          disabled={off}
          autoFocus={!off}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => { if (text !== (d.text ?? '')) onPatch({ text }); }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }}
        />
      )}
      {fibDefault && (
        <input
          className="xp-candles__levels"
          aria-label="Niveles de Fibonacci"
          title="Niveles separados por punto y coma (vacío: los de serie)"
          value={levels}
          disabled={off}
          onChange={(e) => setLevels(e.target.value)}
          onBlur={() => {
            if (!levels.trim()) { setLevels(levelsText(fibDefault)); onPatch({ levels: undefined }); return; }
            const next = parseLevels(levels);
            if (next) { setLevels(levelsText(next)); onPatch({ levels: next }); } else setLevels(levelsText(d.levels ?? fibDefault));
          }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }}
        />
      )}
      {/* Visibilidad por intervalo, como en TradingView: en qué intervalos se ve el dibujo. */}
      <details className="xp-candles__vis">
        <summary title="Visibilidad por intervalo" aria-label="Visibilidad por intervalo"><ChartIcon name="eye" /></summary>
        <div>
          {STEPS.map(([s, , title]) => {
            const on = !d.hideOn?.includes(s);
            return (
              <label key={s}>
                <input
                  type="checkbox"
                  checked={on}
                  disabled={off}
                  onChange={() => {
                    const next = on ? [...(d.hideOn ?? []), s] : (d.hideOn ?? []).filter((x) => x !== s);
                    onPatch({ hideOn: next.length ? next : undefined });
                  }}
                />
                {title}
              </label>
            );
          })}
        </div>
      </details>
      {/* Plantillas de estilo: guardar el de este dibujo y aplicarlo a otros del mismo tipo. */}
      <details className="xp-candles__vis xp-candles__tpl">
        <summary title="Plantillas de estilo" aria-label="Plantillas de estilo"><ChartIcon name="templates" /></summary>
        <div>
          {templates.length === 0 && <p className="muted small">Sin plantillas de este dibujo.</p>}
          {templates.map((t) => (
            <div key={t.id} className="xp-candles__tplrow">
              <button type="button" disabled={off} title="Aplicar" onClick={() => onPatch(tplStyle(t))}>
                {t.color && <span className="xp-candles__swatch" style={{ background: t.color }} aria-hidden="true" />}
                <span>{t.name}</span>
              </button>
              <button
                type="button"
                className={t.def ? 'on' : ''}
                aria-pressed={!!t.def}
                title={t.def ? 'Ya no usar en los dibujos nuevos' : 'Usar en los dibujos nuevos de este tipo'}
                aria-label={`Predeterminada: ${t.name}`}
                onClick={() => onTemplates((all) => all.map((x) => (x.type === t.type ? { ...x, def: x.id === t.id ? !t.def : false } : x)))}
              >
                <ChartIcon name={t.def ? 'starOn' : 'star'} />
              </button>
              <button type="button" title="Borrar la plantilla" aria-label={`Borrar la plantilla ${t.name}`} onClick={() => onTemplates((all) => all.filter((x) => x.id !== t.id))}>
                <ChartIcon name="close" />
              </button>
            </div>
          ))}
          <form className="xp-candles__tplsave" onSubmit={(e) => { e.preventDefault(); saveTpl(); }}>
            <input aria-label="Nombre de la plantilla" placeholder="Guardar estilo como…" maxLength={40} value={tplName} onChange={(e) => setTplName(e.target.value)} />
            <button type="submit" className="icon-btn" disabled={!tplName.trim()} title="Guardar la plantilla" aria-label="Guardar la plantilla"><ChartIcon name="plus" /></button>
          </form>
        </div>
      </details>
      {onAlert && (
        <button type="button" className="icon-btn" title="Crear un aviso al cruzar esta línea" aria-label="Aviso al cruzar la línea" onClick={onAlert}>
          <ChartIcon name="bell" />
        </button>
      )}
      <button type="button" className="icon-btn" title="Clonar (Ctrl+arrastrar)" aria-label="Clonar" disabled={off} onClick={onClone}>
        <ChartIcon name="copy" />
      </button>
      <button type="button" className="icon-btn" title="Traer al frente" aria-label="Traer al frente" onClick={() => onOrder('front')}>
        <ChartIcon name="up" />
      </button>
      <button type="button" className="icon-btn" title="Enviar al fondo" aria-label="Enviar al fondo" onClick={() => onOrder('back')}>
        <ChartIcon name="down" />
      </button>
      <button
        type="button"
        className={`icon-btn${d.locked ? ' on' : ''}`}
        aria-pressed={!!d.locked}
        title={d.locked ? 'Desbloquear' : 'Bloquear'}
        aria-label={d.locked ? 'Desbloquear' : 'Bloquear'}
        disabled={locked}
        onClick={() => onPatch({ locked: !d.locked })}
      >
        <ChartIcon name="lock" />
      </button>
      <button type="button" className="icon-btn" title="Eliminar" aria-label="Eliminar" disabled={off} onClick={onRemove}>
        <ChartIcon name="trash" />
      </button>
    </div>
  );
}

interface SidePanelProps {
  tab: 'objects' | 'data';
  onTab: (t: 'objects' | 'data') => void;
  onClose: () => void;
  drawings: ChartDrawing[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onCommit: (next: ChartDrawing[]) => void;
  indicators: Indicator[];
  onIndicators: (next: Indicator[]) => void;
  bars: Candle[];
  indData: Map<string, Record<string, Series>>;
  precision: number;
  setter: MutableRefObject<((i: number | null) => void) | null>;
  step: Step;
  stepLabel?: string;
  tz?: string;
  ink: (color: string) => string;
}

const ALL_STEPS = STEPS.map(([s]) => s);
const isHiddenEverywhere = (d: ChartDrawing) => ALL_STEPS.every((s) => d.hideOn?.includes(s));

/** Panel de la derecha de TradingView: árbol de objetos (dibujos e indicadores) y ventana de datos. */
function SidePanel({ tab, onTab, onClose, drawings, selected, onSelect, onCommit, indicators, onIndicators, bars, indData, precision, setter, step, stepLabel, tz, ink }: SidePanelProps) {
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    setter.current = setHover;
    return () => { setter.current = null; };
  }, [setter]);
  const patch = (id: string, p: Partial<ChartDrawing>) => onCommit(drawings.map((d) => (d.id === id ? { ...d, ...p } : d)));
  const move = (id: string, dir: -1 | 1) => {
    const i = drawings.findIndex((d) => d.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= drawings.length) return;
    const next = [...drawings];
    [next[i], next[j]] = [next[j]!, next[i]!];
    onCommit(next);
  };
  const i = hover != null && hover < bars.length ? hover : bars.length - 1;
  const bar = bars[i];
  const prev = bars[i - 1];
  const f = (v: number, d = precision) => v.toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });
  const icon = (n: IconName, title: string, run: () => void, on = false) => (
    <button type="button" title={title} aria-label={title} aria-pressed={on} onClick={run}><ChartIcon name={n} /></button>
  );
  return (
    <aside className="xp-candles__side" aria-label={tab === 'objects' ? 'Árbol de objetos' : 'Ventana de datos'}>
      <div className="xp-side__tabs" role="tablist" onKeyDown={tabKeys(['objects', 'data'] as const, tab, onTab)}>
        <button type="button" role="tab" aria-selected={tab === 'objects'} tabIndex={tab === 'objects' ? 0 : -1} className={tab === 'objects' ? 'on' : ''} onClick={() => onTab('objects')}>Objetos</button>
        <button type="button" role="tab" aria-selected={tab === 'data'} tabIndex={tab === 'data' ? 0 : -1} className={tab === 'data' ? 'on' : ''} onClick={() => onTab('data')}>Datos</button>
        <button type="button" className="xp-side__close" aria-label="Cerrar el panel" onClick={onClose}><ChartIcon name="close" /></button>
      </div>
      {tab === 'objects' ? (
        <div className="xp-side__list">
          <div className="xp-side__title">Dibujos ({drawings.length})</div>
          {[...drawings].reverse().map((d) => {
            const off = isHiddenEverywhere(d);
            return (
              <div key={d.id} className={`xp-side__row${d.id === selected ? ' on' : ''}${off ? ' is-off' : ''}`}>
                <button type="button" className="xp-side__name" onClick={() => onSelect(d.id)}>
                  <i style={{ background: d.color ?? DEFAULT_DRAWING_COLOR }} />
                  {TOOL_INFO[d.type as DrawTool]?.[0] ?? d.type}{d.text ? ` · ${d.text}` : ''}
                </button>
                <span className="xp-side__acts">
                  {icon(off ? 'eyeOff' : 'eye', off ? 'Mostrar' : 'Ocultar', () => patch(d.id, { hideOn: off ? undefined : ALL_STEPS }), !off)}
                  {icon('lock', d.locked ? 'Desbloquear' : 'Bloquear', () => patch(d.id, { locked: !d.locked || undefined }), !!d.locked)}
                  {icon('up', 'Subir (pintar encima)', () => move(d.id, 1))}
                  {icon('down', 'Bajar (pintar debajo)', () => move(d.id, -1))}
                  {icon('trash', 'Eliminar', () => { onCommit(drawings.filter((x) => x.id !== d.id)); if (selected === d.id) onSelect(null); })}
                </span>
              </div>
            );
          })}
          {!drawings.length && <p className="muted small xp-side__empty">Sin dibujos en este valor.</p>}
          <div className="xp-side__title">Indicadores ({indicators.length})</div>
          {indicators.map((ind) => (
            <div key={ind.id} className={`xp-side__row${ind.hidden ? ' is-off' : ''}`}>
              <span className="xp-side__name"><i style={{ background: ind.color }} />{INDICATOR_DEFS[ind.kind].name} <small className="muted">{indicatorLabel(ind)}</small></span>
              <span className="xp-side__acts">
                {icon(ind.hidden ? 'eyeOff' : 'eye', ind.hidden ? 'Mostrar' : 'Ocultar', () => onIndicators(indicators.map((x) => (x.id === ind.id ? { ...x, hidden: !x.hidden } : x))), !ind.hidden)}
                {icon('trash', 'Quitar', () => onIndicators(indicators.filter((x) => x.id !== ind.id)))}
              </span>
            </div>
          ))}
        </div>
      ) : bar ? (
        <dl className="xp-side__data">
          <dt>Fecha</dt><dd>{bar.t.length > 10 ? new Date(bar.t).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short', timeZone: tz }) : new Date(`${bar.t}T12:00:00Z`).toLocaleDateString('es-ES', { dateStyle: 'medium' })} · {stepLabel ?? STEP_LABEL[step]}</dd>
          <dt>Apertura</dt><dd>{f(bar.o)}</dd>
          <dt>Máximo</dt><dd>{f(bar.h)}</dd>
          <dt>Mínimo</dt><dd>{f(bar.l)}</dd>
          <dt>Cierre</dt><dd>{f(bar.c)}</dd>
          {prev && <><dt>Cambio</dt><dd className={bar.c >= prev.c ? 'up' : 'down'}>{bar.c >= prev.c ? '+' : ''}{f(bar.c - prev.c)} ({fmtPct(bar.c / prev.c - 1)})</dd></>}
          {bar.v != null && <><dt>Volumen</dt><dd>{fmtVolume(bar.v)}</dd></>}
          {indicators.filter((ind) => !ind.hidden).map((ind) => {
            const def = INDICATOR_DEFS[ind.kind];
            const values = indData.get(ind.id);
            return def.lines.map((l) => {
              const v = values?.[l.key]?.[i];
              return (
                <Fragment key={`${ind.id}-${l.key}`}>
                  <dt style={{ color: ink(indLineColor(ind, l)) }}>{indicatorLabel(ind)}{def.lines.length > 1 ? ` · ${l.label}` : ''}</dt>
                  <dd>{v == null ? '—' : def.format === 'volume' ? fmtVolume(v) : f(v, def.precision ?? precision)}</dd>
                </Fragment>
              );
            });
          })}
        </dl>
      ) : null}
    </aside>
  );
}

const SETTINGS_TABS = [['symbol', 'Símbolo'], ['status', 'Línea de estado'], ['scales', 'Escalas'], ['canvas', 'Lienzo'], ['events', 'Eventos']] as const;

interface SettingsPanelProps {
  cfg: ChartSettings;
  onPatch: (patch: Partial<ChartSettings>) => void;
  onReset: () => void;
  onClose: () => void;
  extra: {
    countdown: boolean; setCountdown: (v: boolean) => void;
    indLabels: boolean; setIndLabels: (v: boolean) => void;
    inverted: boolean; setInverted: (v: boolean) => void;
    side: 'right' | 'left'; setSide: (v: 'right' | 'left') => void;
    scale: ScaleMode; setScale: (v: ScaleMode) => void;
  };
}

/** Ajustes del gráfico, con las pestañas de la ventana de TradingView. */
function SettingsPanel({ cfg, onPatch, onReset, onClose, extra }: SettingsPanelProps) {
  const [tab, setTab] = useState<(typeof SETTINGS_TABS)[number][0]>('symbol');
  const boxRef = useRef<HTMLDivElement>(null);
  useModalFocus(boxRef, onClose);
  const check = (label: string, on: boolean, set: (v: boolean) => void) => (
    <label className="xp-set__row"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /> {label}</label>
  );
  const flag = (key: keyof ChartSettings, label: string) => check(label, cfg[key] as boolean, (v) => onPatch({ [key]: v }));
  /** Color con su vuelta al del tema (vacío). */
  const color = (key: 'bg' | 'gridColor', label: string, theme: string) => (
    <div className="xp-set__row">
      {label}
      <span className="xp-set__color">
        {cfg[key] && <button type="button" className="xp-set__reset" title="Volver al del tema" onClick={() => onPatch({ [key]: '' })}>Tema</button>}
        <input type="color" value={cfg[key] || theme} onChange={(e) => onPatch({ [key]: e.target.value })} aria-label={label} />
      </span>
    </div>
  );
  // Ventana centrada como la de TradingView (antes, un panel encajado en el gráfico).
  return createPortal(
    <div className="xp-indmodal__backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="xp-set" ref={boxRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Ajustes del gráfico" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <div className="xp-set__head">
        <strong>Ajustes del gráfico</strong>
        <button type="button" className="xp-cmp__close" aria-label="Cerrar" onClick={onClose}><ChartIcon name="close" /></button>
      </div>
      <div className="xp-set__body">
        <div className="xp-set__tabs" role="tablist" aria-label="Secciones" onKeyDown={tabKeys(SETTINGS_TABS.map(([id]) => id), tab, setTab)}>
          {SETTINGS_TABS.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        <div className="xp-set__page" role="tabpanel">
          {tab === 'symbol' && (
            <>
              <div className="xp-set__title">Velas</div>
              <label className="xp-set__row">Alcista <input type="color" value={cfg.up} onChange={(e) => onPatch({ up: e.target.value })} aria-label="Color alcista" /></label>
              <label className="xp-set__row">Bajista <input type="color" value={cfg.down} onChange={(e) => onPatch({ down: e.target.value })} aria-label="Color bajista" /></label>
              {flag('borders', 'Bordes')}
              {flag('wicks', 'Mechas')}
            </>
          )}
          {tab === 'status' && (
            <>
              <div className="xp-set__title">Símbolo</div>
              {flag('statusOhlc', 'Valores de la vela (A, M, m, C)')}
              {flag('statusChange', 'Cambio de la vela')}
              {flag('statusVolume', 'Volumen')}
              <div className="xp-set__title">Indicadores</div>
              {flag('indValues', 'Valores de los indicadores')}
            </>
          )}
          {tab === 'scales' && (
            <>
              <div className="xp-set__title">Escala de precios</div>
              <label className="xp-set__row">Modo
                <select value={extra.scale} onChange={(e) => extra.setScale(e.target.value as ScaleMode)}>
                  {SCALES.map(([m, , title]) => <option key={m} value={m}>{title.replace('Escala ', '')}</option>)}
                </select>
              </label>
              {check('Invertir escala', extra.inverted, extra.setInverted)}
              <label className="xp-set__row">Posición
                <select value={extra.side} onChange={(e) => extra.setSide(e.target.value as 'right' | 'left')}>
                  <option value="right">Derecha</option>
                  <option value="left">Izquierda</option>
                </select>
              </label>
              <div className="xp-set__title">Etiquetas</div>
              {check('Últimos valores de los indicadores', extra.indLabels, extra.setIndLabels)}
              {check('Cuenta atrás hasta el cierre de la vela', extra.countdown, extra.setCountdown)}
              {flag('highLow', 'Máximo y mínimo de lo visible')}
              {flag('prevClose', 'Cierre anterior')}
            </>
          )}
          {tab === 'canvas' && (
            <>
              <div className="xp-set__title">Fondo</div>
              {color('bg', 'Color de fondo', isDarkTheme() ? '#131722' : '#ffffff')}
              <div className="xp-set__title">Rejilla</div>
              {flag('vertGrid', 'Líneas verticales')}
              {flag('horzGrid', 'Líneas horizontales')}
              {color('gridColor', 'Color de la rejilla', isDarkTheme() ? '#2a2e39' : '#f0f3fa')}
              <div className="xp-set__title">Cruz del cursor</div>
              <label className="xp-set__row">Trazo
                <select value={cfg.crossStyle} onChange={(e) => onPatch({ crossStyle: e.target.value })}>
                  {CROSS_STYLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
              <div className="xp-set__title">Marca de agua</div>
              {flag('watermark', 'Símbolo de fondo')}
            </>
          )}
          {tab === 'events' && (
            <>
              {flag('dividends', 'Dividendos (D en la base de la vela)')}
              {flag('sessionBreaks', 'Separadores de sesión (en intradía)')}
            </>
          )}
        </div>
      </div>
      <div className="xp-set__foot">
        <button type="button" className="btn btn--small" onClick={onReset}>Restablecer</button>
        <button type="button" className="btn btn--small btn--primary" onClick={onClose}>Aceptar</button>
      </div>
    </div>
    </div>,
    modalHost(),
  );
}

/** Calendario de la barra de abajo: ir a una fecha. */
function GoToDate({ onGo }: { onGo: (date: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="xp-candles__goto">
      <button type="button" className="xp-candles__tb" title="Ir a una fecha" aria-label="Ir a una fecha" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChartIcon name="calendar" />
      </button>
      {open && (
        <input
          type="date"
          aria-label="Fecha a la que ir"
          autoFocus
          onChange={(e) => { if (e.target.value) { onGo(e.target.value); setOpen(false); } }}
          onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}
          onBlur={() => setOpen(false)}
        />
      )}
    </span>
  );
}

/** Hora y zona horaria de la barra de abajo («21:52:10 (UTC+1)»), como en TradingView. */
/** El reloj de TradingView abajo a la derecha: la hora en la zona del gráfico; al pulsarlo se elige la zona. */
function Clock({ tz, zone, onZone }: { tz?: string; zone: string; onZone: (z: string) => void }) {
  const [now, setNow] = useState(() => new Date());
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  const offMin = tzOffsetMin(now.getTime(), tz);
  const off = offMin / 60;
  const name = tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <span className="xp-candles__steps">
      <button type="button" className="xp-candles__clock num" title={`Zona horaria: ${name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: tz })} (UTC{off >= 0 ? '+' : '−'}{Math.abs(off)})
      </button>
      {open && (
        <div className="xp-candles__dd xp-candles__dd--right xp-candles__dd--up" role="menu" aria-label="Zona horaria">
          {TIME_ZONES.map(([z, label]) => (
            <div key={z} className="xp-candles__dd-row">
              <button type="button" role="menuitemradio" aria-checked={zone === z} className={zone === z ? 'is-on' : undefined} onClick={() => { setOpen(false); onZone(z); }}>
                <Check on={zone === z} /> {label}
              </button>
            </div>
          ))}
        </div>
      )}
    </span>
  );
}

/** Marca de las opciones activables de los menús (el ✓ de TradingView), con su hueco aunque esté apagada. */
function Check({ on }: { on: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {on && <path d="M4 9.5l3.5 3.5L14 5.5" />}
    </svg>
  );
}

interface IndSeries {
  ind: Indicator;
  def: IndicatorDef;
  pane: string;
  lines: Map<string, ISeriesApi<'Line' | 'Histogram'>>;
  fill: BandFillPrimitive | null;
  band: BandFillPrimitive | null;
  /** Lo último que se cargó en cada línea: con el precio en directo solo se actualiza lo que cambia. */
  points: Map<string, Point[]>;
}

/** Un indicador puesto: color, nombre, sus parámetros, ocultar y quitar. */
type CatalogGroup = { g: string; label: string; items: IndicatorDef[] };

/**
 * Ventana de indicadores como la de TradingView: centrada, con el buscador arriba, las categorías a la izquierda y la
 * lista a la derecha. Un clic añade el indicador (y la ventana sigue abierta para añadir más); los ajustes de cada uno
 * se cambian con su engranaje, aquí en «En el gráfico» o en la leyenda.
 */
function IndicatorsModal({ query, onQuery, indicators, catalog, onAdd, onTemplate, onSettings, onToggle, onRemove, onRemoveAll, onClose }: {
  query: string;
  onQuery: (q: string) => void;
  indicators: Indicator[];
  catalog: CatalogGroup[];
  onAdd: (kind: IndKind) => void;
  onTemplate: (items: (typeof TEMPLATES)[number]['items']) => void;
  onSettings: (id: string) => void;
  onToggle: (ind: Indicator) => void;
  onRemove: (id: string) => void;
  onRemoveAll: () => void;
  onClose: () => void;
}) {
  const [nav, setNav] = useState<string>('all');
  const boxRef = useRef<HTMLDivElement>(null);
  useModalFocus(boxRef, onClose);
  const searching = query.trim().length > 0;
  const view = searching ? 'all' : nav;
  const groups = view === 'all' ? catalog : catalog.filter((c) => c.g === view);
  const onChart = (kind: IndKind) => indicators.filter((i) => i.kind === kind).length;
  const navBtn = (id: string, label: string, count?: number) => (
    <button key={id} type="button" className={view === id ? 'on' : ''} aria-pressed={view === id} onClick={() => { setNav(id); onQuery(''); }}>
      <span>{label}</span>
      {count != null && <small>{count}</small>}
    </button>
  );
  return createPortal(
    <div className="xp-indmodal__backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        className="xp-indmodal"
        ref={boxRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Indicadores"
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.preventDefault(); // dentro de la ficha (un <dialog>), que no la cierre también
          e.stopPropagation();
          // Primero se borra lo escrito; con el buscador vacío, Escape cierra.
          if (query) onQuery('');
          else onClose();
        }}
      >
        <header className="xp-indmodal__head">
          <strong>Indicadores</strong>
          <button type="button" className="xp-indmodal__x" aria-label="Cerrar indicadores" title="Cerrar" onClick={onClose}>
            <ChartIcon name="close" />
          </button>
        </header>
        <div className="xp-indmodal__search">
          <ChartIcon name="search" />
          <input
            type="search"
            placeholder="Buscar"
            aria-label="Buscar indicador"
            value={query}
            // En el móvil no: sacaría el teclado antes de ver la lista.
            autoFocus={!matchMedia('(pointer: coarse)').matches}
            onChange={(e) => onQuery(e.target.value)}
          />
        </div>
        <div className="xp-indmodal__body">
          <nav className="xp-indmodal__nav" aria-label="Categorías">
            {indicators.length > 0 && navBtn('chart', 'En el gráfico', indicators.length)}
            {navBtn('templates', 'Plantillas')}
            <span className="xp-indmodal__navtitle">Integrados</span>
            {navBtn('all', 'Todos')}
            {catalog.map((c) => navBtn(c.g, c.label))}
          </nav>
          <div className="xp-indmodal__list">
            {view === 'chart' ? (
              <>
                <div className="xp-indmodal__listhead">
                  <span>En el gráfico</span>
                  <button type="button" className="xp-indmodal__link" onClick={onRemoveAll}>Quitar todos</button>
                </div>
                {indicators.map((ind) => {
                  const label = indicatorLabel(ind);
                  return (
                    <div key={ind.id} className={`xp-indmodal__row is-chart${ind.hidden ? ' is-off' : ''}`}>
                      <i className="xp-indmodal__dot" style={{ background: ind.color }} aria-hidden="true" />
                      <span className="xp-indmodal__name">{INDICATOR_DEFS[ind.kind].name}</span>
                      <small className="xp-indmodal__short">{label}</small>
                      <span className="xp-indmodal__actions">
                        <button type="button" title="Ajustes" aria-label={`Ajustes de ${label}`} onClick={() => onSettings(ind.id)}><ChartIcon name="settings" /></button>
                        <button type="button" title={ind.hidden ? 'Mostrar' : 'Ocultar'} aria-label={`${ind.hidden ? 'Mostrar' : 'Ocultar'} ${label}`} aria-pressed={!ind.hidden} onClick={() => onToggle(ind)}><ChartIcon name={ind.hidden ? 'eyeOff' : 'eye'} /></button>
                        <button type="button" title="Quitar" aria-label={`Quitar ${label}`} onClick={() => onRemove(ind.id)}><ChartIcon name="trash" /></button>
                      </span>
                    </div>
                  );
                })}
              </>
            ) : view === 'templates' ? (
              <>
                <div className="xp-indmodal__listhead"><span>Plantillas</span></div>
                {TEMPLATES.map((t) => (
                  <button key={t.id} type="button" className="xp-indmodal__row" onClick={() => onTemplate(t.items)}>
                    <span className="xp-indmodal__name">{t.label}</span>
                    <small className="xp-indmodal__short">{t.title}</small>
                  </button>
                ))}
              </>
            ) : (
              <>
                {groups.map(({ g, label, items }) => (
                  <section key={g} aria-label={label}>
                    <div className="xp-indmodal__listhead"><span>{label}</span></div>
                    {items.map((d) => {
                      const n = onChart(d.kind);
                      return (
                        <button key={d.kind} type="button" className="xp-indmodal__row" onClick={() => onAdd(d.kind)}>
                          <span className="xp-indmodal__name">{d.name}</span>
                          {n > 0 && <small className="xp-indmodal__count" title="En el gráfico">{n > 1 ? `✓ ${n}` : '✓'}</small>}
                          <small className="xp-indmodal__short">{d.short}</small>
                        </button>
                      );
                    })}
                  </section>
                ))}
                {groups.length === 0 && <p className="xp-indmodal__empty">Ningún indicador con «{query.trim()}».</p>}
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    modalHost(),
  );
}

/**
 * Ajustes de un indicador como el diálogo de TradingView: «Entradas» (los parámetros con su nombre, la fuente y sobre
 * qué se calcula) y «Estilo» (color, grosor y visibilidad de cada línea). Nada cambia hasta «Aceptar».
 */
function IndicatorDialog({ ind, bases, peers, symbol, name, onApply, onClose }: { ind: Indicator; bases: Indicator[]; peers: AlertPeer[]; symbol: string; name: string; onApply: (next: Indicator) => void; onClose: () => void }) {
  const def = INDICATOR_DEFS[ind.kind];
  const [tab, setTab] = useState<'inputs' | 'style' | 'alert'>('inputs');
  const boxRef = useRef<HTMLDivElement>(null);
  useModalFocus(boxRef, onClose);
  // Avisos solo de los indicadores que vigila el servidor, sobre el cierre y no sobre otro indicador.
  const alertable = !!ALERT_INDICATORS[ind.kind] && !ind.on && !ind.params.src;
  const [draft, setDraft] = useState<Indicator>(ind);
  const setParam = (key: string, v: number) => setDraft((d) => ({ ...d, params: { ...d.params, [key]: v } }));
  const setLine = (key: string, patch: { color?: string; width?: number; off?: boolean }) =>
    setDraft((d) => ({ ...d, style: { ...d.style, [key]: { ...d.style?.[key], ...patch } } }));
  // En el cuerpo de la página: dentro del gráfico el fondo oscuro solo taparía el gráfico.
  return createPortal(
    <div className="xp-inddlg__backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="xp-inddlg" ref={boxRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Ajustes de ${def.name}`} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
        <header className="xp-inddlg__head">
          <strong>{def.short}</strong>
          <span className="xp-inddlg__full">{def.name}</span>
          <button type="button" className="xp-cmp__close" aria-label="Cerrar" onClick={onClose}><ChartIcon name="close" /></button>
        </header>
        <div className="xp-inddlg__tabs" role="tablist" onKeyDown={tabKeys(alertable ? (['inputs', 'style', 'alert'] as const) : (['inputs', 'style'] as const), tab, setTab)}>
          <button type="button" role="tab" aria-selected={tab === 'inputs'} tabIndex={tab === 'inputs' ? 0 : -1} className={tab === 'inputs' ? 'on' : ''} onClick={() => setTab('inputs')}>Entradas</button>
          <button type="button" role="tab" aria-selected={tab === 'style'} tabIndex={tab === 'style' ? 0 : -1} className={tab === 'style' ? 'on' : ''} onClick={() => setTab('style')}>Estilo</button>
          {alertable && <button type="button" role="tab" aria-selected={tab === 'alert'} tabIndex={tab === 'alert' ? 0 : -1} className={tab === 'alert' ? 'on' : ''} onClick={() => setTab('alert')}>Aviso</button>}
        </div>
        <div className="xp-inddlg__body">
          {tab === 'alert' ? (
            <IndicatorAlertForm symbol={symbol} name={name} kind={ind.kind} params={ind.params} label={indicatorLabel(ind)} peers={peers} onDone={onClose} />
          ) : tab === 'inputs' ? (
            <>
              {bases.length > 0 && (
                <label className="xp-inddlg__row">Sobre
                  <select value={draft.on ?? ''} onChange={(e) => {
                    const base = bases.find((b) => b.id === e.target.value);
                    setDraft((d) => ({ ...d, on: base?.id, pane: base ? paneOf(base) : undefined }));
                  }}>
                    <option value="">Precio</option>
                    {bases.map((b) => <option key={b.id} value={b.id}>{indicatorLabel(b)}</option>)}
                  </select>
                </label>
              )}
              {def.params.map((p) => (
                <label key={p.key} className="xp-inddlg__row">{p.label}
                  {p.options ? (
                    <select value={draft.params[p.key]} onChange={(e) => setParam(p.key, Number(e.target.value))}>
                      {p.options.map((o, i) => <option key={o} value={i}>{o}</option>)}
                    </select>
                  ) : (
                    <input
                      type="number"
                      min={p.min}
                      max={p.max}
                      step={p.step}
                      defaultValue={draft.params[p.key]}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if (e.target.value !== '' && n >= p.min && n <= p.max) setParam(p.key, n);
                      }}
                    />
                  )}
                </label>
              ))}
              {!def.params.length && !bases.length && <p className="muted small">Este indicador no tiene parámetros.</p>}
            </>
          ) : (
            <>
              {def.lines.map((l) => {
                const st = draft.style?.[l.key];
                return (
                  <div key={l.key} className="xp-inddlg__row">
                    <label className="xp-inddlg__check">
                      <input type="checkbox" checked={!st?.off} onChange={(e) => setLine(l.key, { off: !e.target.checked })} /> {l.label}
                    </label>
                    <span className="xp-inddlg__style">
                      <input type="color" aria-label={`Color de ${l.label}`} value={indLineColor(draft, l)} onChange={(e) => (def.lines.length === 1 && !l.color ? setDraft((d) => ({ ...d, color: e.target.value })) : setLine(l.key, { color: e.target.value }))} />
                      {l.style !== 'histogram' && (
                        <select aria-label={`Grosor de ${l.label}`} value={st?.width ?? l.width ?? 1} onChange={(e) => setLine(l.key, { width: Number(e.target.value) })}>
                          {[1, 2, 3, 4].map((w) => <option key={w} value={w}>{w} px</option>)}
                        </select>
                      )}
                    </span>
                  </div>
                );
              })}
              {!def.lines.length && (
                <label className="xp-inddlg__row">Color
                  <input type="color" value={draft.color} onChange={(e) => setDraft((d) => ({ ...d, color: e.target.value }))} />
                </label>
              )}
            </>
          )}
        </div>
        <footer className="xp-inddlg__foot">
          <button type="button" className="btn btn--small" onClick={() => setDraft({ ...draft, params: defaultParams(ind.kind), style: undefined, on: undefined, pane: ind.on ? undefined : draft.pane })}>Valores predeterminados</button>
          <span className="xp-inddlg__spacer" />
          <button type="button" className="btn btn--small" onClick={onClose}>Cancelar</button>
          <button type="button" className="btn btn--small btn--primary" onClick={() => onApply(draft)}>Aceptar</button>
        </footer>
      </div>
    </div>,
    modalHost(),
  );
}

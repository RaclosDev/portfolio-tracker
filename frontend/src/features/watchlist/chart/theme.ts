/** Colores, letra y formato de precios del gráfico: los de TradingView en los dos temas, y lo que pide la librería. */
import {
  AreaSeries,
  BarSeries,
  BaselineSeries,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  LineStyle,
  LineType,
  type IChartApi,
  type ISeriesApi,
  type SeriesType,
} from 'lightweight-charts';
import { useSyncExternalStore } from 'react';
import type { ChartLine } from '../chartLines.ts';
import { fmtVolume } from '../indicators.ts';
import { type ChartType } from './constants.ts';

/** Color CSS (variables, color-mix…) resuelto a rgb, que es lo que entiende el gráfico. */
export function resolveColor(css: string): string {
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
export function isDarkTheme() {
  const m = resolveColor('var(--surface)').match(/\d+/g)?.map(Number) ?? [255, 255, 255];
  return 0.2126 * m[0]! + 0.7152 * m[1]! + 0.0722 * m[2]! < 128;
}

/** Qué tema se ve (claro u oscuro, piel): cambia al tocarlo en Ajustes o en el sistema. */
export const themeKey = () => {
  const d = document.documentElement;
  return `${d.dataset.theme ?? ''}|${d.className}|${matchMedia('(prefers-color-scheme: dark)').matches}`;
};

export function subscribeTheme(onChange: () => void) {
  const mo = new MutationObserver(onChange);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
  const mq = matchMedia('(prefers-color-scheme: dark)');
  mq.addEventListener('change', onChange);
  return () => { mo.disconnect(); mq.removeEventListener('change', onChange); };
}

export let surfaceOf = { key: '', color: '' };

/** El fondo resuelto se recalcula solo si cambia el tema (resolverlo toca el DOM). */
export const surfaceSnapshot = () => {
  const key = themeKey();
  if (key !== surfaceOf.key) surfaceOf = { key, color: resolveColor('var(--surface)') };
  return surfaceOf.color;
};

/** Fondo del gráfico en el tema que se ve, resuelto a rgb: los textos de color de la leyenda se ajustan a él. */
export const useChartSurface = () => useSyncExternalStore(subscribeTheme, surfaceSnapshot);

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

export const CROSS_STYLES = [['dashed', 'Discontinua'], ['dotted', 'Punteada'], ['solid', 'Continua']] as const;

export const DEFAULT_CHART_SETTINGS: ChartSettings = {
  up: TV.up, down: TV.down, borders: true, wicks: true, vertGrid: true, horzGrid: true, watermark: false,
  statusOhlc: true, statusChange: true, statusVolume: false, indValues: true,
  highLow: false, prevClose: false, sessionBreaks: false, dividends: true,
  bg: '', gridColor: '', crossStyle: 'dashed',
};

export const isSettings = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v)
  && Object.entries(v).every(([k, x]) => k in DEFAULT_CHART_SETTINGS && typeof x === typeof DEFAULT_CHART_SETTINGS[k as keyof ChartSettings]
    && (typeof x !== 'string' || (k === 'crossStyle' ? CROSS_STYLES.some(([c]) => c === x) : /^#[0-9a-f]{6}$/i.test(x) || ((k === 'bg' || k === 'gridColor') && x === ''))));

/** Colores elegidos en los ajustes: los lee themeColors() en cada repintado (se ponen al día en cada render). */
export const CUSTOM = { up: TV.up as string, down: TV.down as string, grid: '', crossStyle: 'dashed' };

export function themeColors() {
  const t = isDarkTheme() ? TV.dark : TV.light;
  return { ...t, grid: CUSTOM.grid || t.grid, up: CUSTOM.up, down: CUSTOM.down, accent: '#2962FF', crossStyle: CUSTOM.crossStyle };
}

export type Colors = ReturnType<typeof themeColors>;

/**
 * Letra de la app para los ejes y etiquetas del gráfico. El lienzo no hereda nada: con «inherit» la librería
 * acababa en la letra por defecto del navegador (10 px sans-serif), más pequeña y distinta del resto de la app.
 */
export const chartFont = () => '"Inter Variable", Inter, "Segoe UI", system-ui, -apple-system, Roboto, sans-serif';

/**
 * Precios de los ejes con coma decimal, como el resto de la app (16,42 y no 16.42): la librería formatea los
 * precios sin mirar el idioma. Un formateador por número de decimales, reutilizado.
 */
export const ES_FORMATS = new Map<number, Intl.NumberFormat>();

export function esPrice(digits: number) {
  let f = ES_FORMATS.get(digits);
  if (!f) ES_FORMATS.set(digits, (f = new Intl.NumberFormat('es-ES', { minimumFractionDigits: digits, maximumFractionDigits: digits })));
  const fmt = f;
  return { type: 'custom' as const, minMove: 10 ** -digits, formatter: (p: number) => fmt.format(p) };
}

/** Volumen en el eje, escrito como en la leyenda («8,71 M»; el formato de la librería pone «8.71M»). */
export const esVolume = { type: 'custom' as const, minMove: 0.01, formatter: fmtVolume };

/**
 * Cruz del cursor: líneas discontinuas suaves y etiquetas de precio y fecha con fondo neutro que contrasta en los
 * dos temas (la librería elige sola el color del texto encima).
 */
export function crosshairOptions(c: Colors) {
  const style = c.crossStyle === 'solid' ? LineStyle.Solid : c.crossStyle === 'dotted' ? LineStyle.Dotted : LineStyle.LargeDashed;
  const line = { color: c.cross, width: 1 as const, style, labelBackgroundColor: c.crossLabel };
  return { vertLine: line, horzLine: line };
}

export function mainSeriesOptions(kind: ChartType, c: Colors) {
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
export function addMainSeries(chart: IChartApi, kind: ChartType, c: Colors): ISeriesApi<SeriesType> {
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

/** Color de una línea fija, ya resuelto para el gráfico. */
export function lineColor(l: ChartLine, c: Colors) {
  if (l.status === 'broker' || l.status === 'consensus') return resolveColor(`var(--pm-${l.status})`);
  if (l.status && l.status !== 'unknown') return resolveColor(`var(--${l.status}-fg)`);
  return l.style === 'dotted' ? c.text : c.accent;
}

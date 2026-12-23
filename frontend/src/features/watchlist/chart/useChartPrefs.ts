import { useAccountPref } from '../../../lib/accountPrefs.ts';
import { EXT_KEY, STEP_KEY } from '../candlesQueries.ts';
import { parseInterval, type PeriodId, type Step } from '../chartDrawing.ts';
import { type Indicator } from '../indicators.ts';
import {
  type ChartType,
  type ScaleMode,
  type CompareEntry,
  validCompare,
  type DrawTool,
  STEPS,
  DEFAULT_FAV_STEPS,
  isStepList,
  validZone,
  CHART_TYPES,
  SCALES,
  TOOL_INFO,
  type CursorKind,
  CURSORS,
  DEFAULT_INDICATORS,
  VOLUME_ADDED_KEY,
  type SavedTemplate,
  NO_TEMPLATES,
  isTemplates,
  NO_HEIGHTS,
  NO_PERIODS,
  isPeriods,
  isHeights,
  isIndicators,
} from './constants.ts';
import { type ChartSettings, DEFAULT_CHART_SETTINGS, isSettings } from './theme.ts';
import { type DrawTpl, isDrawTpl } from './EditBar.tsx';

/** Vista e indicadores del gráfico: valen para todos los valores y se guardan en la cuenta (iguales en todos los dispositivos). */
export const usePersisted = useAccountPref;

/**
 * Las 27 preferencias del gráfico (intervalo, tipo, escala, indicadores, dibujo, ajustes…), cada una con su setter.
 * Se guardan en la cuenta y valen para todos los valores y dispositivos.
 */
export function useChartPrefs() {
  const [zone, setZone] = usePersisted<string>('watchlist.velas.zonaHoraria', 'local', validZone);
  const [step, setStep] = usePersisted<Step>(STEP_KEY, 'D', (v) => STEPS.some(([s]) => s === v));
  /**
   * Horario ampliado de TradingView: en intradía se piden también las velas de la preapertura, de después del
   * cierre y de la sesión nocturna (EE. UU.), con su fondo sombreado. Sin ese horario en la bolsa, las de siempre.
   */
  const [extHours, setExtHours] = usePersisted<boolean>(EXT_KEY, false, (v) => typeof v === 'boolean');
  const [chartType, setChartType] = usePersisted<ChartType>('watchlist.velas.tipo', 'candles', (v) => CHART_TYPES.some(([t]) => t === v));
  const [scale, setScale] = usePersisted<ScaleMode>('watchlist.velas.escala', 'normal', (v) => SCALES.some(([s]) => s === v));
  // Periodo elegido a mano en cada tamaño de vela («1h», «D», «2D»…). El que había antes, uno solo para todos
  // (`watchlist.velas.periodo`), ya no se lee: con velas de un minuto enseñaba un año.
  const [periods, setPeriods] = usePersisted<Record<string, PeriodId>>('watchlist.velas.periodos', NO_PERIODS, isPeriods);
  const [storedInd, setIndicators] = usePersisted<Indicator[]>('watchlist.velas.indicadores', DEFAULT_INDICATORS, isIndicators);
  const [volumeAdded, setVolumeAdded] = usePersisted<boolean>(VOLUME_ADDED_KEY, false, (v) => v === true || v === 1 || v === '1');
  const [magnet, setMagnet] = usePersisted<boolean>('watchlist.velas.iman', false, (v) => typeof v === 'boolean');
  // Imán débil (solo pega si el punto está cerca del precio de la vela) o fuerte (siempre), como en TradingView.
  const [magnetMode, setMagnetMode] = usePersisted<'weak' | 'strong'>('watchlist.velas.imanModo', 'weak', (v) => v === 'weak' || v === 'strong');
  /** La escala de precios se abre hasta que se ven todas las líneas: compras, orden, objetivos y horizontales dibujadas. */
  const [fitLines, setFitLines] = usePersisted<boolean>('watchlist.velas.todasLineas', false, (v) => typeof v === 'boolean');
  // Cursores de TradingView: cruz, punto, flecha y goma de borrar (un clic quita el dibujo).
  const [cursorKind, setCursorKind] = usePersisted<CursorKind>('watchlist.velas.cursor', 'cross', (v) => CURSORS.some(([k]) => k === v));
  const [drawTpls, setDrawTpls] = usePersisted<DrawTpl[]>('watchlist.velas.plantillasDibujo', [], (v) => Array.isArray(v) && v.every(isDrawTpl));
  const [inverted, setInverted] = usePersisted<boolean>('watchlist.velas.invertida', false, (v) => typeof v === 'boolean');
  // «Mover la escala a la izquierda» de TradingView: la escala de precios (y la de cada panel) a un lado u otro.
  const [side, setSide] = usePersisted<'right' | 'left'>('watchlist.velas.escalaLado', 'right', (v) => v === 'right' || v === 'left');
  const [indLabels, setIndLabels] = usePersisted<boolean>('watchlist.velas.etiquetasIndicadores', true, (v) => typeof v === 'boolean');
  const [countdown, setCountdown] = usePersisted<boolean>('watchlist.velas.cuentaAtras', true, (v) => typeof v === 'boolean');
  const [settings, setSettings] = usePersisted<ChartSettings>('watchlist.velas.ajustes', DEFAULT_CHART_SETTINGS, isSettings);
  const [favSteps, setFavSteps] = usePersisted<Step[]>('watchlist.velas.intervalosFavoritos', DEFAULT_FAV_STEPS, isStepList);
  /** Intervalo personalizado: el de la fuente (`step`) por `mult` (2h = 2 × 1h). Con 1, el intervalo tal cual. */
  const [mult, setMult] = usePersisted<number>('watchlist.velas.multiplo', 1, (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 1440);
  const [customSteps, setCustomSteps] = usePersisted<string[]>('watchlist.velas.intervalosPropios', [], (v) =>
    Array.isArray(v) && v.length <= 20 && v.every((x) => typeof x === 'string' && parseInterval(x) != null));
  // En escritorio la barra de dibujo se pliega con su flecha de abajo (y se recuerda), como en TradingView.
  const [barFolded, setBarFolded] = usePersisted<boolean>('watchlist.velas.barraPlegada', false, (v) => typeof v === 'boolean');
  // Herramientas favoritas: estrella en cada submenú y barra flotante con ellas.
  const [favTools, setFavTools] = usePersisted<DrawTool[]>(
    'watchlist.velas.favDibujo', [],
    (v) => Array.isArray(v) && v.every((t) => typeof t === 'string' && t in TOOL_INFO),
  );
  /** Pantalla baja (móvil en horizontal): el panel de indicadores pliega lo que ya está en el gráfico. */

  /** Precios ajustados por dividendos (hacia atrás, como Yahoo o TradingView): lo de hoy no cambia. */
  const [adjustDiv, setAdjustDiv] = usePersisted<boolean>('watchlist.velas.dividendos', false, (v) => typeof v === 'boolean');
  /**
   * Comparar con un índice u otro valor: se recuerda para todos los valores. Se dibuja en % desde el primer día
   * visible (la escala en % de la librería vuelve a tomar esa base al mover o acercar el gráfico) y siempre con
   * dividendos, que es lo justo frente a un fondo de acumulación.
   */
  const [compareRaw, setCompareRaw] = usePersisted<CompareEntry[] | CompareEntry | null>('watchlist.velas.comparar', null, validCompare);
  const [paneHeights, setPaneHeights] = usePersisted<Record<string, number>>('watchlist.velas.alturas', NO_HEIGHTS, isHeights);
  // Plantillas propias: guardan los indicadores tal cual (con sus paneles) y al cargarlas los sustituyen, como en TradingView.
  const [myTemplates, setMyTemplates] = usePersisted<SavedTemplate[]>('watchlist.velas.plantillas', NO_TEMPLATES, isTemplates);
  return {
    zone, setZone, step, setStep, extHours, setExtHours, chartType, setChartType, scale, setScale,
    periods, setPeriods, storedInd, setIndicators, volumeAdded, setVolumeAdded, magnet, setMagnet,
    magnetMode, setMagnetMode, fitLines, setFitLines, cursorKind, setCursorKind, drawTpls, setDrawTpls,
    inverted, setInverted, side, setSide, indLabels, setIndLabels, countdown, setCountdown, settings,
    setSettings, favSteps, setFavSteps, mult, setMult, customSteps, setCustomSteps, barFolded,
    setBarFolded, favTools, setFavTools, adjustDiv, setAdjustDiv, compareRaw, setCompareRaw, paneHeights,
    setPaneHeights, myTemplates, setMyTemplates,
  };
}

/** Lo que devuelve `useChartPrefs`. */
export type ChartPrefs = ReturnType<typeof useChartPrefs>;

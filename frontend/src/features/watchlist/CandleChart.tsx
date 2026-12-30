import type { Candle, ChartDrawing, ChartDrawingType, ChartPoint } from '@/shared';
import { focusManager, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ColorType,
  createChart,
  createSeriesMarkers,
  createTextWatermark,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  type AutoscaleInfo,
  type IChartApi,
  type IPaneApi,
  type IPriceLine,
  type ISeriesApi,
  type Logical,
  type LogicalRange,
  type MouseEventParams,
  type SeriesMarker,
  type SeriesType,
  type Time,
} from 'lightweight-charts';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { api } from '../../api/client.ts';
import { LANDSCAPE_PHONE, MOBILE, TOUCH, useMedia } from '../../lib/useMedia.ts';
import { useAccountPref, usePrefs } from '../../lib/accountPrefs.ts';
import { rotateFullEnabled } from '../../lib/chartPrefs.ts';
import { BackClose } from '../../components/backClose.ts';
import { confirmAction, toast } from '../../components/feedback.tsx';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { PriceAlertDialog, TrendAlertDialog, usePriceAlerts, type PriceAlert } from '../alerts/PriceAlerts.tsx';
import { BENCHMARKS } from './benchmarks.ts';
import { scrollBehavior } from '../../lib/motion.ts';
import { canShareFiles, composeImage, downloadImage, shareImage } from '../../lib/shareImage.ts';
import { inverse, isNoop, undoOn, type DrawingsChange } from './drawingsChange.ts';
import { drawingsQuery, useDrawingsSave } from './drawingsQuery.ts';
import { alertWins, followLines, onLine } from './lineAlerts.ts';
import { readCandles, saveCandles, type CandlesData } from './savedCandles.ts';
import { allCandlesQuery, candlesQuery, intradayQuery, isIntradayInterval } from './candlesQueries.ts';
import { ExtendedHoursPrimitive } from './ExtendedHoursPrimitive.ts';
import { extTitle as quoteExtTitle } from '../../components/SessionMark.tsx';
import { Icon } from '../../components/Icon.tsx';
import { shortTitle, type ChartLine, type ChartMark } from './chartLines.ts';
import {
  aggregate,
  groupBars,
  intervalLabel,
  intervalTitle,
  parseInterval,
  distToSegment,
  dragHandle,
  fromLogical,
  insidePolygon,
  moveDrawing,
  prevCloseBar,
  newDrawingId,
  patchDrawings,
  placeDrawing,
  eventBar,
  markBars,
  barsUntil,
  defaultPeriod,
  periodFits,
  stepFor,
  intradayStart,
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
  type PeriodId,
  type Step,
  type Tool,
} from './chartDrawing.ts';
import { ChartIcon, type IconName } from './chartIcons.tsx';
import { SymbolSearchModal } from './SymbolSearchModal.tsx';
import { DEFAULT_TEXT, DrawingsPrimitive } from './DrawingsPrimitive.ts';
import { BandFillPrimitive } from './BandFillPrimitive.ts';
import { sessionOf } from '../../lib/marketHours.ts';
import { chartGrid } from '../../lib/barGrid.ts';
import type { PriceMoment } from '../alerts/trendLine.ts';
import { CountdownPrimitive, msToBarClose, msToPeriodClose, sessionZone } from './CountdownPrimitive.ts';
import { SessionBreaksPrimitive } from './SessionBreaksPrimitive.ts';
import { VolumeProfilePrimitive } from './VolumeProfilePrimitive.ts';
import { adjustForDividends } from './dividendAdjust.ts';
import { pricePrecision } from './pricePrecision.ts';
import { indexAtOrBefore, type ChartSync } from './chartSync.ts';
import { alignCompare } from './chart/compareAlign.ts';
import { linePoints, loadPoints, type Point } from './chart/seriesUpdate.ts';
import { useRovingToolbar } from './chart/useRovingToolbar.ts';
import { legible } from './chart/legible.ts';
import { dragPair, heightsAfterDrag, moveBorder, staysMaximized } from './chart/paneHeights.ts';
import {
  defaultParams,
  IND_COLORS,
  TV_COLORS,
  IND_GROUPS,
  INDICATOR_DEFS,
  barsPerYear,
  computeAll,
  lineColor as indLineColor,
  SOURCE_KINDS,
  MAIN_PANE,
  movePane,
  moveToNewPane,
  moveToPane,
  paneOf,
  paneOrder,
  lineOff,
  listedLines,
  restoreIndicators,
  withBases,
  withDependents,
  indicatorLabel,
  normalizeIndicator,
  TEMPLATES,
  fmtVolume,
  hasVolume,
  NEEDS_VOLUME,
  type Indicator,
  type IndicatorDef,
  type IndKind,
} from './indicators.ts';
import {
  type ChartType,
  TYPE_ICON,
  OHLC_TYPES,
  type ScaleMode,
  type CompareEntry,
  MAX_COMPARE,
  COMPARE_COLORS,
  compareList,
  type DrawTool,
  NO_DRAWINGS,
  NO_CANDLES,
  NO_DIVIDENDS,
  WEAK_MAGNET_PX,
  HIT_PX,
  HANDLE_PX,
  TOUCH_SLOP,
  COPY_SHIFT,
  rangeTexts,
  esFixed,
  RIGHT_OFFSET,
  STEPS,
  STEP_SHORT,
  STEP_GROUPS,
  STEP_LABEL,
  validZone,
  CHART_TYPES,
  SCALES,
  TOOL_INFO,
  GROUPS,
  ALERT_LINES,
  CURSORS,
  SHORTCUTS,
  VOLUME_INDICATOR,
  IND_LIST,
  LEVEL_COLOR,
  INTRADAY_MINUTES,
  subStretch,
  FOLD_PX,
  FOLD_TOUCH_PX,
  NO_FOLDS,
  fold,
  alpha,
  type ChartLayout,
  CHART_LAYOUTS,
  TIME_ZONES,
  fmtPct,
} from './chart/constants.ts';
import { chartTime, crosshairTime, repeatedHour, timeOf } from './chart/time.ts';
import {
  resolveColor,
  isDarkTheme,
  useChartSurface,
  TV,
  type ChartSettings,
  DEFAULT_CHART_SETTINGS,
  CUSTOM,
  themeColors,
  chartFont,
  esPrice,
  esVolume,
  crosshairOptions,
  mainSeriesOptions,
  addMainSeries,
  lineColor,
} from './chart/theme.ts';
import { heikinAshi, prependOlder, useStableDates, sameBar } from './chart/bars.ts';
import { ChartError, CustomStep, GoToDate, Clock, Check, ScaleMenu, BarMenu, MenuRow } from './chart/controls.tsx';
import { Legend } from './chart/Legend.tsx';
import { tplStyle, EditBar } from './chart/EditBar.tsx';
import { SidePanel } from './chart/SidePanel.tsx';
import { SettingsPanel } from './chart/SettingsPanel.tsx';
import { IndicatorsModal } from './chart/IndicatorsModal.tsx';
import { IndicatorDialog } from './chart/IndicatorDialog.tsx';
import { useChartPrefs } from './chart/useChartPrefs.ts';
import { useFocusBack } from './chart/useFocusBack.ts';

interface Props {
  symbol: string;
  name: string;
  /** ISIN, para el logo de la leyenda (sin él, el que se recuerde del símbolo o las iniciales). */
  isin?: string | null;
  /** Último precio conocido, para afinar los decimales. */
  price?: number | null;
  /** La cotización de la ficha, para saber de cuándo es el precio (los fondos no tienen precio en directo). */
  quote?: PriceMoment | null;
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

/**
 * Vuelve a pedir las velas cada minuto. Con `refetchInterval` no llegaba nunca con la bolsa abierta: el precio en directo
 * escribe en la misma consulta cada dos segundos y eso reinicia su temporizador.
 */
function useEveryMinute(refetch: () => unknown, on: boolean) {
  useEffect(() => {
    if (!on) return;
    const timer = window.setInterval(() => { if (focusManager.isFocused()) void refetch(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [refetch, on]);
}

const NO_LINES: ChartLine[] = [];
const NO_ALERTS: PriceAlert[] = [];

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
  const tz = zone === 'local' ? undefined : zone === 'exchange' ? sessionOf(props.symbol)?.tz : zone;
  return <ChartView key={tz ?? 'local'} {...props} tz={tz} />;
}

function ChartView({ symbol, name, isin, price: quoted, quote, lines: allLines, tvSymbol, marks, layout, onPickSymbol, sync, head, tz }: Props & { tz?: string }) {
  const {
    zone, setZone, step, setStep, extHours, setExtHours, chartType, setChartType, scale, setScale,
    periods, setPeriods, storedInd, setIndicators, volumeAdded, setVolumeAdded, magnet, setMagnet,
    magnetMode, setMagnetMode, fitLines, setFitLines, cursorKind, setCursorKind, drawTpls, setDrawTpls,
    inverted, setInverted, side, setSide, indLabels, setIndLabels, countdown, setCountdown, settings,
    setSettings, favSteps, setFavSteps, mult, setMult, customSteps, setCustomSteps, barFolded,
    setBarFolded, favTools, setFavTools, adjustDiv, setAdjustDiv, compareRaw, setCompareRaw, paneHeights,
    setPaneHeights, myTemplates, setMyTemplates,
  } = useChartPrefs();
  const tzRef = useRef(tz);
  const qc = useQueryClient();
  const candlesQ = useQuery(candlesQuery(symbol));
  useEveryMinute(candlesQ.refetch, true);
  const drawingsQ = useQuery(drawingsQuery(qc, symbol));
  /**
   * Hasta que los dibujos del valor se han cargado bien no se puede dibujar: guardar sobre una lista que no se
   * conoce (cargando o fallida) sustituiría en el servidor todos los dibujos anteriores (ver `drawingsQueue`).
   */
  const drawingsReady = drawingsQ.data !== undefined;
  /** Hay un trazo, un dibujo o un aviso cogido con el puntero. */
  const heldRef = useRef<() => boolean>(() => false);
  const { queue, save } = useDrawingsSave(qc, symbol, () => heldRef.current() || pending.length > 0 || !!document.activeElement?.matches('.xp-candles :is(input, textarea)'));
  const drawings = drawingsQ.data ?? NO_DRAWINGS;
  // Un valor ya abierto otras veces sale con las velas de la última hasta que llegan las de ahora (`savedCandles.ts`).
  const [saved, setSaved] = useState<{ symbol: string; data: CandlesData } | null>(null);
  const arrived = candlesQ.data !== undefined;
  useEffect(() => {
    if (qc.getQueryData(['candles', symbol])) return;
    let live = true;
    void readCandles(symbol).then((data) => { if (live && data) setSaved({ symbol, data }); });
    return () => { live = false; };
  }, [qc, symbol]);
  // Una vez por valor, no en cada precio en directo: la última vela de hoy se corrige sola.
  useEffect(() => {
    const data = arrived ? qc.getQueryData<CandlesData>(['candles', symbol]) : undefined;
    if (data) void saveCandles(symbol, data);
  }, [arrived, qc, symbol]);
  const showingSaved = !arrived && saved?.symbol === symbol;
  const recent = candlesQ.data?.candles ?? (showingSaved ? saved.data.candles : NO_CANDLES);
  /** Toda la historia del valor: se pide solo al alejar el gráfico hasta el principio de los cinco años. */
  const [wantAllOf, setWantAllOf] = useState<string | null>(null);
  const wantAll = wantAllOf === symbol;
  const allQ = useQuery({ ...allCandlesQuery(symbol), enabled: wantAll });
  const older = allQ.data?.candles;
  // Lo antiguo se antepone a las velas recientes, que son las que se actualizan en directo.
  const candles = useMemo(() => prependOlder(older, recent), [older, recent]);
  const flat = candles.length > 0 && candles.every((c) => c.o === c.c && c.h === c.c && c.l === c.c);
  // Los fondos solo tienen valor liquidativo diario: sin intradía.
  const intraday = isIntraday(step) && !flat;
  const intradayQ = useQuery({
    ...intradayQuery(symbol, isIntradayInterval(step) ? step : '1h', extHours),
    enabled: intraday,
  });
  useEveryMinute(intradayQ.refetch, intraday);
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
  const daily = candlesQ.data;
  const intradayData = intradayQ.data;
  // También al llegar velas nuevas: si no, la última se quedaba con el precio de la fuente, anterior al que ya se veía.
  useEffect(() => {
    if (!liveQuote?.price) return;
    // Un precio que ya no se renueva no pisa unas velas más recientes.
    if (Date.now() - (qc.getQueryState(['live', symbol])?.dataUpdatedAt ?? 0) > 30_000) return;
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
  }, [liveQuote, qc, symbol, intraday, step, extHours, daily, intradayData]);
  // Lo guardado puede venir en el formato antiguo de las medias: se lee ya normalizado.
  const indicators = useMemo(() => storedInd.map((i) => normalizeIndicator(i)!), [storedInd]);
  // Quien ya tenía indicadores guardados de antes del volumen lo recibe una vez, como los nuevos.
  const prefsReady = usePrefs().data !== undefined;
  useEffect(() => {
    if (!prefsReady || volumeAdded) return;
    setVolumeAdded(true);
    if (!storedInd.some((i) => i.kind === 'volume')) setIndicators([...storedInd, VOLUME_INDICATOR]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefsReady, volumeAdded]);
  const [indQuery, setIndQuery] = useState('');
  const [stay, setStay] = useState(false);
  const [lockAll, setLockAll] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [pickedTool, setTool] = useState<Tool>('cursor');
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
  const [menu, setMenu] = useState<{ x: number; y: number; price: number | null; scale?: boolean; plus?: boolean; /** Sobre un oscilador. */ sub?: boolean } | null>(null);
  /** «+» que sigue al cursor junto a la escala de precios (aviso o línea horizontal a ese precio). */
  const plusRef = useRef<HTMLButtonElement>(null);
  const sideRef = useRef(side);
  const [scaleW, setScaleW] = useState(56);
  sideRef.current = side;
  const menuRef = useRef<HTMLDivElement>(null);
  const [indOpen, setIndOpen] = useState(false);
  /** Desplegable abierto de la barra de arriba (intervalos o plantillas). */
  const [topMenu, setTopMenu] = useState<'step' | 'templates' | null>(null);
  const syncRef = useRef(sync);
  syncRef.current = sync;
  const selfRef = useRef({});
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
  /** Lo que se escribe con números sobre el gráfico para cambiar de intervalo («5», «2h»…), como en TradingView. */
  const [typedInterval, setTypedInterval] = useState<string | null>(null);
  const pickInterval = (s: Step, n = 1) => { setStep(s); setMult(n); };
  /** Una vela propia: se queda en la lista para la próxima vez. */
  const addStep = (c: { step: Step; n: number }) => {
    const txt = intervalLabel(c.step, c.n);
    if (c.n > 1 && !customSteps.includes(txt)) setCustomSteps([...customSteps, txt]);
    pickInterval(c.step, c.n);
  };
  const [full, setFull] = useState(false);
  // La escala de precio se ajusta sola hasta que se estira a mano (arrastrando el eje), como el «auto» de TradingView.
  const [autoOn, setAutoOn] = useState(true);
  const touch = useMedia(TOUCH);
  const landscapePhone = useMedia(LANDSCAPE_PHONE);
  /** Pantalla completa en un móvil girado: las barras en una fila y las velas con todo el alto. */
  const row = full && landscapePhone;
  const phone = useMedia(MOBILE);
  /** Lo que cabe en las barras según el ancho del propio gráfico (en la ficha de una tableta es la mitad de la pantalla). */
  const [chartWidth, setChartWidth] = useState(1440);
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    // En tramos de 20 px: arrastrar el borde de la ventana no repinta el gráfico a cada píxel.
    const measure = () => { if (el.clientWidth) setChartWidth(Math.floor(el.clientWidth / 20) * 20); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const below = (mouse: number, finger: number) => !phone && chartWidth < (touch ? finger : mouse);
  const noClock = phone || below(600, 720);
  const noScales = below(440, 600);
  /** Las etiquetas largas de las líneas tapan las velas y la leyenda. */
  const tightChart = phone || chartWidth < 440;
  /** Lo que aun así no cabe de verdad en la barra (letra grande, símbolo largo), medido a este ancho. */
  const [tight, setTight] = useState({ at: '', undo: false });
  const tightKey = `${chartWidth} ${symbol}`;
  const oneStep = below(640, 700) || (!phone && tight.at === tightKey);
  const noUndo = below(420, 0) || (!phone && tight.at === tightKey && tight.undo);
  useLayoutEffect(() => {
    const steps = topBarRef.current?.querySelector('.xp-candles__favsteps'), bar = steps?.closest('.xp-candles__scroll');
    if (phone || !steps || !bar) return;
    const over = (el: Element) => el.scrollWidth > el.clientWidth + 1;
    // Con sitio para unos cuantos, los intervalos favoritos se deslizan; con menos, solo el puesto.
    if (!oneStep && over(steps) && steps.clientWidth < 136) setTight({ at: tightKey, undo: false });
    else if (oneStep && !noUndo && over(bar)) setTight({ at: tightKey, undo: true });
    else if (!oneStep && over(steps)) {
      const on = steps.querySelector<HTMLElement>('.on'), left = on ? on.getBoundingClientRect().left - steps.getBoundingClientRect().left : 0;
      if (on && (left < 0 || left + on.offsetWidth > steps.clientWidth)) steps.scrollLeft += left - (steps.clientWidth - on.offsetWidth) / 2;
    }
  }, [phone, oneStep, noUndo, tightKey, step, mult, favSteps]);
  /** Panel con sus botones a la vista (en el móvil van plegados). */
  const [paneMenu, setPaneMenu] = useState<string | null>(null);
  /** En el móvil, también girado, el intervalo es un desplegable en vez de nueve botones. */
  const stepSelect = phone;
  /** Con el dedo la barra de dibujo va plegada tras el lápiz hasta que se pide: quita ancho y forzaba el alto. */
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsFolded = touch ? !toolsOpen && tool === 'cursor' : barFolded;
  const toggleFav = (t: DrawTool) => setFavTools((f) => (f.includes(t) ? f.filter((x) => x !== t) : [...f, t]));
  // Con el dedo y fuera de pantalla completa, el gesto vertical es de la página (antes el gráfico se lo quedaba y
  // no se podía bajar); el horizontal desplaza el gráfico y pellizcar amplía. A pantalla completa, todo es del gráfico.
  const scrollOpts = { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: !touch || full };
  const scrollRef = useRef(scrollOpts);
  scrollRef.current = scrollOpts;
  /** El encuadre lo ha movido la persona (arrastrar, rueda, pellizcar, acercar): el periodo deja de valer. */
  const [custom, setCustom] = useState(false);
  const userMoveRef = useRef(0);
  const customRef = useRef(custom);
  customRef.current = custom;
  /** No hay velas de tan atrás como pide el periodo: se ve todo lo que hay. */
  const [short, setShort] = useState(false);
  /** Primera vela del periodo encuadrado y si faltaba historia: al cambiar (otra sesión, llega lo antiguo) se encuadra otra vez. */
  const periodKeyRef = useRef('');
  const [rangeText, setRangeText] = useState<string[]>([]);
  /** Desplazamiento de la página al entrar en pantalla completa, para volver al mismo sitio al salir. */
  const enterTopRef = useRef<number | null>(null);
  /** La pantalla completa la abrió el giro del móvil (y el giro de vuelta la cierra). */
  const autoFullRef = useRef(false);
  /** Qué parte del gráfico se veía en vertical: solo se abre solo si se veía al menos la mitad. */
  const visibleRef = useRef(0);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const dividendsQ = useQuery({
    queryKey: ['dividends', symbol],
    queryFn: () => api.dividends(symbol),
    enabled: adjustDiv && !flat,
    staleTime: 6 * 3_600_000,
    retry: false,
  });
  const dividends = adjustDiv && !flat ? dividendsQ.data?.dividends ?? NO_DIVIDENDS : NO_DIVIDENDS;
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
  // Lo comparado, al mismo paso que el valor: si no, su última vela se quedaba en la de al abrir.
  const cmpKey = compares.map((c) => c.symbol).join();
  const refetchCompared = useCallback(
    () => cmpKey.split(',').map((s) => qc.refetchQueries({ queryKey: candlesQuery(s).queryKey, exact: true })),
    [qc, cmpKey],
  );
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
  const chosen = periods[stepText];
  const period = chosen && PERIODS.some(([id]) => id === chosen) && (flat || periodFits(chosen, shown, effMult)) ? chosen : defaultPeriod(shown, effMult);
  const unitBars = useMemo(() => (intraday ? intradayBars : aggregate(adjCandles, shown)), [adjCandles, intradayBars, intraday, shown]);
  const allBars = useMemo(() => groupBars(unitBars, effMult, intraday, sessionZone(symbol)), [unitBars, effMult, intraday, symbol]);
  /**
   * Repetición de barras de TradingView: se elige una vela y el gráfico vuelve a ella; luego las siguientes van
   * saliendo una a una (con el botón o solas, a la velocidad elegida). Se guarda la fecha de la última vela a la vista y no
   * su número, que cambia al llegar historia antigua. Los indicadores se calculan solo con lo visible.
   */
  const [replay, setReplay] = useState<{ at: string; playing: boolean; speed: number } | null>(null);
  const [replayPick, setReplayPick] = useState(false);
  const replayEnd = replay ? barsUntil(allBars, replay.at) : allBars.length;
  /** Primer día que la repetición aún no enseña: nada de ese día en adelante sale en el gráfico. */
  const hiddenFrom = replayEnd < allBars.length ? allBars[replayEnd]!.t.slice(0, 10) : undefined;
  // El coste medio, las órdenes y los avisos son de ahora: en la repetición no salen.
  const lines = replay ? NO_LINES : allLines;
  const linesKey = JSON.stringify(lines);
  const allBarsRef = useRef(allBars);
  allBarsRef.current = allBars;
  const bars = useMemo(() => {
    const shownBars = replayEnd < allBars.length ? allBars.slice(0, replayEnd) : allBars;
    // Ruptura de línea: solo las velas que rompen el máximo o el mínimo de las tres anteriores (y los indicadores, con ellas).
    return chartType === 'linebreak' && !flat ? lineBreak(shownBars, 3) : shownBars;
  }, [allBars, replayEnd, chartType, flat]);
  const barDates = useStableDates(bars);
  /** Las velas de cada sesión, para lo que cae fuera de las que hay (un dibujo hacia la derecha). */
  const grid = useMemo(
    () => chartGrid(symbol, isIntraday(shown) ? INTRADAY_MINUTES[shown]! * effMult : 1440, bars),
    // Con `barDates` y no con `bars`: el precio en directo no cambia las horas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [symbol, shown, effMult, barDates],
  );
  useEffect(() => {
    if (!replay?.playing) return;
    const t = setInterval(() => {
      setReplay((r) => {
        if (!r) return r;
        const next = allBarsRef.current[barsUntil(allBarsRef.current, r.at)];
        return next ? { ...r, at: next.t } : { ...r, playing: false };
      });
    }, 1000 / replay.speed);
    return () => clearInterval(t);
  }, [replay?.playing, replay?.speed]);
  // Cambiar de intervalo o de valor sale de la repetición.
  useEffect(() => { setReplay(null); setReplayPick(false); }, [shown, symbol]);
  /** La comparación va en diario, semanal y mensual (las fuentes no dan intradía de los índices con dividendos). */
  const comparing = compares.length > 0 && !intraday;
  useEveryMinute(refetchCompared, comparing && !replay);
  const cmpDataKey = cmpCandlesQs.map((q) => q.dataUpdatedAt).join() + '|' + cmpDivQs.map((q) => q.dataUpdatedAt).join();
  const cmpSeries = useMemo(() => compares.map((c, i) => {
    const raw = cmpCandlesQs[i]?.data?.candles;
    const bars = !comparing || !raw?.length ? NO_CANDLES : aggregate(adjustForDividends(raw, cmpDivQs[i]?.data?.dividends ?? NO_DIVIDENDS), shown);
    return { ...c, color: COMPARE_COLORS[i % COMPARE_COLORS.length]!, bars, error: !!cmpCandlesQs[i]?.isError };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [compares, comparing, cmpDataKey, shown]);
  /** Lo comparado, vela a vela con las propias (ver `alignCompare`). */
  const cmpAligned = useMemo(() => cmpSeries.map((c) => alignCompare(barDates, c.bars, shown, effMult, hiddenFrom)), [cmpSeries, barDates, shown, effMult, hiddenFrom]);
  /** Alguno en % pasa la escala del precio a porcentaje (los superpuestos llevan la suya). */
  const cmpPercent = comparing && cmpSeries.some((c) => !c.overlay);
  /** La escala con la que se pinta el precio, también para el aviso de una línea: comparar en % manda sobre la elegida. */
  const priceMode = scale === 'indexed' ? PriceScaleMode.IndexedTo100
    : cmpPercent || scale === 'percent' ? PriceScaleMode.Percentage : scale === 'log' ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal;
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
  const withHv = visibleInd.some((i) => i.kind === 'hv');
  const perYear = useMemo(
    () => (withHv ? barsPerYear(bars, shown, effMult, !!sessionOf(symbol)?.everyDay, sessionZone(symbol)) : undefined),
    [withHv, bars, shown, effMult, symbol],
  );
  /** Cifras de cada indicador visible, por línea y alineadas con las velas. */
  const indData = useMemo(
    () => computeAll(bars, withBases(visibleInd, indicators), sessionZone(symbol), perYear),
    [bars, visibleInd, indicators, symbol, perYear],
  );
  /** Barras que algún indicador visible pinta más allá de la última vela (la nube de Ichimoku, 25). */
  const ahead = useMemo(() => {
    let most = 0;
    for (const { id } of visibleInd) for (const line of Object.values(indData.get(id) ?? {})) most = Math.max(most, line.length - bars.length);
    return most;
  }, [indData, visibleInd, bars.length]);
  const aheadRef = useRef(ahead);
  aheadRef.current = ahead;
  // Las series y los paneles se rehacen solo si cambia qué se ve o su color; los parámetros solo cambian datos.
  const indKey = visibleInd.map((i) => `${i.id}:${i.kind}:${i.color}:${paneOf(i)}:${i.on ?? ''}:${JSON.stringify(i.style ?? {})}`).join('|');
  const returns = useMemo(() => new Map<PeriodId, number | null>(PERIODS.map(([id]) => [id, periodReturn(adjCandles, id)])), [adjCandles]);

  const rootRef = useRef<HTMLDivElement>(null);
  // Barras con una sola parada de Tab: dentro, las flechas.
  const topBarRef = useRef<HTMLDivElement>(null);
  const toolsBarRef = useRef<HTMLDivElement>(null);
  const favBarRef = useRef<HTMLDivElement>(null);
  useRovingToolbar(topBarRef);
  useRovingToolbar(toolsBarRef);
  useRovingToolbar(favBarRef);
  useFocusBack(rootRef);
  /** Si el dispositivo comparte archivos (móvil): el botón de la barra comparte en vez de descargar. */
  const [shareable] = useState(canShareFiles);
  const stageRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<SeriesType> | null>(null);
  const primRef = useRef(new DrawingsPrimitive());
  // Cuenta atrás hasta el cierre de la vela (con la sesión abierta), bajo la etiqueta del último precio.
  const cdLive = useRef<{ on: boolean; open: boolean; step: Step; symbol: string; mult: number; bars: readonly Candle[]; units: readonly Candle[] }>({ on: true, open: false, step: 'D', symbol: '', mult: 1, bars: NO_CANDLES, units: NO_CANDLES });
  cdLive.current = { on: countdown, open: liveQuote?.marketState === 'REGULAR' && !replay, step: shown, symbol, mult: effMult, bars, units: unitBars };
  const countdownRef = useRef<CountdownPrimitive | null>(null);
  const breaksRef = useRef(new SessionBreaksPrimitive());
  const extRef = useRef(new ExtendedHoursPrimitive());
  const profileRef = useRef(new VolumeProfilePrimitive());
  countdownRef.current ??= new CountdownPrimitive(() => {
    const { on, open, step: st, symbol: sym, mult: n, bars: all, units } = cdLive.current;
    if (!on || !open) return null;
    const now = new Date();
    const mins = INTRADAY_MINUTES[st];
    if (mins) return msToBarClose(now, all, mins, n, sym);
    return msToPeriodClose(now, sym, st as 'D' | 'W' | 'M', n, units);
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
  const [maxPane, setMaxPane] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const live2 = useRef({ maxPane, collapsed, paneHeights, indicators });
  live2.current = { maxPane, collapsed, paneHeights, indicators };
  // Se suelta cuando algo nuevo queda detrás (un indicador, una plantilla) o cuando el suyo ya no está.
  const shownPanesRef = useRef<ReadonlyMap<string, string>>(new Map());
  useLayoutEffect(() => {
    const before = shownPanesRef.current;
    // Los encendidos, no los pintados: mientras carga otro intervalo el volumen no se pinta, y al llegar no es nuevo.
    const now = new Map(indicators.filter((i) => !i.hidden).map((i) => [i.id, paneOf(i)]));
    shownPanesRef.current = now;
    setMaxPane((max) => (max && staysMaximized(max, before, now) ? max : null));
  }, [indicators]);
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
  /** Vela de lo encuadrado: el intervalo con su multiplicador (1h y 2h salen de las mismas velas). */
  const viewRef = useRef('');
  const savedRangeRef = useRef<LogicalRange | null>(null);
  const legendRef = useRef<((i: number | null) => void) | null>(null);
  /** Ventana de datos: la vela bajo el cursor, como la leyenda. */
  const dataRef = useRef<((i: number | null) => void) | null>(null);
  const [sideOpen, setSideOpen] = useState<'objects' | 'data' | null>(null);
  // Lo hecho aquí, cambio a cambio (no listas enteras): deshacer no se lleva lo que haya dibujado otro dispositivo.
  const undoRef = useRef<DrawingsChange[]>([]);
  const redoRef = useRef<DrawingsChange[]>([]);
  /** Los avisos que se movieron con cada cambio, para que deshacer mueva los mismos. */
  const movedAlertsRef = useRef(new WeakMap<DrawingsChange, string[]>());
  const saveChange = (change: DrawingsChange) => void queue.change(change).catch(() => {});

  /** Guarda los dibujos y apunta el cambio para deshacerlo. */
  const commit = (next: ChartDrawing[]) => {
    if (!drawingsReady) return;
    const change = { before: drawings, after: next };
    undoRef.current = [...undoRef.current.slice(-99), change];
    redoRef.current = [];
    saveChange(change);
    movedAlertsRef.current.set(change, moveAlerts(followLines(change, myAlerts)));
    rerender();
  };
  /** Aplica al revés el último cambio de `from` y lo pasa a `to`; los de dibujos que ha quitado otro dispositivo se saltan. */
  const stepBack = (from: typeof undoRef, to: typeof undoRef) => {
    if (!drawingsReady) return;
    for (let last = from.current.at(-1); last; last = from.current.at(-1)) {
      from.current = from.current.slice(0, -1);
      const back = undoOn(drawings, inverse(last));
      if (isNoop(back)) continue;
      const moved = movedAlertsRef.current.get(last);
      if (moved) movedAlertsRef.current.set(back, moved);
      to.current = [...to.current, back];
      saveChange(back);
      moveAlerts(followLines(back, myAlerts, moved));
      break;
    }
    setSelected(null);
    rerender();
  };
  const undo = () => stepBack(undoRef, redoRef);
  const redo = () => stepBack(redoRef, undoRef);

  const create = (type: ChartDrawingType, pts: ChartPoint[]) => {
    let points = pts;
    if (type === 'long' || type === 'short') {
      // Objetivo a un 5 % y stop a un 2,5 % de la entrada; se ajustan arrastrando sus puntos.
      const e = pts[0]!;
      const s = type === 'long' ? 1 : -1;
      const ahead = shown === 'W' ? 8 : shown === 'M' ? 4 : 20;
      const end = fromLogical(datesRef.current, toLogical(datesRef.current, e.t, shown, effMult, grid) + ahead, shown, effMult, grid);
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
    if (!stay || tool === 'cursor' || TEXT_TYPES.has(type)) {
      setTool('cursor');
      setSelected(d.id);
    }
  };

  // Lo último de cada estado para los manejadores del gráfico, que se suscriben una sola vez.
  /** Avisos de precio de este valor: líneas en el gráfico que se arrastran para cambiar el precio. */
  const priceAlerts = usePriceAlerts();
  // Solo los de precio fijo van como línea en el gráfico (los de línea de tendencia o indicador no tienen precio fijo).
  const myAlerts = useMemo(() => priceAlerts.alerts.filter((a) => a.symbol === symbol && (a.kind ?? 'price') === 'price'), [priceAlerts.alerts, symbol]);
  const chartAlerts = replay ? NO_ALERTS : myAlerts;
  /** Precio con el que abrir el diálogo de aviso (undefined: cerrado). */
  const [alertAt, setAlertAt] = useState<number | null | undefined>(undefined);
  /** Línea de tendencia con el diálogo de aviso abierto. */
  const [lineAlert, setLineAlert] = useState<ChartDrawing | null>(null);
  const alertLinesRef = useRef(new Map<string, IPriceLine>());
  /** Aviso elegido con el dedo: el primer toque lo elige y luego se arrastra. */
  const [alertSel, setAlertSel] = useState<string | null>(null);
  /** Abre el menú del gráfico en un punto (lo usa la pulsación larga, que en el iPhone no da «contextmenu»). */
  const menuAtRef = useRef<(x: number, y: number) => void>(() => {});
  /** Pasa avisos a otro precio y devuelve cuáles. */
  const moveAlerts = (to: Map<string, number>): string[] => {
    if (!to.size) return [];
    const cur = liveQuote?.price ?? quoted ?? allBars.at(-1)?.c ?? null;
    const prices = [...to.values()];
    // Desde la lista de la caché en ese momento, no desde la de este pintado: al arrastrar dos avisos seguidos, el
    // segundo guardado salía de la lista vieja y deshacía el primero.
    priceAlerts.save((list) => list.map((a): PriceAlert => {
      const price = to.get(a.id);
      return price == null ? a : { ...a, price, op: cur != null && price > cur ? 'above' : 'below' };
    })).then(
      () => toast(`${to.size === 1 ? 'Aviso movido' : `${to.size} avisos movidos`}${prices.every((p) => p === prices[0]) ? ` a ${esFixed(prices[0]!, precision)}` : ''}`),
      () => toast(to.size === 1 ? 'No se ha podido mover el aviso' : 'No se han podido mover los avisos', { kind: 'error' }),
    );
    return [...to.keys()];
  };
  const moveAlert = (id: string, to: number) => { moveAlerts(new Map([[id, Math.round(to * 10 ** precision) / 10 ** precision]])); };
  const live = useRef({ tool, pending, drawings, selected, multi, magnet, magnetMode, lockAll, hidden, step: shown, mult: effMult, grid, alerts: chartAlerts, alertSel });
  live.current = { tool, pending, drawings, selected, multi, magnet, magnetMode, lockAll, hidden, step: shown, mult: effMult, grid, alerts: chartAlerts, alertSel };
  const replayPickRef = useRef(false);
  replayPickRef.current = replayPick;
  const startReplay = (at: string | undefined) => {
    setReplayPick(false);
    if (at && at > allBars[0]!.t && barsUntil(allBars, at) < allBars.length) setReplay({ at, playing: false, speed: 1 });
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
      timeScale: { borderColor: colors.scaleBorder, rightOffset: RIGHT_OFFSET, minBarSpacing: 0.05, lockVisibleTimeRangeOnResize: true, tickMarkFormatter: repeatedHour },
      handleScroll: scrollRef.current,
      crosshair: { mode: CrosshairMode.Normal, ...crosshairOptions(colors) },
      localization: { locale: 'es-ES', timeFormatter: crosshairTime, percentageFormatter: (p: number) => `${esFixed(p, 2)} %` },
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
      return { t: fromLogical(datesRef.current, l, live.current.step, live.current.mult, live.current.grid), p: round7(price) };
    };
    /** Dibujo bajo el puntero: primero las asas del seleccionado y luego los dibujos, del de encima al de abajo. */
    let slop = 0; // TOUCH_SLOP mientras se usa el dedo
    const hitTest = (x: number, y: number): { id: string; handle: number | null; px: number } | null => {
      const L = live.current;
      if (L.hidden) return null;
      const all = prim.drawings;
      const sel = all.find((d) => d.id === L.selected);
      if (sel && sel.type !== 'text' && sel.type !== 'anchoredtext' && prim.visible(sel)) {
        const i = prim.geo(sel).handles.findIndex((h) => !!h && Math.hypot(h[0] - x, h[1] - y) <= HANDLE_PX + slop);
        if (i >= 0) return { id: sel.id, handle: i, px: 0 };
      }
      for (let k = all.length - 1; k >= 0; k--) {
        const d = all[k]!;
        if (!prim.visible(d)) continue;
        const g = prim.geo(d);
        const near = HIT_PX + slop + (d.width ?? 2) / 2;
        const px = Math.min(...g.lines.map((s) => distToSegment(x, y, ...s)));
        if (px <= near) return { id: d.id, handle: null, px };
        if (g.areas.some((a) => insidePolygon(x, y, a))) return { id: d.id, handle: null, px: Infinity };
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
        if (l != null) act.current.startReplay(barsRef.current[Math.round(l)]?.t);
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
          const l1 = toLogical(datesRef.current, m.a.t, live.current.step, live.current.mult, live.current.grid);
          const l2 = toLogical(datesRef.current, point.t, live.current.step, live.current.mult, live.current.grid);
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
      if (L.tool === 'path' && L.pending.length >= 2 && lastXY && Math.hypot(lastXY[0] - x, lastXY[1] - y) < HANDLE_PX + slop) {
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
    heldRef.current = () => !!(drag || alertDrag || sketch || brush);
    /**
     * Suelta el gesto a medias sin guardar nada: el navegador se lo ha quedado para desplazar la página
     * (`pointercancel`) o ha entrado un segundo dedo (pellizcar). El dibujo o el aviso vuelven a su sitio.
     */
    const discard = () => {
      cancelPress();
      down = null;
      // Un aviso elegido al empezar a bajar la página no se queda elegido: el siguiente deslizamiento lo movería.
      if (live.current.alertSel) act.current.setAlertSel(null);
      if (!drag && !brush && !sketch && !alertDrag) return;
      if (drag) prim.drawings = live.current.drawings;
      for (const a of live.current.alerts) alertLinesRef.current.get(a.id)?.applyOptions({ price: a.price });
      drag = brush = sketch = alertDrag = null;
      prim.preview = null;
      prim.update();
      chart.applyOptions({ handleScroll: scrollRef.current, handleScale: true });
    };
    const onDown = (e: PointerEvent) => {
      if (!e.isPrimary) return discard();
      rootRef.current?.focus({ preventScroll: true });
      down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
      slop = e.pointerType === 'touch' ? TOUCH_SLOP : 0;
      const L = live.current;
      // Eligiendo la vela de la repetición, lo que haya encima (un dibujo, un aviso) ni se toca ni se borra.
      if (!down || replayPickRef.current) return;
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
      const hit = hitTest(x, y);
      // Una línea de aviso de precio se coge y se arrastra a otro precio, salvo que haya un dibujo en ese sitio.
      let grab: PriceAlert | undefined;
      let grabPx = Math.max(6, slop);
      for (const a of L.alerts) {
        const ay = series.priceToCoordinate(a.price);
        if (ay != null && Math.abs(ay - y) <= grabPx && (!grab || Math.abs(ay - y) < grabPx)) { grab = a; grabPx = Math.abs(ay - y); }
      }
      const under = hit ? L.drawings.find((dd) => dd.id === hit.id) : undefined;
      if (grab && L.alertSel !== grab.id && ((under && onLine(under, grab)) || !alertWins(grabPx, hit?.px ?? null))) grab = undefined;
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
      // Con el dedo, el primer toque lo selecciona (al soltar, en onClick) y ya seleccionado se arrastra: deslizar la
      // página o el gráfico empezando sobre una línea la movía y guardaba el precio nuevo.
      if (e.pointerType === 'touch' && hit.id !== L.selected && !L.multi.includes(hit.id)) return;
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
    /** Mientras se arrastra una horizontal, la línea de sus avisos va con ella. */
    const showMoved = (after: ChartDrawing[]) => {
      const L = live.current;
      for (const [id, price] of followLines({ before: L.drawings, after }, L.alerts)) alertLinesRef.current.get(id)?.applyOptions({ price });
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
        const from = drag;
        const l = chart.timeScale().coordinateToLogical(x);
        const p = series.coordinateToPrice(y);
        if (l == null || p == null) return;
        let next: ChartDrawing;
        const move = (d: ChartDrawing) => (d.type === 'anchoredtext'
          ? prim.moveAnchored(d, x - from.x0, y - from.y0)
          : moveDrawing(d, Math.round(l - from.l0), p - from.p0, datesRef.current, L.step, L.mult, L.grid));
        if (drag.group) {
          const moved = drag.group.map(move);
          drag.moved = moved;
          drag.next = moved.find((m) => m.id === drag!.d.id) ?? null;
          prim.drawings = L.drawings.map((dd) => {
            const m = moved.find((x) => x.id === dd.id);
            return m ? placeDrawing(dd, m) : dd;
          });
          prim.update();
          showMoved(prim.drawings);
          return;
        } else if (drag.handle == null) next = move(drag.d);
        else {
          const pt = pointAt(x, y, true);
          if (!pt) return;
          next = dragHandle(drag.d, drag.handle, pt);
        }
        // El original de ahora, no el de cuando se pulsó: el texto que se estaba escribiendo se guarda al pulsar.
        const now = L.drawings.find((dd) => dd.id === (from.src ?? from.d.id));
        if (now) next = placeDrawing(from.clone ? { ...now, id: from.d.id, locked: undefined } : now, next);
        drag.next = next;
        prim.drawings = drag.clone ? [...L.drawings, next] : L.drawings.map((d) => (d.id === next.id ? next : d));
        prim.update();
        showMoved(prim.drawings);
        return;
      }
      if (e.target instanceof Node && box.contains(e.target)) {
        const hit = L.tool === 'cursor' && inPane(x, y) ? hitTest(x, y) : null;
        box.dataset.hover = hit ? (hit.handle != null ? 'handle' : 'drawing') : '';
      }
    };
    const onUp = (e: PointerEvent) => {
      if (e.type === 'pointercancel') return discard();
      cancelPress();
      if (brush) {
        const pts = brush.pts;
        brush = null;
        down = null;
        prim.preview = null;
        prim.update();
        chart.applyOptions({ handleScroll: scrollRef.current, handleScale: true });
        if (pts.length >= 2) act.current.create('brush', pts);
        return;
      }
      if (sketch) {
        const start = sketch;
        sketch = null;
        chart.applyOptions({ handleScroll: scrollRef.current, handleScale: true });
        const L = live.current;
        const moved = !!down && Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y) > TOUCH_SLOP;
        down = null;
        prim.preview = null;
        prim.update();
        if (L.tool === 'cursor' || L.tool === 'measure' || L.tool === 'zoom') return;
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
        if (to != null) act.current.moveAlert(id, to);
        act.current.setAlertSel(null);
        return;
      }
      if (drag) {
        const { next, clone, src, moved } = drag;
        drag = null;
        down = null;
        chart.applyOptions({ handleScroll: scrollRef.current, handleScale: true });
        if (moved) {
          const at = new Map(moved.map((m) => [m.id, m]));
          act.current.commit(live.current.drawings.map((dd) => (at.has(dd.id) ? placeDrawing(dd, at.get(dd.id)!) : dd)));
          return;
        }
        if (!next && clone && src) {
          act.current.toggleInSelection(src);
          return;
        }
        if (next && clone) {
          act.current.commit([...live.current.drawings, next]);
          setSelected(next.id);
        } else if (next) act.current.commit(live.current.drawings.map((d) => (d.id === next.id ? placeDrawing(d, next) : d)));
        return;
      }
      if (!down || Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y) > (slop || 4)) {
        down = null;
        return;
      }
      down = null;
      const [x, y] = local(e);
      // La vela de la repetición se elige en cualquier panel: solo cuenta la fecha.
      if (inPane(x, replayPickRef.current && y < box.clientHeight - chart.timeScale().height() ? 0 : y)) onClick(x, y);
    };
    // Mientras se arrastra un dibujo o un aviso, la página no se queda el gesto. Aquí y no con `touch-action: none` en
    // todo el gráfico: con algo seleccionado, deslizar por cualquier otro punto tiene que seguir bajando la página.
    const onTouchStart = (e: TouchEvent) => { if ((drag || alertDrag) && e.cancelable) e.preventDefault(); };
    box.addEventListener('touchstart', onTouchStart, { passive: false, capture: true });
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
      box.removeEventListener('touchstart', onTouchStart, true);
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

  /** Primera vela de un periodo en lo que se pinta. Los días y meses de las velas intradía se cuentan en ellas mismas. */
  const periodStart = (id: PeriodId): { from: number; short: boolean } => {
    if (intraday) return intradayStart(barsRef.current, id);
    const base = periodBase(candles, id);
    if (base == null || id === 'max') return { from: 0, short: true };
    return { from: Math.max(0, toLogical(datesRef.current, candles[base]!.t, shown)), short: false };
  };
  const startKey = ({ from, short: s }: { from: number; short: boolean }) => `${datesRef.current[Math.round(from)] ?? ''}${s}`;
  const showPeriod = (id: PeriodId) => {
    setCustom(false);
    userMoveRef.current = 0;
    const chart = chartRef.current;
    const n = datesRef.current.length;
    if (!chart || !n) return;
    const start = periodStart(id);
    periodKeyRef.current = startKey(start);
    setShort(start.short);
    // Con pocas barras (un día en velas de 4 h) queda sitio a la derecha: ni barras gigantes ni días de más. Ahí cabe
    // además lo que algún indicador proyecta al futuro (la nube de Ichimoku), como en TradingView.
    const right = Math.max(RIGHT_OFFSET, aheadRef.current + 3, 15 - (n - start.from));
    chart.timeScale().setVisibleLogicalRange({ from: start.from, to: n - 1 + right });
  };
  fitRef.current = () => showPeriod(period);
  /** Los periodos son siempre los mismos: si con la vela de ahora no se lee el elegido, la vela cambia sola. */
  const pickPeriod = (id: PeriodId) => {
    const best = stepFor(id);
    const target = flat && isIntraday(best.step) ? { step: 'D' as const, n: 1 } : best;
    const keep = flat && shown === 'D' ? true : periodFits(id, shown, effMult);
    const next = keep ? { step: shown, n: effMult } : target;
    setPeriods((all) => ({ ...all, [intervalLabel(next.step, next.n)]: id }));
    if (keep) return showPeriod(id);
    setCustom(false);
    userMoveRef.current = 0;
    pickInterval(next.step, next.n);
  };

  /** Las fechas a la vista, en vez del periodo: al mover la vista y cuando entran o salen velas (la repetición). */
  const readRange = () => {
    const r = chartRef.current?.timeScale().getVisibleLogicalRange();
    const d = datesRef.current;
    const a = r && d[Math.max(0, Math.ceil(r.from))];
    const b = r && d[Math.min(d.length - 1, Math.floor(r.to))];
    const next = a && b ? rangeTexts(a, b) : [];
    setRangeText((prev) => (prev[0] === next[0] ? prev : next));
  };
  // Al acercarse al principio de lo cargado (o pedir «Máx»), se trae toda la historia del valor.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const ts = chart.timeScale();
    let frame = 0;
    const onRange = (r: LogicalRange | null) => {
      const moved = !!r && performance.now() < userMoveRef.current;
      if (moved) setCustom(true);
      if (moved || customRef.current) {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(readRange);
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
    prim.mult = effMult;
    prim.grid = grid;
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
    const tick = dataSeriesRef.current === series && viewRef.current === stepText && prev.length > 1 && (grown === 0 || grown === 1)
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
    const sameView = viewRef.current === stepText;
    const added = prevFirst && sameView && bars[0]!.t < prevFirst ? bars.findIndex((b) => b.t >= prevFirst) : 0;
    if (fittedRef.current && added > 0) {
      if (before) chart.timeScale().setVisibleLogicalRange({ from: before.from + added, to: before.to + added });
    }
    // Mientras se ve el periodo, sigue viéndose ese: llega historia que faltaba o se abre otra sesión. Lo movido a mano se queda.
    if (fittedRef.current && sameView && (!tick || grown > 0) && !customRef.current && !replay && chart.timeScale().width() > 0
      && periodKeyRef.current !== startKey(periodStart(period))) showPeriod(period);
    if (!fittedRef.current || !sameView) {
      const saved = savedRangeRef.current;
      if (!fittedRef.current && saved && sameView && customRef.current) chart.timeScale().setVisibleLogicalRange(saved);
      // Sin ancho todavía (el detalle se está colocando), el encuadre espera a que lo tenga: si no, las velas
      // quedarían apretadas en una franja de unos píxeles.
      else if (chart.timeScale().width() === 0) needFitRef.current = true;
      else showPeriod(period);
      fittedRef.current = true;
      stepRef.current = shown;
      viewRef.current = stepText;
      savedRangeRef.current = null;
    }
    if (customRef.current) requestAnimationFrame(readRange);
    prim.update();
    breaksRef.current.set(datesRef.current, sessionBreaksRef.current && isIntraday(shown));
    extRef.current.set(bars.map((b) => b.s), isIntraday(shown));
    const lastBar = bars.at(-1);
    countdownRef.current?.setLast(lastBar ? lastBar.c : null, lastBar && lastBar.c < lastBar.o ? TV.down : TV.up);
    // El gráfico puede nacer después que los datos (p. ej. velas de 5m ya guardadas y las diarias aún de camino):
    // por eso también corre al crearse, y no solo al cambiar las velas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars, kind, hasData, symbol, precision]);

  // Máximo y mínimo de lo que se ve y cierre anterior, en la escala (opciones de la escala de TradingView).
  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series || (!cfg.highLow && !cfg.prevClose)) return;
    const c = themeColors();
    const made: IPriceLine[] = [];
    if (cfg.prevClose && bars.length > 1) {
      // En intradía, el cierre de la sesión anterior; en diario o más, el de la vela anterior.
      const prev = prevCloseBar(bars, intraday);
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
    // La librería no quita el último panel a la vista: con uno maximizado, antes se enseña el del precio.
    chart.panes()[0]?.setVisible(true);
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
      const base = ind.on ? indicators.find((o) => o.id === ind.on) : undefined;
      const baseDef = base ? INDICATOR_DEFS[base.kind] : def;
      // Con la base oculta en su mismo panel, se queda con la escala que ella dejaría.
      const alone = !!base && !scaleOf.has(base.id) && paneOf(base) === key;
      const fam = family(baseDef);
      if (!owner.has(key)) owner.set(key, fam);
      const overlay = key === MAIN_PANE && !!def.overlay;
      const low = overlay || (key === MAIN_PANE && !!baseDef.overlay);
      const own = low || owner.get(key) !== fam ? `ov-${ind.id}` : undefined;
      // Encima de su indicador de base, en su misma escala (si este la tiene propia).
      const scaleId = base && scaleOf.has(base.id) && paneOf(base) === key ? scaleOf.get(base.id) : own;
      scaleOf.set(ind.id, scaleId);
      const digits = def.precision ?? precision;
      const common = {
        // Como en TradingView, cada indicador marca su último valor en la escala (menos el volumen superpuesto).
        priceLineVisible: false, lastValueVisible: !overlay, crosshairMarkerVisible: false,
        ...(scaleId ? { priceScaleId: scaleId } : {}),
        priceFormat: def.format === 'volume'
          ? esVolume
          : esPrice(digits),
      };
      const lines = new Map<string, ISeriesApi<'Line' | 'Histogram'>>();
      for (const l of def.lines) {
        const color = indLineColor(ind, l);
        const own = ind.style?.[l.key];
        const visible = !lineOff(ind, l);
        lines.set(
          l.key,
          l.style === 'histogram'
            ? chart.addSeries(HistogramSeries, { ...common, color, visible }, pane)
            : chart.addSeries(LineSeries, {
                ...common, color, visible, lineWidth: (own?.width ?? l.width ?? 1) as 1 | 2 | 3 | 4,
                lineStyle: l.style === 'dashed' ? LineStyle.Dashed : LineStyle.Solid,
                lineVisible: l.style !== 'dots', pointMarkersVisible: l.style === 'dots', pointMarkersRadius: 1.6,
              }, pane),
        );
      }
      if (low) lines.values().next().value?.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
      else if (scaleId) lines.values().next().value?.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.1 } });
      // Los niveles y la escala van en la primera línea; si solo hay histograma (AO), en el histograma.
      const first = lines.get((def.lines.find((l) => l.style !== 'histogram') ?? def.lines[0]!).key)!;
      for (const v of def.levels ?? []) first.createPriceLine({ price: v, color: LEVEL_COLOR, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: '' });
      const range = def.range ?? (alone ? baseDef.range : undefined);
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
      applyStretchRef.current();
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
      while (future.length <= k) future.push(fromLogical(barDates, barDates.length + future.length, shown, effMult, grid));
      return timeOf(future[k]!, tzRef.current);
    };
    for (const { ind, def, lines, fill, band, points } of indSeriesRef.current) {
      const values = indData.get(ind.id);
      if (!values) continue;
      for (const [key, se] of lines) {
        const next = linePoints(values[key] ?? [], bars, def.lines.find((l) => l.key === key), timeAt);
        loadPoints(se, points.get(key), next);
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

  // Las marcas van después de los indicadores: su sitio se calcula una vez, con las fechas de todas las series. Puestas
  // antes, al pasar de diario a semanal los indicadores seguían en diario y las marcas quedaban fuera de las velas.
  // Compras y ventas: una flecha en la vela que contiene su fecha (con velas semanales o mensuales, varias se juntan).
  const marksKey = JSON.stringify(marks ?? []);
  useEffect(() => {
    const series = seriesRef.current;
    if (!series || !marks?.length || !barDates.length) return;
    const c = themeColors();
    const out: SeriesMarker<Time>[] = markBars(barDates, marks, hiddenFrom)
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
  }, [barDates, seriesGen, marksKey, hiddenFrom]);

  // Dividendos como eventos de TradingView: una «D» en la base de la vela que contiene la fecha ex.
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
    const out: SeriesMarker<Time>[] = [];
    for (const d of list) {
      const i = eventBar(barDates, d.date, shown, effMult);
      if (i == null) continue;
      out.push({ time: timeOf(barDates[i]!, tzRef.current), position: 'belowBar', shape: 'circle', color: '#2962FF', text: `D ${esFixed(d.amount, 3)}`, size: 1 });
    }
    out.sort((a, b) => Number(a.time) - Number(b.time) || String(a.time).localeCompare(String(b.time)));
    const plugin = createSeriesMarkers(series, out);
    return () => { if (seriesRef.current === series) plugin.detach(); };
  }, [eventsQ.data, cfg.dividends, barDates, seriesGen, shown, effMult]);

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
    chart.panes().forEach((p, i) => p.priceScale(side).applyOptions({ mode: i === 0 ? priceMode : PriceScaleMode.Normal, invertScale: i === 0 && inverted }));
  }, [priceMode, hasData, kind, indKey, symbol, inverted, side]);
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
    if (!chart || !comparing || !barDates.length) return;
    const lines = cmpSeries.flatMap((c, k) => (c.bars.length ? [{ ...c, aligned: cmpAligned[k]! }] : [])).map((c) => {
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
      line.setData(c.aligned.flatMap((b, i) => (b ? [{ time: timeOf(barDates[i]!, tzRef.current), value: b.c }] : [])));
      return line;
    });
    return () => { if (chartRef.current === chart) for (const l of lines) chart.removeSeries(l); };
  }, [comparing, cmpSeries, cmpAligned, barDates, seriesGen, hasData, kind, symbol]);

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
    // La leyenda se aparta del ancho de la escala (se mide ya pintada): con precios largos ocupa más.
    const raf = requestAnimationFrame(() => setScaleW(chart.priceScale(side).width() || 56));
    return () => cancelAnimationFrame(raf);
  }, [side, seriesGen, hasData, kind, symbol, indKey, cmpSeries, comparing, barDates]);

  // Avisos de precio: línea de puntos con «Aviso ▲/▼»; se arrastra para cambiar el precio.
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    const color = resolveColor('var(--chart-3)');
    const lines = new Map<string, IPriceLine>();
    for (const a of chartAlerts) {
      lines.set(a.id, series.createPriceLine({
        price: a.price, color, lineWidth: a.id === alertSel ? 3 : 1, lineStyle: a.id === alertSel ? LineStyle.Solid : LineStyle.Dotted, axisLabelVisible: true,
        title: phone ? 'Aviso' : `Aviso ${a.op === 'above' ? '▲' : '▼'}`,
      }));
    }
    alertLinesRef.current = lines;
    return () => {
      if (seriesRef.current !== series) return;
      for (const l of lines.values()) series.removePriceLine(l);
    };
  }, [chartAlerts, alertSel, seriesGen, hasData, kind, symbol, phone]);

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
      lineStyle: l.style === 'dotted' ? LineStyle.Dotted : LineStyle.Dashed, axisLabelVisible: true, title: tightChart ? shortTitle(l.title) : l.title,
    }));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- las líneas cambian cuando cambia su contenido
  }, [linesKey, hasData, kind, tightChart]);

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
    // Con el dedo no hay cursor que enseñe la línea: el primer punto se marca en cuanto se toca.
    else if (tool !== 'measure' && tool !== 'zoom' && matchMedia('(pointer: coarse)').matches) prim.preview = { type: tool, points: [...pending, pending.at(-1)!] };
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
    const max = maxPane && order.includes(maxPane) ? maxPane : null;
    const panes = chart.panes();
    const isFold = (i: number) => !max && i > 0 && collapsed.includes(order[i] ?? '');
    const share = (i: number) => (i === 0 ? 1 : (paneHeights[order[i] ?? ''] ?? subStretch(h)));
    // La franja de un plegado mide lo que su nombre y sus botones: con menos, los tapaban los del panel siguiente.
    const folds = panes.filter((_, i) => isFold(i)).length;
    const room = h - chart.timeScale().height() - panes.length + 1;
    const strip = Math.min(touch ? FOLD_TOUCH_PX : FOLD_PX, room / 2 / (folds || 1));
    const open = panes.reduce((sum, _, i) => sum + (isFold(i) ? 0 : share(i)), 0);
    const fold = room > 0 ? (open * strip) / (room - folds * strip) : 0.0001;
    panes.forEach((p, i) => p.setStretchFactor(isFold(i) ? fold : share(i)));
    // Primero el que se queda: la librería no deja esconder el último a la vista.
    panes[max ? order.indexOf(max) : 0]?.setVisible(true);
    panes.forEach((p, i) => p.setVisible(!max || order[i] === max));
    // El logo va en el último panel: si está plegado, por encima de las franjas y no sobre su leyenda.
    let last = 0;
    while (isFold(panes.length - 1 - last)) last++;
    boxRef.current?.style.setProperty('--folds', `${Math.round(last * (strip + 1))}px`);
  };
  useEffect(() => applyStretchRef.current(), [full, landscapePhone, paneHeights, maxPane, collapsed, touch]);
  // La franja va en píxeles: con otro alto de ventana se vuelve a calcular.
  useEffect(() => {
    if (!boxRef.current || !collapsed.length) return;
    const ro = new ResizeObserver(() => applyStretchRef.current());
    ro.observe(boxRef.current);
    return () => ro.disconnect();
  }, [collapsed.length, hasData]);
  // Tras arrastrar un separador se guardan los altos (relativos al del precio), como TradingView.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const save = () => requestAnimationFrame(() => {
      const chart = chartRef.current;
      if (!chart) return;
      const { paneHeights: saved, indicators: all, ...state } = live2.current;
      const next = heightsAfterDrag(saved, paneKeysRef.current, chart.panes().map((p) => p.getStretchFactor()), { ...state, known: new Set(all.map(paneOf)), usual: subStretch(box.clientHeight) });
      if (next) setPaneHeights(next);
      // Tirar del borde de un plegado no lo abre: vuelve a su franja.
      if (state.collapsed.length) applyStretchRef.current();
    });
    // El borde de un plegado reparte entre los abiertos de cada lado; la librería solo mueve los dos que lo tocan.
    let border: { y: number; pair: [number, number]; panes: IPaneApi<Time>[]; factors: number[]; heights: number[] } | null = null;
    let mine = false;
    const onDown = (e: PointerEvent) => {
      const row = e.target instanceof Element && e.isPrimary && e.button === 0 ? e.target.closest('tr') : null;
      const panes = chartRef.current?.panes() ?? [];
      const at = row ? panes.findIndex((p, i) => i > 0 && p.getHTMLElement()?.previousElementSibling === row) : -1;
      const folded = panes.map((_, i) => i > 0 && live2.current.collapsed.includes(paneKeysRef.current[i] ?? ''));
      mine = at > 0 && (!!folded[at] || !!folded[at - 1]);
      const pair = mine ? dragPair(folded, at) : null;
      if (!pair) return;
      border = { y: e.clientY, pair, panes, factors: panes.map((p) => p.getStretchFactor()), heights: panes.map((p) => p.getHeight()) };
      (e.target as Element).setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (!border) return;
      const { y, pair, panes, factors, heights } = border;
      moveBorder(pair, factors, heights, e.clientY - y).forEach((f, k) => panes[pair[k]!]!.setStretchFactor(f));
    };
    const onEnd = () => { border = null; };
    const onCancel = () => { if (border) { border = null; applyStretchRef.current(); } };
    const block = (e: Event) => {
      if (!mine) return;
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
    };
    const off = new AbortController();
    const capture = { capture: true, passive: false, signal: off.signal };
    box.addEventListener('pointerdown', onDown, capture);
    box.addEventListener('mousedown', block, capture);
    box.addEventListener('touchstart', block, capture);
    box.addEventListener('pointermove', onMove, { signal: off.signal });
    box.addEventListener('pointerup', onEnd, { signal: off.signal });
    box.addEventListener('pointerup', save, { signal: off.signal });
    box.addEventListener('pointercancel', onCancel, { signal: off.signal });
    return () => off.abort();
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
      if (!(e.target as Element).closest?.('.xp-candles__flyout, .xp-candles__panel, .xp-indmodal__backdrop, .xp-inddlg__backdrop, .dialog:not(.dialog--preview), [data-popover]')) {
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
    commit(patchDrawings(drawings, ids, patch));
  };
  // Clonar, copiar y pegar, y el orden de pintado (traer al frente, enviar al fondo), como en TradingView.
  const clipboardRef = useRef<ChartDrawing | null>(null);
  /** Copia seleccionada, un poco a la derecha y abajo (arriba, si abajo no cabe) para que no tape a la otra. */
  const addCopy = (d: ChartDrawing) => {
    const prim = primRef.current;
    const ts = chartRef.current?.timeScale();
    const free: ChartDrawing = { ...d, id: newDrawingId(), locked: undefined };
    let copy: ChartDrawing;
    if (d.type === 'anchoredtext') {
      copy = prim.moveAnchored(free, COPY_SHIFT, COPY_SHIFT);
      const edge = prim.moveAnchored(free, 0, 0).levels;
      if (copy.levels?.[1] === edge?.[1]) copy = prim.moveAnchored(free, COPY_SHIFT, -COPY_SHIFT);
    } else {
      const p = d.points[0]!.p;
      const y = prim.y(p);
      const to = y == null ? null : seriesRef.current?.coordinateToPrice(y + (y > prim.height - 2 * COPY_SHIFT ? -COPY_SHIFT : COPY_SHIFT));
      const bar = (ts?.logicalToCoordinate(1 as Logical) ?? 0) - (ts?.logicalToCoordinate(0 as Logical) ?? 0);
      const dl = Math.max(1, Math.round(COPY_SHIFT / (bar || COPY_SHIFT)));
      copy = moveDrawing(free, dl, to == null ? 0 : to - p, datesRef.current, shown, effMult, grid);
    }
    commit([...drawings, copy]);
    setSelected(copy.id);
    return copy;
  };
  const cloneSelected = () => { if (selectedDrawing) addCopy(selectedDrawing); };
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
    const inPane = (key: string) => !onlyPane || onlyPane === key;
    // En la repetición, el día de la última vela a la vista: sus cifras son las que lleva.
    const at = replay && bars.length ? new Date(bars.at(-1)!.t.length > 10 ? bars.at(-1)!.t : `${bars.at(-1)!.t}T12:00:00Z`) : new Date();
    const date = at.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
    const i = bars.length - 1;
    const bar = bars[i];
    const prev = bars[i - 1];
    const rows: { text: string; color: string }[][] = [];
    if (bar && inPane(MAIN_PANE)) {
      const up = !prev || bar.c >= prev.c;
      const tone = up ? color('--up', '#089981') : color('--down', '#f23645');
      const row = [{ text: `C ${priceText(bar.c)}`, color: tone }];
      if (prev) row.push({ text: `${bar.c >= prev.c ? '+' : ''}${priceText(bar.c - prev.c)} (${fmtPct((bar.c - prev.c) / prev.c)})`, color: tone });
      rows.push(row);
    }
    for (const ind of indicators) {
      if (ind.hidden || !inPane(paneOf(ind))) continue;
      const def = INDICATOR_DEFS[ind.kind];
      const d = def.precision ?? precision;
      const values = indData.get(ind.id);
      const row = [{ text: indicatorLabel(ind), color: ind.color }];
      for (const l of listedLines(ind)) {
        const v = values?.[l.key]?.[i];
        if (v == null) continue;
        row.push({ text: def.format === 'volume' ? fmtVolume(v) : esFixed(v, d), color: indLineColor(ind, l) });
      }
      // Sin cifra en la última vela (p. ej. volumen en un valor que no lo publica) no aporta nada a la imagen.
      if (row.length > 1) rows.push(row);
    }
    if (comparing && inPane(MAIN_PANE)) {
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
    userMoveRef.current = performance.now() + 700;
    const chart = chartRef.current;
    const r = chart?.timeScale().getVisibleLogicalRange();
    if (!chart || !r || !datesRef.current.length) return;
    const at = toLogical(datesRef.current, date, shown, effMult, grid);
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
  /** Como recién abierto: la vista del periodo y, si la ficha va en la página, pegada otra vez a la cabecera. */
  const recenter = () => {
    resetView();
    const root = rootRef.current;
    if (!root || full || root.closest('dialog')) return;
    // Lo mismo que queda arriba al abrirla: la fila del valor o, si está oculta, la ficha.
    const tr = root.closest('tr');
    const row = tr?.previousElementSibling as HTMLElement | null | undefined;
    const top = row?.offsetHeight ? row : tr ?? root.closest('.xp');
    if (!top) return;
    // Cuenta lo que ocupa la cabecera aunque ahora no se vea: arriba del todo aún no está pegada, y con el dedo está
    // escondida y vuelve al subir la página.
    const header = document.querySelector<HTMLElement>('.topbar')?.offsetHeight ?? 0;
    window.scrollBy({ top: top.getBoundingClientRect().top - header, behavior: scrollBehavior() });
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
    // Fuera del panel del precio esa altura no es ningún precio.
    const pane = paneAtY(clientY)?.key;
    const p = pane === MAIN_PANE ? seriesRef.current?.coordinateToPrice(clientY - box.top) : null;
    setFlyout(null);
    setIndOpen(false);
    // Sobre la escala de precios sale su propio menú, como en TradingView.
    const scaleW = chartRef.current?.priceScale(sideRef.current).width() ?? 0;
    const onScale = sideRef.current === 'left' ? clientX < box.left + scaleW : clientX > box.right - scaleW;
    setMenu({ x: clientX - stage.left, y: clientY - stage.top, price: p == null || !Number.isFinite(p) ? null : p, scale: onScale, sub: !!pane && pane !== MAIN_PANE });
  };
  menuAtRef.current = openMenuAt;
  /** Línea horizontal a un precio (desde el «+» de la escala). */
  const addHLine = (p: number) => {
    const last = bars.at(-1);
    if (last && drawingsReady) create('hline', [{ t: last.t, p: round7(p) }]);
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
  const [corner, setCorner] = useState<{ bottom: number; right: number; away: boolean } | null>(null);
  useEffect(() => {
    const chart = chartRef.current;
    const box = boxRef.current;
    if (!chart || !box) return;
    const ts = chart.timeScale();
    const check = () => {
      const r = ts.getVisibleLogicalRange();
      const away = !!r && r.to < barsRef.current.length - 2;
      setCorner((prev) => {
        const next = { bottom: ts.height() + 10, right: chart.priceScale('right').width() + 10, away };
        return prev && prev.bottom === next.bottom && prev.right === next.right && prev.away === away ? prev : next;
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
  /** El panel maximizado, si sigue en el gráfico: de los demás no se enseñan ni la leyenda ni los botones. */
  const onlyPane = maxPane && paneBoxes.some((p) => p.key === maxPane) ? maxPane : null;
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
  /** Quita indicadores y los que van sobre ellos; si se lleva alguno que no se ha pedido, lo dice y se puede deshacer. */
  const removeIndicators = (ids: string[]) => {
    const gone = withDependents(indicators, ids);
    const before = indicators;
    setIndicators(indicators.filter((i) => !gone.includes(i)));
    if (gone.length <= ids.length) return;
    toast(`Quitados: ${gone.map((i) => indicatorLabel(i).trim()).join(', ')}`, {
      action: { label: 'Deshacer', onClick: () => setIndicators((now) => restoreIndicators(now, before, gone)) },
    });
  };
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
      const at = next.findIndex((i) => !i.on && i.kind === cand.kind && JSON.stringify(i.params) === JSON.stringify(cand.params));
      if (at >= 0) next[at] = { ...next[at]!, hidden: false };
      else next.push(cand);
    }
    setIndicators(next);
  };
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

  /**
   * Escape deja la repetición, o la elección de su vela, sin cerrar la ficha. Se escucha en el documento porque al
   * elegirla en el menú el foco ya no está en el gráfico. Lo que haya abierto encima (menú, herramienta, diálogo) va primero.
   */
  const replayEscape = replayPick || (!!replay && !full && tool === 'cursor' && !selected && !indOpen && !cmpOpen && !flyout && !topMenu && !menu);
  useEffect(() => {
    if (!replayEscape) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || (e.target as Element | null)?.closest?.('input, textarea, select') || document.querySelector('[popover]:popover-open')) return;
      if (Array.from(document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"]')).some((d) => !d.contains(rootRef.current))) return;
      e.preventDefault();
      e.stopPropagation();
      setReplay(null);
      setReplayPick(false);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [replayEscape]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') {
      // Lo que se cierra es del gráfico: la ficha sigue abierta.
      if (full || tool !== 'cursor' || selected || indOpen || cmpOpen || flyout || topMenu) e.preventDefault();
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
      // Cada vez que se pega, un poco más allá que la anterior.
      clipboardRef.current = addCopy(clipboardRef.current);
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
      setAlertAt(Number.isFinite(at) ? at : allBars.at(-1)?.c ?? null);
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

  /** Las velas con las que se cuenta el aviso de una línea: también en la repetición, las de ahora. */
  const lineChart = () => {
    if (!hiddenFrom) return { bars, at: (t: string) => toLogical(barDates, t, shown, effMult, grid) };
    const dates = allBars.map((b) => b.t);
    const all = chartGrid(symbol, isIntraday(shown) ? INTRADAY_MINUTES[shown]! * effMult : 1440, allBars);
    return { bars: allBars, at: (t: string) => toLogical(dates, t, shown, effMult, all) };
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
    ((intraday ? intradayQ.data?.stale : candlesQ.data?.stale) || (showingSaved && candlesQ.isError)) && 'Datos guardados: la fuente no responde',
    showingSaved && !candlesQ.isError && 'Actualizando…',
    adjustDiv && !flat && dividendsQ.isError && !dividendsQ.data && 'No se pudieron cargar los dividendos: precios sin ajustar',
  ].filter((n): n is string => !!n);
  const toggle = (icon: IconName, label: string, on: boolean, onClick: () => void, disabled = false) => (
    <button type="button" className={on ? 'on' : ''} aria-pressed={on} title={label} aria-label={label} disabled={disabled} onClick={onClick}>
      <ChartIcon name={icon} />
    </button>
  );
  // Sin velas de tan atrás, ya pedidas todas, lo que se ve es todo lo que hay: se marca eso.
  const marked = custom ? null : short && (intraday ? intraAllQ.isFetched : allQ.isFetched) ? 'max' : period;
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
                className={marked === id ? 'on' : ''}
                aria-pressed={marked === id}
                disabled={r == null && id !== 'max'}
                title={r == null ? 'Sin datos de tan atrás' : `${label}: ${fmtPct(r)}`}
                onClick={() => pickPeriod(id)}
              >
                {/* Solo la etiqueta, como TradingView; la rentabilidad del rango va en el título. */}
                {label}
              </button>
            );
          })}
        </div>
        {custom && rangeText.length > 0 && !phone && <span className="xp-candles__range num" title={`Fechas a la vista: ${rangeText[0]}`}>{rangeText.map((t, i) => <span key={i}>{t}</span>)}</span>}
        {row ? null : phone ? (
          <ScaleMenu scale={scale} onScale={setScale} auto={autoOn} onAuto={autoScaleNow} onGo={goToDate} from={candles[0]?.t} />
        ) : (<>
        <GoToDate onGo={goToDate} from={candles[0]?.t} />
        {!noClock && <Clock tz={tz} zone={zone} onZone={setZone} />}
        {/* Como TradingView: «%», «log» y «auto» como interruptores de texto, abajo a la derecha. */}
        <div className="xp-candles__scales" role="group" aria-label="Escala">
          {!noScales && SCALES.filter(([s]) => s === 'log' || s === 'percent').map(([s, label, title]) => (
            <button key={s} type="button" className={scale === s ? 'on' : ''} aria-pressed={scale === s} title={title} onClick={() => setScale(scale === s ? 'normal' : s)}>
              {label}
            </button>
          ))}
          <button type="button" className={autoOn ? 'on' : ''} aria-pressed={autoOn} title="Escala automática" onClick={autoScaleNow}>auto</button>
        </div>
        </>)}
    </>
  );

  /** Dibujo elegido. Con el dedo ocupa la fila de los periodos (girado, el pie del lienzo) y así no tapa la línea. */
  const editBar = selectedDrawing && (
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
      touch={touch}
      count={1 + multi.length}
      onAlert={ALERT_LINES.has(selectedDrawing.type) ? () => {
        const d = selectedDrawing;
        if (d.type === 'hline' || d.type === 'hray') setAlertAt(d.points[0]!.p);
        else setLineAlert(d);
      } : undefined}
    />
  );

  return (
    <div
      className={`xp-candles${full ? ' is-full' : ''}${row ? ' is-row' : ''}${touch ? ' is-compact' : ''}${chartWidth < 560 ? ' is-narrow' : ''}${oneStep ? ' is-onestep' : ''}`}
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      style={{ '--tv-up': cfg.up, '--tv-down': cfg.down, '--scale-left': `${side === 'left' ? scaleW : 0}px`, '--scale-right': `${side === 'right' ? scaleW : 0}px` } as CSSProperties}
    >
      <div className="xp-candles__top" ref={topBarRef} role="toolbar" aria-label="Opciones del gráfico">
        {head && <div className="xp-candles__head">{head}</div>}
        {full && <BackClose onBack={toggleFull} />}
        <div className="xp-candles__scroll">
        {stepSelect ? (
          <BarMenu label="Intervalo" className="xp-candles__step-select" onOpen={() => setTopMenu(null)} trigger={<><span>{stepText}</span><ChartIcon name="caret" /></>}>
            {(pick) => (
              <>
                {STEPS.map(([s, , title]) => (
                  <MenuRow key={s} radio label={title} on={shown === s && effMult === 1} disabled={flat && isIntraday(s)} onClick={() => pick(() => pickInterval(s))} />
                ))}
                {[...new Set([...customSteps, ...(effMult > 1 ? [stepText] : [])])].map((txt) => {
                  const c = parseInterval(txt)!;
                  return <MenuRow key={txt} radio label={intervalTitle(c.step, c.n)} on={shown === c.step && effMult === c.n} disabled={flat && isIntraday(c.step)} onClick={() => pick(() => pickInterval(c.step, c.n))} />;
                })}
                <hr className="list-menu__sep" />
                <CustomStep daily={flat} onAdd={(c) => pick(() => addStep(c))} />
              </>
            )}
          </BarMenu>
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
          <span className="xp-candles__favsteps">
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
          </span>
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
                <CustomStep daily={flat} onAdd={(c) => { addStep(c); setTopMenu(null); }} />
              </div>
            </div>
          )}
        </div>
        <span className="xp-candles__sep" aria-hidden="true" />
        </>
        )}
        <div className="xp-candles__steps" role="group" aria-label="Tipo de gráfico">
          <BarMenu label={`Tipo de gráfico: ${CHART_TYPES.find(([t]) => t === kind)?.[1]}`} onOpen={() => setTopMenu(null)} trigger={<ChartIcon name={TYPE_ICON[kind]} />}>
            {(pick) => CHART_TYPES.map(([t, label]) => (
              <MenuRow
                key={t}
                radio
                icon={TYPE_ICON[t]}
                label={label}
                on={kind === t}
                disabled={flat && OHLC_TYPES.has(t)}
                title={flat && OHLC_TYPES.has(t) ? 'Este valor solo tiene un precio al día' : undefined}
                onClick={() => pick(() => setChartType(t))}
              />
            ))}
          </BarMenu>
        </div>
        {touch && (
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
        {stepSelect && <button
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
        <button
          type="button"
          className={`xp-candles__tb${adjustDiv && !flat ? ' on' : ''}`}
          aria-pressed={adjustDiv && !flat}
          aria-label="Ajustar por dividendos"
          disabled={flat}
          title={flat ? 'Los fondos ya reinvierten o reparten en su valor liquidativo'
            : adjustDiv && dividendsQ.data && !dividends.length ? 'Este valor no tiene dividendos en las fuentes'
            : adjustDiv ? 'Precios con dividendos: pulsa para verlos como cotizaron' : 'Ver los precios con dividendos'}
          onClick={() => setAdjustDiv(!adjustDiv)}
        >
          Div.
        </button>
        {!touch && !noUndo && (
        <div className="xp-candles__icons">
          <button type="button" title="Deshacer (Ctrl+Z)" aria-label="Deshacer" disabled={!undoRef.current.length} onClick={undo}><ChartIcon name="undo" /></button>
          <button type="button" title="Rehacer (Ctrl+Y)" aria-label="Rehacer" disabled={!redoRef.current.length} onClick={redo}><ChartIcon name="redo" /></button>
        </div>
        )}
        {row && periodScale}
        </div>
        <div className="xp-candles__pin">
          <BarMenu label="Más opciones" minWidth={260} onOpen={() => setTopMenu(null)} trigger={<Icon name="more" size={20} />}>
            {(pick) => (
              <>
                {stepSelect && <MenuRow icon="search" label="Buscar otro valor" onClick={() => pick(() => (onPickSymbol ? onPickSymbol() : setSymSearch('')))} />}
                <MenuRow icon="bell" label="Crear aviso de precio" onClick={() => pick(() => setAlertAt(allBars.at(-1)?.c ?? null))} />
                <MenuRow icon="templates" label="Plantillas de indicadores" onClick={() => pick(() => setTopMenu('templates'))} />
                {noUndo && <>
                  <MenuRow icon="undo" label="Deshacer" disabled={!undoRef.current.length} onClick={() => pick(undo)} />
                  <MenuRow icon="redo" label="Rehacer" disabled={!redoRef.current.length} onClick={() => pick(redo)} />
                </>}
                <hr className="list-menu__sep" />
                <MenuRow
                  icon="sun"
                  label="Horario ampliado"
                  on={extHours && !flat}
                  disabled={flat}
                  title={flat ? 'Los fondos no cotizan fuera de horario' : intraday ? undefined : 'Se ve en los intervalos de menos de un día'}
                  onClick={() => pick(() => setExtHours(!extHours))}
                />
                <MenuRow
                  icon="replay"
                  label="Repetición de barras"
                  on={!!replay || replayPick}
                  disabled={flat}
                  onClick={() => pick(() => { if (replay || replayPick) { setReplay(null); setReplayPick(false); } else { setReplayPick(true); if (phone) setSideOpen(null); } })}
                />
                <MenuRow icon="layers" label="Objetos" on={sideOpen === 'objects'} onClick={() => pick(() => setSideOpen(sideOpen === 'objects' ? null : 'objects'))} />
                <MenuRow icon="dataWindow" label="Ventana de datos" on={sideOpen === 'data'} onClick={() => pick(() => setSideOpen(sideOpen === 'data' ? null : 'data'))} />
                {(row || noScales) && (
                  <>
                    <hr className="list-menu__sep" />
                    <MenuRow label="Escala logarítmica" on={scale === 'log'} onClick={() => pick(() => setScale(scale === 'log' ? 'normal' : 'log'))} />
                    <MenuRow label="Escala en %" on={scale === 'percent'} onClick={() => pick(() => setScale(scale === 'percent' ? 'normal' : 'percent'))} />
                    {row && <MenuRow label="Ajuste automático" on={autoOn} onClick={() => pick(autoScaleNow)} />}
                    {row && <GoToDate menu onGo={(d) => pick(() => goToDate(d))} from={candles[0]?.t} />}
                  </>
                )}
                {noClock && (
                  <label className="xp-candles__popfield">Zona horaria
                    <select value={zone} onChange={(e) => setZone(e.target.value)}>
                      {TIME_ZONES.map(([z, label]) => <option key={z} value={z}>{label}</option>)}
                    </select>
                  </label>
                )}
                {layout && (
                  <div className="xp-candles__layouts" role="group" aria-label="Disposición">
                    {CHART_LAYOUTS.map((l) => (
                      <button key={l.id} type="button" role="menuitemradio" aria-checked={layout.value === l.id} aria-label={l.label} title={l.label} onClick={() => pick(() => layout.set(l.id))}>
                        <ChartIcon name={l.icon} />
                      </button>
                    ))}
                  </div>
                )}
                <hr className="list-menu__sep" />
                {tvSymbol && (
                  <a className="list-menu__item" role="menuitem" href={`https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tvSymbol)}`} target="_blank" rel="noreferrer">
                    <ChartIcon name="line" /><span className="list-menu__name">Abrir en TradingView</span>
                  </a>
                )}
                {shareable && <MenuRow icon="share" label="Compartir imagen" onClick={() => pick(() => void share())} />}
                <MenuRow icon="camera" label="Descargar imagen" onClick={() => pick(screenshot)} />
                <MenuRow icon="settings" label="Ajustes del gráfico" onClick={() => pick(() => { setIndOpen(false); setCmpOpen(false); setSettingsOpen(true); })} />
              </>
            )}
          </BarMenu>
          {topMenu === 'templates' && (
            <div className="xp-candles__dd xp-candles__dd--right" role="menu" aria-label="Plantillas de indicadores">
              <form className="xp-candles__dd-form" onSubmit={(e) => { e.preventDefault(); saveTemplate(); }}>
                <input className="input" value={tplName} onChange={(e) => setTplName(e.target.value)} placeholder="Nombre de la plantilla" aria-label="Nombre de la plantilla" maxLength={60} />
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
          {!phone && (
            <button type="button" className="xp-candles__tb" title="Centrar" aria-label="Centrar" onClick={recenter}>
              <ChartIcon name="locate" />
            </button>
          )}
          {/* Entrar y salir, siempre en el mismo sitio y fuera de lo que se desliza. */}
          <button
            type="button"
            className={`xp-candles__tb${full && touch ? ' xp-candles__exit' : ''}`}
            title={full ? 'Salir de pantalla completa' : 'Pantalla completa'}
            aria-label={full && touch ? 'Salir de pantalla completa' : 'Pantalla completa'}
            aria-pressed={touch ? undefined : full}
            onClick={toggleFull}
          >
            {full && touch ? <><ChartIcon name="close" /> Salir</> : <ChartIcon name="fullscreen" />}
          </button>
        </div>
      </div>

      <div className="xp-candles__stage" ref={stageRef} style={cfg.bg ? { background: cfg.bg } : undefined}>
        {toolsFolded && touch ? null : toolsFolded ? (
          <div className="xp-candles__tools is-folded" ref={toolsBarRef} role="toolbar" aria-orientation="vertical" aria-label="Herramientas de dibujo">
            <button type="button" title="Herramientas de dibujo" aria-label="Mostrar las herramientas de dibujo" aria-expanded={false} onClick={() => setBarFolded(false)}>
              <ChartIcon name="foldRight" />
            </button>
            {tool !== 'cursor' && toggle(tool, toolTitle(tool), true, () => chooseTool('cursor'))}
          </div>
        ) : (
        <div className="xp-candles__tools" ref={toolsBarRef} role="toolbar" aria-orientation="vertical" aria-label="Herramientas de dibujo">
          {touch && (
            <>
              <button type="button" title="Deshacer" aria-label="Deshacer" disabled={!undoRef.current.length} onClick={undo}><ChartIcon name="undo" /></button>
              <button type="button" title="Rehacer" aria-label="Rehacer" disabled={!redoRef.current.length} onClick={redo}><ChartIcon name="redo" /></button>
              <hr />
            </>
          )}
          <div className="xp-candles__group">
            <button
              type="button"
              className={tool === 'cursor' ? 'on' : ''}
              aria-pressed={tool === 'cursor'}
              data-popover={touch || undefined}
              title={CURSORS.find(([k]) => k === cursorKind)![1]}
              aria-label={CURSORS.find(([k]) => k === cursorKind)![1]}
              onClick={(e) => (touch && tool === 'cursor' ? openFlyout('cursors', e.currentTarget.parentElement!) : chooseTool('cursor'))}
            >
              <ChartIcon name={CURSORS.find(([k]) => k === cursorKind)![2]} />
            </button>
            {!touch && <button
              type="button"
              className="xp-candles__more"
              data-popover
              aria-label="Más cursores"
              aria-expanded={flyout?.group === 'cursors'}
              onClick={(e) => openFlyout('cursors', e.currentTarget.parentElement!)}
            >
              <ChartIcon name="caret" />
            </button>}
          </div>
          {GROUPS.map((g) => {
            const cur = groupTool[g.id] ?? g.tools[0]!;
            return (
              <div className="xp-candles__group" key={g.id}>
                {touch && g.tools.length > 1 ? (
                  <button
                    type="button"
                    className={tool === cur ? 'on' : ''}
                    data-popover
                    title={g.label}
                    aria-label={`Más herramientas: ${g.label}`}
                    aria-expanded={flyout?.group === g.id}
                    onClick={(e) => openFlyout(g.id, e.currentTarget.parentElement!)}
                  >
                    <ChartIcon name={cur} />
                  </button>
                ) : toggle(cur, toolTitle(cur), tool === cur, () => chooseTool(cur), !drawingsReady && cur !== 'measure' && cur !== 'zoom')}
                {!touch && g.tools.length > 1 && (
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
            {touch && !magnet ? (
              <button type="button" data-popover title="Imán" aria-label="Imán" aria-expanded={flyout?.group === 'magnet'} onClick={(e) => openFlyout('magnet', e.currentTarget.parentElement!)}>
                <ChartIcon name="magnet" />
              </button>
            ) : toggle('magnet', magnetMode === 'strong' ? 'Imán fuerte: pega siempre los puntos a la apertura, máximo, mínimo o cierre' : 'Imán débil: pega los puntos a la vela cuando están cerca', magnet, () => setMagnet(!magnet))}
            {!touch && <button
              type="button"
              className="xp-candles__more"
              data-popover
              aria-label="Modo del imán"
              aria-expanded={flyout?.group === 'magnet'}
              onClick={(e) => openFlyout('magnet', e.currentTarget.parentElement!)}
            >
              <ChartIcon name="caret" />
            </button>}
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
          {/* El lienzo es una figura con su descripción (intervalo, último cierre y variación). No «img»: lleva dentro el
              enlace de TradingView, y lo que hay en una imagen no lo lee el lector de pantalla. */}
          <div
            className={`xp-candles__chart${tool !== 'cursor' ? ' is-drawing' : ` is-cursor-${cursorKind}`}`}
            ref={boxRef}
            onContextMenu={hasData ? openMenu : undefined}
            aria-label={chartLabel}
            role="figure"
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
          {candlesQ.isLoading && !hasData && <p className="muted small xp-candles__msg" role="status">Cargando velas…</p>}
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
              <button type="button" title="Siguiente vela" aria-label="Siguiente vela" disabled={replayEnd >= allBars.length} onClick={() => setReplay({ ...replay, playing: false, at: allBars[replayEnd]!.t })}>
                <ChartIcon name="stepFwd" />
              </button>
              <select aria-label="Velocidad" value={replay.speed} onChange={(e) => setReplay({ ...replay, speed: Number(e.target.value) })}>
                {[0.5, 1, 3, 10].map((v) => <option key={v} value={v}>{v.toLocaleString('es-ES')}x</option>)}
              </select>
              <span className="num">{bars.length > 0 && crosshairTime(chartTime(bars.at(-1)!.t, tz)).replace(/ +/g, ' ')}</span>
              <button type="button" title="Elegir otra vela" aria-label="Elegir otra vela" onClick={() => { setReplay(null); setReplayPick(true); }}>{phone ? <ChartIcon name="calendar" /> : 'Otra vela'}</button>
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
          {corner?.away && (
            <button
              type="button"
              className="xp-candles__latest"
              style={{ bottom: corner.bottom, right: corner.right }}
              title="Ir a la última vela"
              aria-label="Ir a la última vela"
              onClick={() => chartRef.current?.timeScale().scrollToRealTime()}
            >
              <ChartIcon name="latest" />
            </button>
          )}
          {/* En el móvil la barra va llena: sale aquí, junto al anterior, solo cuando se ha movido la vista. */}
          {phone && corner && (custom || !autoOn) && (
            <button
              type="button"
              className="xp-candles__latest"
              style={{ bottom: corner.bottom, right: corner.right + (corner.away ? 44 : 0) }}
              aria-label="Centrar"
              onClick={recenter}
            >
              <ChartIcon name="locate" />
            </button>
          )}
          {dropPane && <div className="xp-candles__drop" style={{ top: dropPane.top, height: dropPane.height }} aria-hidden="true" />}
          {/* Botones de cada panel al pasar el ratón, arriba a la derecha (como TradingView): subir, bajar, maximizar,
              plegar y quitar. El del precio solo se maximiza. */}
          {paneBoxes.length > 1 && paneBoxes.map((p, i) => {
            // En el móvil tapaban los valores del indicador: van detrás de un solo botón (el del precio ya tiene pantalla completa).
            if (onlyPane ? onlyPane !== p.key : phone && i === 0) return null;
            const closed = phone && i > 0 && paneMenu !== p.key;
            const isMax = maxPane === p.key;
            const isMin = collapsed.includes(p.key);
            const btn = (icon: IconName, title: string, run: () => void, disabled = false) => (
              <button type="button" title={title} aria-label={title} disabled={disabled} onClick={run}><ChartIcon name={icon} /></button>
            );
            return (
              <div key={p.key} className="xp-candles__panebar" style={{ top: p.top + 4, right: p.right + 6 }} role="toolbar" aria-label={i === 0 ? 'Panel del precio' : `Panel ${i + 1}`}>
                {phone && i > 0 && (
                  <button type="button" title="Opciones del panel" aria-label="Opciones del panel" aria-expanded={!closed} onClick={() => setPaneMenu(closed ? p.key : null)}>
                    <ChartIcon name="more" />
                  </button>
                )}
                {!closed && <>
                {i > 0 && btn('up', 'Subir el panel', () => setIndicators(movePane(indicators, p.key, -1)), i === 1)}
                {i > 0 && btn('down', 'Bajar el panel', () => setIndicators(movePane(indicators, p.key, 1)), i === paneBoxes.length - 1)}
                {btn(isMax ? 'restore' : 'maximize', isMax ? 'Restaurar el panel' : 'Maximizar el panel', () => setMaxPane(isMax ? null : p.key))}
                {i > 0 && btn(isMin ? 'unfold' : 'minimize', isMin ? 'Desplegar el panel' : 'Plegar el panel', () => setCollapsed(isMin ? collapsed.filter((k) => k !== p.key) : [...collapsed, p.key]))}
                {i > 0 && btn('close', 'Quitar el panel', () => removeIndicators(indicators.filter((i) => paneOf(i) === p.key).map((i) => i.id)))}
                </>}
              </div>
            );
          })}
          {!drawingsReady && (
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
              onRemove={(ind) => removeIndicators([ind.id])}
              subPanes={subPanes}
              paneGen={paneGen}
              moves={indMoves}
              onDrag={dragIndicator}
              maxPane={onlyPane}
              folds={onlyPane ? NO_FOLDS : collapsed}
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
                aligned: cmpAligned[k]!,
                note: !comparing ? 'solo en D, S y M' : c.error ? 'sin datos' : adjustDiv || k > 0 ? '' : `${symbol} sin ajustar por dividendos`,
                onRemove: () => removeCompare(c.symbol),
                onToggleOverlay: () => toggleCompareOverlay(c.symbol),
              })) : []}
            />
          )}
          {(!touch || row) && editBar}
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
            {!menu.sub && (
              <button type="button" role="menuitem" onClick={pick(() => setAlertAt(menu.price))}>
                <ChartIcon name="bell" /><span>{menu.price != null ? `Aviso de precio en ${priceText(menu.price)}` : 'Aviso de precio…'}</span>
              </button>
            )}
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
              current={liveQuote?.price ?? quoted ?? allBars.at(-1)?.c ?? null}
              currency={liveQuote?.currency}
              bases={SOURCE_KINDS.includes(ind.kind) ? indicators.filter((o) => o.id !== ind.id && o.on !== ind.id && INDICATOR_DEFS[o.kind].lines.length) : []}
              peers={indicators.filter((o) => o.id !== ind.id && !o.on && !o.params.src && (o.params.off ?? 0) >= 0).map((o) => ({ kind: o.kind, params: o.params, label: indicatorLabel(o) }))}
              onApply={(next) => { setIndicators(indicators.map((i) => (i.id === ind.id ? next : i))); setIndDialog(null); }}
              onClose={() => setIndDialog(null)}
            />
          );
        })()}
        {cmpOpen && (
          <SymbolSearchModal
            title="Comparar"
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
            onRemove={(id) => removeIndicators([id])}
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
            onToggleIndicator={(ind) => updateIndicator(ind.id, { hidden: !ind.hidden })}
            onRemoveIndicator={(ind) => removeIndicators([ind.id])}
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

      {/* Debajo del gráfico y no encima: recién hecho un dibujo, su barra de estilo lo taparía. */}
      {save.state === 'pending' && (
        <p className="xp-candles__unsaved small" role="status">
          <span>
            {navigator.onLine ? 'No se ha podido guardar' : 'Sin conexión'}: tus dibujos están pendientes de guardar. Se
            reintenta solo{save.kept ? ', también al reabrir.' : '; no cierres la aplicación.'}
          </span>
          <button type="button" className="btn btn--small" onClick={queue.retry}>Reintentar</button>
        </p>
      )}
      {save.state === 'rejected' && <p className="xp-candles__unsaved small" role="alert">No se ha guardado el dibujo. {save.message}</p>}

      {!row && (
        <div className="xp-candles__bottom">
          {(touch && editBar) || periodScale}
        </div>
      )}

      {lineAlert && (
        <TrendAlertDialog
          symbol={symbol}
          name={name}
          drawing={lineAlert}
          chart={{ ...lineChart(), log: priceMode === PriceScaleMode.Logarithmic, step: shown, n: effMult }}
          quote={liveQuote ?? quote ?? (flat ? { asOf: candles.at(-1)?.t } : null)}
          current={liveQuote?.price ?? quoted ?? allBars.at(-1)?.c ?? null}
          currency={liveQuote?.currency}
          onClose={() => setLineAlert(null)}
        />
      )}
      {alertAt !== undefined && (
        <PriceAlertDialog
          symbol={symbol}
          name={name}
          current={liveQuote?.price ?? quoted ?? allBars.at(-1)?.c ?? null}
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

import { localToday, type PortfolioHistory, type PortfolioHistoryPoint } from '@/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { api, AUTH_CHANGED } from '../../api/client.ts';
import { historyKey, registryKey, savedHistory, saveHistory } from '../../api/savedHistory.ts';
import { Donut, type Slice } from './Donut.tsx';
import { DateField } from '../../components/DateField.tsx';
import { Icon } from '../../components/Icon.tsx';
import { HISTORY_PERIODS, periodStart, type HistoryPeriod } from './historyRange.ts';
import type { CarteraModel } from './model.ts';
import { ChartSkeleton } from '../../components/Skeleton.tsx';
import { PortfolioHistoryChart, type HistoryMode } from './PortfolioHistoryChart.tsx';
import { InfoTip } from '../../components/HoverInfo.tsx';
import { TwrChart } from './TwrChart.tsx';
import { MOBILE, useMedia } from '../../lib/useMedia.ts';
import { useAccountPref } from '../../lib/accountPrefs.ts';
import { mixByCurrency } from './mixByCurrency.ts';

const VIEWS: { label: string; title: string; mode: HistoryMode | 'twr' }[] = [
  { label: 'Resultado', title: 'Resultado del periodo', mode: 'result' },
  { label: 'Valor', title: 'Capital en acciones', mode: 'value' },
  { label: 'Divisas', title: 'Valor y efecto divisa', mode: 'fx' },
  { label: 'vs índice', title: 'Rentabilidad frente a un índice', mode: 'twr' },
];
type ViewMode = (typeof VIEWS)[number]['mode'];
const VIEW_KEY = 'watchlist.cartera.evolucion';
/** «vs índice» no se guarda: necesita las velas del índice y, al arrancar, saldría más tarde que las demás. */
const isSavedView = (v: unknown) => v !== 'twr' && VIEWS.some((view) => view.mode === v);

/** Lo que solo se recuerda mientras la app está abierta, y de quién es: el periodo (sin las fechas a mano) y «vs índice». */
let visit: { account: string | null; period: HistoryPeriod; twr: boolean } | null = null;
function thisVisit() {
  const account = localStorage.getItem(AUTH_CHANGED);
  if (visit?.account !== account) visit = { account, period: '1y', twr: false };
  return visit!;
}

const MIXES = [
  { id: 'valor', title: 'Por valor' },
  { id: 'sector', title: 'Por sector' },
  { id: 'broker', title: 'Por bróker' },
  { id: 'divisa', title: 'Por divisa' },
] as const;
const MIX_KEY = 'watchlist.cartera.reparto';
const isMixId = (v: unknown) => typeof v === 'string';

interface HistorySelection {
  period: HistoryPeriod | 'custom';
  custom: { from: string; to: string };
}

/**
 * El histórico valora con cierres; el resumen, con el precio en directo. Si el periodo acaba hoy, el último punto
 * toma el valor del resumen para que las dos cifras cuadren (el efecto divisa no cambia).
 */
function withLiveToday(points: PortfolioHistoryPoint[], today: string, live: number | null): PortfolioHistoryPoint[] {
  const last = points.at(-1);
  if (live == null || !last || last.date !== today || last.valueEur == null || last.missing.length) return points;
  const delta = live - last.valueEur;
  const add = (v: number | null) => (v == null ? v : v + delta);
  return [...points.slice(0, -1), { ...last, valueEur: live, constantFxEur: add(last.constantFxEur), resultEur: add(last.resultEur) }];
}

function History({ first, mode, selection, onSelection, liveValue, tickers, registry, shareSlot, onUpdating }: {
  first: string; mode: HistoryMode | 'twr'; selection: HistorySelection; onSelection: (selection: HistorySelection) => void; liveValue: number | null; tickers?: string[];
  /** Las operaciones con las que se calcula (ver `registryKey`). */
  registry: string;
  /** Hueco de la cabecera de la tarjeta donde va el botón de la imagen. */
  shareSlot: HTMLElement | null;
  /** Se está viendo la gráfica guardada mientras llega la de ahora. */
  onUpdating: (updating: boolean) => void;
}) {
  const mobile = useMedia(MOBILE);
  const [showDates, setShowDates] = useState(selection.period === 'custom');
  /** Hueco de «Consultar fecha», junto a las otras dos. */
  const [dateSlot, setDateSlot] = useState<HTMLElement | null>(null);
  const today = localToday();
  const { period, custom } = selection;
  const { from, to } = period === 'custom' ? custom : { from: periodStart(period, today, first), to: today };
  const valid = !!from && !!to && from >= first && to <= today && from <= to;
  const history = useQuery({ queryKey: historyKey(from, to, tickers, registry), queryFn: () => api.portfolioHistory(from, to, tickers),
    enabled: valid, staleTime: 5 * 60_000, retry: 1,
    // Tras apuntar una operación, la gráfica de antes se queda hasta que llega la nueva (sin el precio en directo).
    placeholderData: (previous: PortfolioHistory | undefined, query?: { queryKey: readonly unknown[] }) =>
      query && query.queryKey[1] === from && query.queryKey[2] === to && query.queryKey[3] === (tickers?.join(',') ?? '') ? previous : undefined });
  // La de un año (con el filtro guardado, si lo hay) es la que sale al entrar: se pinta la última guardada hasta que llegue la de ahora, y se
  // queda si no llega. No entra en la caché de consultas: así se pide siempre.
  const isDefault = period === '1y';
  const tickersKey = tickers?.join(',');
  const saved = useMemo(() => savedHistory(registry, tickersKey?.split(',')), [registry, tickersKey]);
  const data = history.data ?? (isDefault && valid ? saved : undefined);
  const updating = history.isPlaceholderData || (!history.data && !!data && !history.isError);
  const points = !data ? [] : data.available ? data.available.points : history.isPlaceholderData ? data.points : withLiveToday(data.points, today, liveValue);
  useEffect(() => { if (isDefault && history.data && !history.isPlaceholderData) saveHistory(registry, history.data, tickersKey?.split(',')); }, [isDefault, history.data, history.isPlaceholderData, registry, tickersKey]);
  useEffect(() => onUpdating(updating), [onUpdating, updating]);
  const setDate = (field: 'from' | 'to', value: string) => {
    onSelection({ custom: { from, to, [field]: value }, period: 'custom' });
  };
  return <>
    <div className="portfolio-periods" role="group" aria-label="Periodo del histórico">
      {HISTORY_PERIODS.map((p) => <button type="button" key={p.id} title={p.title} aria-pressed={period === p.id} onClick={() => onSelection({ ...selection, period: p.id })}>{p.label}</button>)}
      <button type="button" className="portfolio-periods__dates" aria-label="Elegir fechas" title="Elegir fechas" aria-expanded={showDates} aria-pressed={period === 'custom'}
        onClick={() => setShowDates((v) => !v)}><Icon name="calendar" size={18} /></button>
    </div>
    {showDates && (
      <div className="portfolio-dates">
        <label>Desde <DateField value={from} min={first} max={to || today} onChange={(v) => setDate('from', v)} /></label>
        <label>Hasta <DateField value={to} min={from || first} max={today} onChange={(v) => setDate('to', v)} /></label>
        <span className="portfolio-dates__slot" ref={setDateSlot} />
      </div>
    )}
    {!valid ? <p role="alert" className="error-box">Elige un periodo entre tu primera operación y hoy, con la fecha inicial anterior o igual a la final.</p>
      : !data && !history.isError ? <ChartSkeleton height={mobile ? 327 : 294} label="Cargando precios y cambios históricos…" />
      : !data ? <div className="error-box" role="alert">No se pudo cargar el histórico. <button className="btn" onClick={() => void history.refetch()}>Reintentar</button></div>
      : <>
        {data.available && <p className="small" role="status">
          Histórico parcial: {data.available.included} de {data.available.included + data.available.excluded.length} valores.
          {' '}Sin histórico disponible de {data.available.excluded.map(i => i.name).join(', ')}.
          {' '}El gráfico y su resultado excluyen esos valores y todas sus compras, ventas y cobros.
        </p>}
        {mode === 'twr'
          ? <TwrChart key={`${from}:${to}`} points={points} shareSlot={shareSlot} />
          : <PortfolioHistoryChart key={`${from}:${to}`} points={points} mode={mode} shareSlot={shareSlot} dateSlot={showDates ? dateSlot : null} />}
        {((data.stale && !updating) || (!history.data && history.isError)) && <p className="small muted">No se han podido actualizar todos los históricos. Se muestran los datos disponibles en caché. <button className="link-btn" onClick={() => void history.refetch()}>Reintentar</button></p>}
        {!data.available && data.missing.length > 0 && <p className="small muted">Hay huecos por falta de datos de {data.missing.join(', ')}. No se suman valores parciales.</p>}
      </>}
  </>;
}

/** Explicación de cada gráfica, detrás del icono (i) del título. */
function chartNote(mode: HistoryMode | 'twr'): string {
  if (mode === 'twr') return 'Tu cartera con rentabilidad ponderada por tiempo (TWR): cada día cuenta cómo lo han hecho los valores, sin que tus compras y ventas la muevan; los cobros suman. Es la que se compara con un índice, que va con dividendos (fondos de acumulación en euros; el IBEX 35, con su ETF y los dividendos reinvertidos). Ambas en % desde el día anterior al periodo.';
  return mode === 'result'
    ? 'Resultado = valor final − valor inicial − compras + ventas + cobros. Base: cierre anterior al periodo. Cobros después de comisiones y retención en origen, antes del IRPF español.'
    : mode === 'fx'
      ? 'Comparación de las acciones que tienes en cada fecha, manteniendo el cambio del inicio. El efecto divisa mostrado no incluye ventas ni cobros ya realizados.'
      : 'Valor de las acciones en cada fecha, sin saldo en efectivo. Una venta reduce este valor; el beneficio se conserva en Resultado.';
}

/**
 * Evolución de la cartera en el tiempo: resultado, valor y efecto divisa del periodo elegido. Con un filtro puesto, el
 * histórico se pide solo de esos valores: con el de toda la cartera, el último punto (el valor filtrado) se desplomaba.
 */
export function PortfolioCharts({ model, full }: { model: CarteraModel; full: CarteraModel }) {
  const [savedView, saveView] = useAccountPref<ViewMode>(VIEW_KEY, 'result', isSavedView);
  const [twr, setTwr] = useState(() => thisVisit().twr);
  const view = VIEWS.find((v) => v.mode === (twr ? 'twr' : savedView)) ?? VIEWS[0]!;
  const choose = (mode: ViewMode) => {
    thisVisit().twr = mode === 'twr';
    setTwr(mode === 'twr');
    if (mode !== 'twr') saveView(mode);
  };
  const [updating, setUpdating] = useState(false);
  const [shareSlot, setShareSlot] = useState<HTMLElement | null>(null);
  const first = model.view.operations.reduce((d, o) => o.date < d ? o.date : d, localToday());
  const tickers = useMemo(() => (model === full ? undefined : [...new Set(model.view.operations.map((o) => o.ticker))].sort()), [model, full]);
  const { operations, instruments } = full.view;
  const registry = useMemo(() => registryKey({ operations, instruments }), [operations, instruments]);
  const [selection, setSelection] = useState<HistorySelection>(() => ({
    period: thisVisit().period, custom: { from: periodStart('1y', localToday(), first), to: localToday() },
  }));
  const select = (next: HistorySelection) => {
    if (next.period !== 'custom') thisVisit().period = next.period;
    setSelection(next);
  };
  return <section className="pcard portfolio-charts" aria-labelledby="portfolio-chart-title">
    <div className="pcard__head">
      <h2 id="portfolio-chart-title">Evolución <span className="pcard__sub">· {updating ? 'actualizando…' : view.title.toLowerCase()}</span></h2>
      <InfoTip label={`Cómo se calcula: ${view.title.toLowerCase()}`}>{chartNote(view.mode)}</InfoTip>
      <span className="portfolio-charts__share" ref={setShareSlot} />
    </div>
    <div className="portfolio-chart-tabs" role="group" aria-label="Elegir gráfica">
      {VIEWS.map(({ label, title, mode }) => <button type="button" key={label} title={title} aria-pressed={view.mode === mode} onClick={() => choose(mode)}>{label}</button>)}
    </div>
    <History first={first} mode={view.mode} selection={selection} onSelection={select} shareSlot={shareSlot} onUpdating={setUpdating}
      tickers={tickers} registry={registry} liveValue={model.valuation.summary.missing.length ? null : model.valuation.summary.valueEur} />
  </section>;
}

/** Reparto del valor actual: un solo gráfico que cambia entre valor, sector y bróker con las flechas. */
export function PortfolioMix({ model, byBroker, onOpen }: { model: CarteraModel; byBroker: Slice[]; onOpen: (ticker: string) => void }) {
  const [mixId, setMixId] = useAccountPref<string>(MIX_KEY, MIXES[0]!.id, isMixId);
  const i = Math.max(0, MIXES.findIndex((m) => m.id === mixId));
  const go = (step: number) => setMixId(MIXES[(i + step + MIXES.length) % MIXES.length]!.id);
  const mix = MIXES[i]!;
  const prev = MIXES[(i + MIXES.length - 1) % MIXES.length]!;
  const next = MIXES[(i + 1) % MIXES.length]!;
  const slices = mix.id === 'valor' ? model.valuation.open.map((r) => ({ label: r.name, value: r.valueEur ?? 0, ticker: r.ticker }))
    : mix.id === 'sector' ? model.valuation.bySector.map((s) => ({ label: s.sector, value: s.valueEur }))
    : mix.id === 'divisa' ? mixByCurrency(model.valuation.open) : byBroker;
  return <section className="pcard portfolio-mix" aria-labelledby="portfolio-mix-title">
    <div className="pcard__head">
      <h2 id="portfolio-mix-title">Reparto <span className="pcard__sub">· {mix.title.toLowerCase()}</span></h2>
      <div className="mix-nav" role="group" aria-label="Cambiar reparto">
        <button type="button" className="icon-btn" onClick={() => go(-1)} aria-label={`Ver reparto ${prev.title.toLowerCase()}`} title={prev.title}>
          <Icon name="chevron" />
        </button>
        <span className="mix-nav__dots" aria-hidden>
          {MIXES.map((m, k) => <i key={m.id} className={k === i ? 'on' : undefined} />)}
        </span>
        <button type="button" className="icon-btn" onClick={() => go(1)} aria-label={`Ver reparto ${next.title.toLowerCase()}`} title={next.title}>
          <Icon name="chevron" />
        </button>
      </div>
    </div>
    <Donut title={`Reparto ${mix.title.toLowerCase()}`} slices={slices} onOpen={onOpen} />
    {mix.id === 'divisa' && <p className="pcard__note">La divisa en la que cotiza cada valor: un fondo en euros puede invertir en dólares.</p>}
    {model.valuation.summary.missing.length > 0 && <p className="pcard__note">Reparto parcial: faltan precios de {model.valuation.summary.missing.join(', ')}.</p>}
  </section>;
}

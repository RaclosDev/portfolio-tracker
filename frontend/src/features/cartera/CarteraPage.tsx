import { DEFAULT_TAG_NAMES, instrumentKind, matchesKind, yearTotals, type CarteraRowBase, type Item, type Operation, type OperationInput } from '@/shared';
import type { PreviewPick } from '../search/SymbolPreview.tsx';
import { LOCALE } from '../../lib/locale.ts';
import { fold } from '../../lib/fold.ts';
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { flushSync } from 'react-dom';
import { money, pct, shortDate, shortMoney } from '../../lib/format.ts';
import { privateText } from '../../lib/privacy.ts';
import { useAccountPref } from '../../lib/accountPrefs.ts';
import { errorText } from '../../components/feedback.tsx';
import { dayLabel } from '../../components/QuoteAge.tsx';
import { backSettled, keepingDepth } from '../../components/backClose.ts';
import { confirmLeave } from '../../components/unsaved.ts';
import { tabListKeys } from '../../lib/tabs.ts';
import { useGo } from '../../lib/useGo.ts';
import { PortfolioCharts, PortfolioMix } from './PortfolioCharts.tsx';
import { ExposureView } from './ExposureView.tsx';
import { SplitNotice } from './SplitNotice.tsx';
import { useExtraCards } from './useExtraCards.ts';
import { DividendsView } from './DividendsView.tsx';
import { ClosedView, HoldingsView, type CarteraTag } from './HoldingsView.tsx';
import { FILTERED_SCOPE, filterModel, heldCount, signed, type CarteraModel } from './model.ts';
import { TagFilters, type TypeFilter } from '../watchlist/TagFilters.tsx';
import { OperationDialog, type OperationDraft } from './OperationDialog.tsx';
import { RegistroView } from './RegistroView.tsx';
import { RentaView } from './RentaView.tsx';
import { operationContext } from './NewOperation.tsx';
import { HoldingExpanded } from './HoldingExpanded.tsx';
import { TickerRail } from '../watchlist/TickerRail.tsx';
import { PortfolioSkeleton } from '../../components/Skeleton.tsx';
import { Icon } from '../../components/Icon.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { useEur } from './useEur.ts';
import { retryableLazy, SectionBoundary } from '../../lib/sectionBoundary.tsx';
import { NoMatch } from './NoMatch.tsx';
import { MoreMenu } from '../../components/MoreMenu.tsx';
import { useMovable } from '../../lib/movable.tsx';
import { MOBILE, useMedia, usePrinting } from '../../lib/useMedia.ts';
import { bringRow, neighboursOf, slideTo } from '../../lib/valueSwipe.ts';
import type { ExtraFilters } from './extraFilters.ts';
import { InfoTip } from '../../components/HoverInfo.tsx';
import { CARTERA_TAB_LABELS, CARTERA_TABS, carteraPath, LS_CARTERA_TAB, parseRoute, type CarteraTab } from '../../routes.ts';

const CarteraImportDialog = lazy(() => import('./CarteraImportDialog.tsx').then((m) => ({ default: m.CarteraImportDialog })));

const WealthCard = retryableLazy(() => import('./WealthCard.tsx').then((m) => ({ default: m.WealthCard })));
const TargetsCard = retryableLazy(() => import('./TargetsCard.tsx').then((m) => ({ default: m.TargetsCard })));
/** Guarda el sitio de una tarjeta mientras baja, para que las de debajo no salten. */
const CardLoading = () => <div className="pcard" style={{ minHeight: 260 }} aria-hidden />;

const YearDialog = retryableLazy(() => import('./YearDialog.tsx').then((m) => ({ default: m.YearDialog })));

type Tab = CarteraTab;
const TABS: { id: Tab; label: string }[] = CARTERA_TABS.map((id) => ({ id, label: CARTERA_TAB_LABELS[id] }));

function Figure({ label, value, sub, delta, title, onOpen }: { label: string; value: string; sub?: string; delta?: number | null; title?: string; /** La cifra se puede tocar: lleva a de dónde sale. */ onOpen?: () => void }) {
  const Cell = onOpen ? 'button' : 'div';
  const Line = onOpen ? 'span' : 'p'; // un botón no admite párrafos
  return (
    <Cell className={`hl-cell${onOpen ? ' hl-cell--open' : ''}`} title={title} type={onOpen && 'button'} onClick={onOpen}>
      <Line className="hl-label">{label}{onOpen && <Icon name="chevron" size={14} />}</Line>
      <Line className={`hl-figure num${delta !== undefined ? ` delta ${signed(delta)}` : ''}`}>
        {value} {sub && <small>{sub}</small>}
      </Line>
    </Cell>
  );
}

/** De dónde sale la ganancia: junto a los totales y, en el móvil, en su propia tarjeta bajo la evolución. */
function Breakdown({ model, className = '' }: { model: CarteraModel; className?: string }) {
  const eur = useEur();
  const s = model.valuation.summary;
  const complete = s.missing.length === 0;
  return (
    <section className={`cartera-breakdown ${className}`} aria-label="Desglose del resultado">
      <h2>De dónde sale la ganancia total</h2>
      <div className="highlights">
        <Figure label="Latente" value={eur(complete ? s.unrealizedEur : null)} sub={pct(complete && s.costEur ? s.unrealizedEur / s.costEur : null)} delta={s.unrealizedEur} title="Ganancia o pérdida de las acciones que sigues teniendo" />
        <Figure label="Ventas" value={eur(s.realizedEur)} delta={s.realizedEur} title="Importe de las ventas menos el coste FIFO de las acciones vendidas" />
        <Figure label="Cobros" value={eur(s.incomeEur)} title="Dividendos y primas (bruto − comisiones − retención en origen)" />
      </div>
    </section>
  );
}

function Totals({ model, mobile }: { model: CarteraModel; mobile: boolean }) {
  const go = useGo();
  const s = model.valuation.summary;
  const complete = s.missing.length === 0;
  /** Qué valores han movido el día: «En cartera» por lo de hoy, solo en esta visita (el orden guardado no se toca). */
  const openDay = () => go(carteraPath('abiertas'), { state: { daySort: s.dayChangeEur != null && s.dayChangeEur < 0 ? 'asc' : 'desc' } });
  // En el móvil, dos cifras por línea: desde 100.000 € van sin céntimos para no tocarse.
  const head = (v: number | null) => (mobile ? shortMoney(v, { cents: 100_000 }) : money(v, 'EUR', 2));
  return (
    <div className="pcard portfolio-summary">
    <section className="highlights cartera-totals" aria-label="Resumen de la cartera">
      <Figure label="Valor actual en acciones" value={head(complete ? s.valueEur : null)} title="Posiciones abiertas a precio de mercado. No incluye saldo en efectivo" />
      <Figure label={dayLabel(model.valuation.open) === 'Hoy' ? 'Variación de hoy' : 'Última sesión'} value={head(complete ? s.dayChangeEur : null)} sub={pct(complete ? s.dayChangePct : null, 2)} delta={s.dayChangeEur} onOpen={model.valuation.open.length > 1 ? openDay : undefined}
        title="Variación de precio de las acciones que tienes ahora, al cambio actual. No es el resultado diario de la cuenta ni incluye ventas o cobros de hoy" />
      <Figure
        label="Ganancia total"
        value={head(complete ? s.totalEur : null)}
        delta={s.totalEur}
        title="Resultado económico acumulado: latente + ganancias en ventas + cobros"
      />
      {s.flowDays != null && s.flowDays < 365 && s.xirr != null ? (
        // Con menos de un año no se anualiza (norma de presentación de rentabilidades): se enseña la del periodo.
        <Figure label="Rentabilidad (TIR)" value={pct((1 + s.xirr) ** (s.flowDays / 365) - 1, 2)} sub="sin anualizar" delta={s.xirr}
          title="Rentabilidad del dinero invertido según las fechas de compras, ventas y cobros, y el valor actual. Con menos de un año de historia no se anualiza" />
      ) : (
        <Figure label="TIR anual" value={pct(s.xirr, 2)} delta={s.xirr} title="Rentabilidad anualizada del dinero invertido según las fechas de compras, ventas y cobros, y el valor actual de las acciones" />
      )}
      {s.missing.length > 0 && (
        <div className="hl-cell hl-cell--full">
          <p className="hl-value muted small">
            Falta valorar: {s.missing.join(', ')}. El total y el latente se mostrarán cuando la valoración esté completa.
          </p>
        </div>
      )}
      {s.sameIsin.length > 0 && (
        <div className="hl-cell hl-cell--full">
          <p className="hl-value muted small">
            Mismo valor en varias bolsas (un solo FIFO por ISIN): {s.sameIsin.map((g) => `${g.tickers.join(' + ')} (${g.isin})`).join('; ')}.
          </p>
        </div>
      )}
    </section>
    {!mobile && <Breakdown model={model} />}
    </div>
  );
}

/** Solo en el PDF: qué es, si faltan valores por los filtros y de cuándo. Se pinta al imprimir, con la hora de ese momento. */
function PrintHead({ tab, filtered }: { tab: Tab; filtered: boolean }) {
  usePrinting();
  const title = tab === 'resumen' ? 'Resumen de la cartera' : tab === 'abiertas' ? 'Posiciones en cartera' : CARTERA_TAB_LABELS[tab];
  return (
    <div className="print-only print-head">
      <strong>Portfolio Tracker · {title}</strong>
      {filtered && <span>{FILTERED_SCOPE}</span>}
      <span>{new Date().toLocaleString(LOCALE, { dateStyle: 'long', timeStyle: 'short' })}</span>
    </div>
  );
}

/** Las tarjetas del Resumen no tienen nada que soltar al reintentar: se vuelven a pintar. Si una falla, las demás siguen. */
const nothing = () => {};

function ResumenView({ model, full, mobile: phone, onOpen }: { model: CarteraModel; /** Sin filtros: el patrimonio y los pesos son de la cartera entera. */ full: CarteraModel; mobile: boolean; onOpen: (ticker: string) => void }) {
  const eur = useEur();
  const cards = useExtraCards();
  // En una columna, las tarjetas van en el código en el orden en que se ven: el tabulador las recorre igual.
  const printing = usePrinting();
  const narrow = useMedia('(max-width: 1050px)') || printing;
  const mobile = phone && !printing;
  // En dos, el reparto va en la de la izquierda si no están los pesos, que la llenan: si no, quedaba un hueco.
  const mixLeft = !narrow && !cards.targets;
  const years = useMemo(() => yearTotals(model.ledger), [model.ledger]);
  const [openYear, setOpenYear] = useState<number | null>(null);
  const others = years.some((y) => Math.abs(y.otherEur) >= 0.005);
  const max = Math.max(1, ...years.map((y) => Math.abs(y.totalEur)));
  const s = model.valuation.summary;
  const mix = useMovable(<SectionBoundary label="el reparto" onReset={nothing}><PortfolioMix model={model} onOpen={onOpen} /></SectionBoundary>);
  const charts = useMovable(<SectionBoundary label="la evolución" onReset={nothing}><PortfolioCharts model={model} full={full} /></SectionBoundary>);

  return (
    <div className="portfolio-overview">
      <div className="portfolio-ledger">
        <Totals model={model} mobile={mobile} />
        {narrow && charts.slot}
        {mobile && <Breakdown model={model} className="pcard portfolio-breakdown" />}
        {cards.wealth && (
          <SectionBoundary label="el patrimonio" onReset={WealthCard.retry}><Suspense fallback={<CardLoading />}><WealthCard model={full} /></Suspense></SectionBoundary>
        )}
        {cards.targets && (
          <SectionBoundary label="los pesos objetivo" onReset={TargetsCard.retry}><Suspense fallback={<CardLoading />}><TargetsCard model={full} withCash={cards.wealth} /></Suspense></SectionBoundary>
        )}
        {mixLeft && mix.slot}
      </div>
      <div className="portfolio-analytics">
        {!narrow && charts.slot}
        {!narrow && !mixLeft && mix.slot}
        <section className="pcard portfolio-annual" aria-labelledby="annual-results-title">
          <div className="pcard__head">
            <h2 id="annual-results-title">Ventas y cobros por año</h2>
            <InfoTip label="Qué incluye: ventas y cobros por año">Lo ya realizado: ganancias en ventas y cobros netos (sin comisiones ni retención en origen; en Dividendos van en bruto). No incluye la variación del latente.</InfoTip>
          </div>
          <div className="table-wrap" role="region" aria-label="Detalle anual de ventas y cobros" tabIndex={0}>
            <table className="wl-table cartera-table">
              <thead>
                <tr>
                  <th scope="col">Año</th>
                  <th scope="col" className="al-right">Ganancia en ventas</th>
                  <th scope="col" className="al-right">Dividendos</th>
                  {others && <th scope="col" className="al-right">Otros cobros</th>}
                  <th scope="col" className="al-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {years.length === 0 && <tr><td colSpan={5} className="muted">Todavía no hay ventas ni cobros registrados.</td></tr>}
                {years.map((y) => (
                  <tr key={y.year} className="row--click" onClick={() => setOpenYear(y.year)}>
                    <td className="num">
                      <button type="button" className="year-btn" aria-label={`Resumen de ${y.year}`}>{y.year}<Icon name="chevron" size={14} /></button>
                    </td>
                    <td className={`al-right num delta ${signed(y.realizedEur)}`}>{eur(y.realizedEur)}</td>
                    <td className="al-right num">{eur(y.dividendsEur)}</td>
                    {others && <td className="al-right num">{eur(y.otherEur)}</td>}
                    <td className="al-right">
                      <span className="databar">
                        <span className={`databar__fill${y.totalEur < 0 ? ' databar__fill--neg' : ''}`} style={{ width: `${(Math.abs(y.totalEur) / max) * 100}%` }} aria-hidden />
                        <span className={`databar__text num delta ${signed(y.totalEur)}`}>{eur(y.totalEur)}</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
              {years.length > 0 && <tfoot><tr>
                <th scope="row">Total</th>
                <td className={`al-right num delta ${signed(s.realizedEur)}`}>{eur(s.realizedEur)}</td>
                <td className="al-right num">{eur(s.dividendsEur)}</td>
                {others && <td className="al-right num">{eur(s.otherIncomeEur)}</td>}
                <td className={`al-right num delta ${signed(s.realizedEur + s.incomeEur)}`}>{eur(s.realizedEur + s.incomeEur)}</td>
              </tr></tfoot>}
            </table>
          </div>
        </section>
        {narrow && mix.slot}
        <details className="pcard portfolio-lifetime">
          <summary><h2>Desde el principio</h2><Icon name="chevron" /></summary>
          <table className="renta-summary">
            <tbody>
              <tr>
                <th scope="row">Compras acumuladas</th>
                <td className="al-right num">{eur(s.boughtEur)}</td>
              </tr>
              <tr>
                <th scope="row">Coste de lo que tienes</th>
                <td className="al-right num">{money(model.ledger.tickers.reduce((sum, t) => sum + t.costEur, model.ledger.inTransitCostEur), 'EUR', 2)}</td>
              </tr>
              <tr>
                <th scope="row">Operaciones</th>
                <td className="al-right num">{model.view.operations.length}</td>
              </tr>
            </tbody>
          </table>
        </details>
      </div>
      {charts.content}
      {mix.content}
      {openYear != null && (
        <SectionBoundary label="el resumen del año" asToast onReset={() => { YearDialog.retry(); setOpenYear(null); }}>
          <Suspense fallback={null}><YearDialog model={model} year={openYear} filtered={model !== full} onClose={() => setOpenYear(null)} /></Suspense>
        </SectionBoundary>
      )}
    </div>
  );
}

interface Props {
  model: CarteraModel | null;
  isPending: boolean;
  error: Error | null;
  onRetry?: () => void;
  /** Alta que llega desde fuera («Lo he comprado» en la lista de vigilancia). */
  draft?: OperationDraft | null;
  onDraftUsed?: () => void;
  /** Ir a un valor en Vigilar o elegir en qué lista ponerlo. */
  onWatch?: (value: PreviewPick, item: Item | undefined) => void;
  /** Se ha apuntado una operación nueva (para poner al día los precios y la orden de ese valor en Vigilar). */
  onOperationUndone?: (op: OperationInput) => void;
  onOperationSaved?: (op: OperationInput, symbol: string | null, currency: string, quoteCurrency: string | null) => void;
}

const NARROW = '(max-width: 1023px)';
const FILTERS_KEY = 'cartera.filtros';
const NO_FILTERS: { type: TypeFilter; currency: string } = { type: 'all', currency: 'all' };
const isSavedFilters = (v: unknown) => typeof v === 'object' && v != null && !Array.isArray(v);
/** Sin tildes ni mayúsculas, para buscar «telefonica» y encontrar «Telefónica». */
const norm = fold;

/** Cartera real a partir del registro de operaciones (FIFO), con resumen, cerradas, registro y Renta. */

const SEARCH_HINT: Partial<Record<string, string>> = {
  exposicion: 'Buscar empresa, ticker o ISIN',
  registro: 'Buscar ticker, nombre o nota',
};

export function CarteraPage({ model: full, isPending, error, onRetry, draft, onDraftUsed, onWatch, onOperationSaved, onOperationUndone }: Props) {
  // Filtros de tipo y divisa: valen para todas las pestañas menos Renta (se declara todo) y se recuerdan.
  const [savedFilters, setFilters] = useAccountPref<{ type: TypeFilter; currency: string }>(FILTERS_KEY, NO_FILTERS, isSavedFilters);
  const filters = useMemo(() => ({ ...NO_FILTERS, ...savedFilters }), [savedFilters]);
  // Pulsar la etiqueta de divisa o tipo de una fila filtra por ella; pulsarla otra vez quita el filtro.
  const onTag = (tag: CarteraTag) => setFilters((f) => ({ ...f, [tag.kind]: f[tag.kind] === tag.value ? 'all' : tag.value }));
  const tagged = useMemo(() => {
    const used = new Set(full?.view.operations.map((o) => o.ticker));
    return (full?.view.instruments ?? []).filter((i) => used.has(i.ticker)).map((i) => {
      const quote = i.symbol ? full!.view.quotes[i.symbol] : undefined;
      const text = norm([i.name, i.ticker, i.symbol, i.isin].filter(Boolean).join(' '));
      return { ticker: i.ticker, kind: instrumentKind(i, quote?.quoteType), currency: quote?.currency ?? i.currency, text };
    });
  }, [full]);
  const currencies = useMemo(() => [...new Set(tagged.map((t) => t.currency))].sort(), [tagged]);
  const filtered = filters.type !== 'all' || filters.currency !== 'all';
  // La pestaña va en la URL (/cartera, /cartera/registro…): se puede enlazar y «Atrás» vuelve a la anterior.
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const go = useGo();
  const parsed = parseRoute(pathname);
  const tab: Tab = parsed?.page === 'cartera' ? parsed.tab : 'resumen';
  const setTab = useCallback((next: Tab) => { if (next !== tab) go(carteraPath(next)); }, [go, tab]);
  useEffect(() => localStorage.setItem(LS_CARTERA_TAB, tab), [tab]);
  /** Buscador común a todas las pestañas, siempre en el mismo sitio. En «En cartera» y «Cerradas» filtra los valores; Exposición y Registro lo aplican a sus filas. */
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  /** Hueco al final de la barra de filtros donde cada pestaña pone los suyos. */
  const [filterSlot, setFilterSlot] = useState<HTMLElement | null>(null);
  // Móvil: los filtros van en un diálogo, como en las listas, para que los datos empiecen arriba.
  const mobile = useMedia(MOBILE);
  const narrow = useMedia(NARROW) || mobile;
  /** Hueco de la barra para el «⋯» del Registro (en el móvil va junto al recuento). */
  const [menuSlot, setMenuSlot] = useState<HTMLElement | null>(null);
  // Las secciones se deslizan con el dedo: la abierta, siempre a la vista (también al llegar por un enlace o «Atrás»).
  const tabs = useRef<HTMLDivElement>(null);
  const loaded = !!full;
  useEffect(() => {
    const list = tabs.current;
    const on = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (list && on) list.scrollTo({ left: on.offsetLeft - (list.clientWidth - on.offsetWidth) / 2 });
  }, [tab, mobile, loaded]);
  const [showFilters, setShowFilters] = useState(false);
  // PDF del Resumen o de En cartera: la impresión del navegador («Guardar como PDF»).
  const printReport = () => window.print();
  /** Filtros propios de la pestaña (Exposición, Registro): cuántos hay puestos y cómo quitarlos. */
  const [extra, setExtra] = useState<ExtraFilters | null>(null);
  const withSearch = tab !== 'resumen' && tab !== 'dividendos';
  const searchable = tab === 'abiertas' || tab === 'cerradas';
  const typed = useDeferredValue(search);
  const q = searchable ? norm(typed.trim()) : '';
  /** Valor desplegado bajo su fila en «En cartera» y «Cerradas», como en Vigilar. */
  const [openTicker, setOpenTicker] = useState<string | null>(null);
  /** La pestaña donde está ese valor ahora: cambia al vender lo último que queda o al deshacerlo. */
  const openIn = useMemo(() => {
    const v = full?.valuation;
    return !openTicker || !v ? null : [...v.open, ...v.transit].some((r) => r.ticker === openTicker) ? 'abiertas' : v.closed.some((r) => r.ticker === openTicker) ? 'cerradas' : null;
  }, [full, openTicker]);
  // Con la ficha abierta, su fila no se va por dejar de cumplir la búsqueda o los filtros: se cerraba con lo escrito.
  const kept = openIn === tab ? openTicker : null;
  const model = useMemo(() => {
    if (!full || (!filtered && !q)) return full;
    const byTicker = new Map(tagged.map((t) => [t.ticker, t]));
    // Una posición puede juntar dos bolsas: basta con que una pase, y sale entera.
    return filterModel(full, (p) => (kept != null && p.ticker === kept) || p.members.some((m) => {
      const t = byTicker.get(m);
      return t && (filters.type === 'all' || matchesKind(t.kind, filters.type)) && (filters.currency === 'all' || t.currency === filters.currency)
        && (!q || t.text.includes(q));
    }));
  }, [full, filtered, filters, tagged, q, kept]);
  const [ticker, setTicker] = useState<string | null>(null);
  // La ficha va con su valor cuando este cambia de pestaña; al pasar de una a otra a mano, no.
  const wasIn = useRef({ openTicker, openIn });
  useEffect(() => {
    const was = wasIn.current;
    wasIn.current = { openTicker, openIn };
    if (openIn && was.openTicker === openTicker && was.openIn === tab && openIn !== tab) {
      // Con la ventana de la venta (y la de ajustar precios, si sale) ya cerrada: su vuelta atrás en el historial devolvía a esta pestaña.
      const follow = async () => {
        do await backSettled(); while (document.querySelector('dialog[open]'));
        if (openNow.current === openTicker) keepingDepth(() => void navigate(carteraPath(openIn), { replace: true }));
      };
      void follow();
    }
  }, [openTicker, openIn, tab, navigate]);
  const openNow = useRef(openTicker);
  useLayoutEffect(() => { openNow.current = openTicker; });
  // Antes de cambiar de ficha, lo que se esté editando en la abierta.
  const toggleOpen = (t: string) => void confirmLeave().then((ok) => {
    if (!ok) return;
    if (openTicker === t) return closeOpen(t);
    setOpenTicker(t);
    followFocus('.xp');
  });
  // Con teclado, el foco sigue a la ficha: entra al abrirla y vuelve al nombre al cerrarla.
  const followFocus = (to: string) => requestAnimationFrame(() => {
    const at = document.activeElement;
    if (at === document.body || !at?.isConnected || at.closest('tr')) document.querySelector<HTMLElement>(to)?.focus({ preventScroll: true });
  });
  /** Desde dónde se ha abierto la ficha de otra pestaña: al cerrarla en el móvil, el foco vuelve ahí. */
  const opener = useRef<Element | null>(null);
  /** La misma ficha desde Reparto, Dividendos, Exposición y Renta: encima en el móvil; en escritorio, en su fila de «En cartera». */
  const openFicha = (t: string) => {
    opener.current = document.activeElement;
    if (mobile) return setTicker(t);
    setSearch('');
    // Un filtro que ya deja ver ese valor se queda puesto.
    if (![...(model?.valuation.open ?? []), ...(model?.valuation.transit ?? []), ...(model?.valuation.closed ?? [])].some((r) => r.ticker === t)) setFilters(NO_FILTERS);
    setOpenTicker(t);
    go(carteraPath([...(full?.valuation.open ?? []), ...(full?.valuation.transit ?? [])].some((r) => r.ticker === t) ? 'abiertas' : 'cerradas'));
  };
  // El foco entra en ella en cuanto está puesta, también si para eso se ha cambiado de pestaña.
  useEffect(() => {
    if (!opener.current || !(ticker || openTicker)) return;
    const ficha = document.querySelector<HTMLElement>('.xp--cartera');
    if (!ficha) return;
    ficha.focus({ preventScroll: true });
    if (!ticker) opener.current = null;
  }, [ticker, openTicker, tab]);
  const closeFicha = () => {
    const from = opener.current;
    opener.current = null;
    setTicker(null);
    requestAnimationFrame(() => { if (from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true }); });
  };
  const closeOpen = (t: string) => { setOpenTicker(null); followFocus(`[data-row-key="${CSS.escape(t)}"] .name-btn`); };
  const [editing, setEditing] = useState<{ op: Operation | null; draft?: OperationDraft } | null>(null);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    if (draft) {
      setEditing({ op: null, draft });
      onDraftUsed?.();
    }
  }, [draft, onDraftUsed]);

  // Solo sin datos: con la cartera ya pintada, un refresco fallido (un despliegue, un túnel) desmontaba la pantalla
  // y el diálogo de operación a medio rellenar. La cabecera ya avisa de que los precios no se han renovado.
  if (error && !full)
    return (
      <div className="error-box" role="alert">
        No se pudo cargar la cartera. {errorText(error, 'Vuelve a intentarlo en un momento.')}{' '}
        {onRetry && <button type="button" className="btn" onClick={onRetry}>Reintentar</button>}
      </div>
    );
  if (isPending || !model || !full) return <PortfolioSkeleton />;
  const empty = full.view.operations.length === 0;
  const reviewCount = model.view.operations.filter((o) => o.needsReview).length;
  /**
   * Salto desde el carril, igual que en Vigilar: el detalle pasa a la fila elegida, la página se recoloca
   * al momento para que el detalle no se mueva y la transición solo cuenta el cambio.
   */
  const switchTo = (rows: CarteraRowBase[], from: string, to: string) => {
    const apply = () => {
      flushSync(() => setOpenTicker(to));
      const tr = document.querySelector('.xp--cartera')?.closest('tr')?.previousElementSibling;
      if (!tr) return;
      const header = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
      window.scrollBy({ top: tr.getBoundingClientRect().top - Math.max(0, header), behavior: 'instant' });
    };
    if (!document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      apply();
      return;
    }
    const root = document.documentElement;
    const at = (t: string) => rows.findIndex((r) => r.ticker === t);
    root.dataset.xpSwitch = at(to) > at(from) ? 'down' : 'up';
    document.startViewTransition(apply).finished.finally(() => delete root.dataset.xpSwitch);
  };
  /** Lo mismo en el móvil, deslizando la cabecera de la ficha. */
  const slide = (from: string) => (r: CarteraRowBase, dir: 1 | -1) => void confirmLeave().then((ok) => {
    if (!ok || openNow.current !== from) return;
    bringRow(document.querySelector(`[data-row-key="${CSS.escape(r.ticker)}"]`));
    slideTo(dir, () => flushSync(() => setOpenTicker(r.ticker)));
  });
  const expand = (t: string, rows: CarteraRowBase[]) =>
    t === openTicker ? (
      <HoldingExpanded
        model={full}
        ticker={t}
        near={neighboursOf(rows, rows.findIndex((r) => r.ticker === t), slide(t))}
        rail={rows.length > 1 ? (
          <TickerRail
            label="Otros valores de la tabla"
            items={rows.map((r) => ({
              id: r.ticker,
              ticker: r.ticker,
              name: r.name,
              isin: r.instrument?.isin ?? r.quote?.isin ?? null,
              price: r.price ?? r.quote?.price ?? null,
              currency: r.currency,
              changePct: r.changePct ?? r.quote?.changePct ?? null,
            }))}
            currentId={t}
            onPick={(id) => void confirmLeave().then((ok) => { if (ok) switchTo(rows, t, String(id)); })}
          />
        ) : undefined}
        onClose={() => closeOpen(t)}
        onWatch={onWatch}
        onEditOperation={(op) => setEditing({ op })}
        onAddOperation={(draft) => setEditing({ op: null, draft })}
      />
    ) : null;

  const printable = model.view.operations.length > 0 && (tab === 'resumen' || (tab === 'abiertas' && heldCount(model.valuation) > 0));
  const activeFilters = Number(filters.type !== 'all') + Number(filters.currency !== 'all') + (extra?.count ?? 0);
  const clearFilters = () => {
    setFilters({ type: 'all', currency: 'all' });
    extra?.clear();
  };
  // En el móvil y la tableta, una lupa en la barra de pestañas: el campo solo sale al pulsarla y las pestañas caben.
  const foldSearch = narrow && !empty && withSearch && tab !== 'renta';
  const searchOpen = searching || !!search;
  const searchBox = (
    <input
      autoFocus={foldSearch && searching}
      type="search"
      className="search"
      placeholder={narrow ? SEARCH_HINT[tab] ?? 'Buscar valor, ticker o ISIN' : 'Buscar'}
      aria-label="Buscar"
      value={search}
      onChange={(e) => setSearch(e.target.value)}
    />
  );
  const tagFilters = (
    <TagFilters
      type={filters.type}
      onType={(type) => setFilters((f) => ({ ...f, type }))}
      currency={filters.currency}
      currencies={currencies}
      onCurrency={(currency) => setFilters((f) => ({ ...f, currency }))}
      names={{ ...DEFAULT_TAG_NAMES, equity: 'Acciones', etf: 'ETF' }}
    />
  );

  return (
    <div className="cartera">
      <div className="toolbar cartera-toolbar no-print">
        <div ref={tabs} className="segmented cartera-tabs" role="tablist" aria-label="Secciones de la cartera" onKeyDown={tabListKeys}>
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`cartera-tab-${t.id}`}
              aria-controls="cartera-panel"
              tabIndex={tab === t.id ? 0 : -1}
              className={tab === t.id ? 'on' : ''}
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
            >
              {t.label}
              {t.id === 'abiertas' && <span className="count">{heldCount(model.valuation)}</span>}
              {/* Sin posiciones cerradas no hay número: un «0» junto a la pestaña parece un dato que falta. */}
              {t.id === 'cerradas' && model.valuation.closed.length > 0 && <span className="count">{model.valuation.closed.length}</span>}
              {t.id === 'registro' && reviewCount > 0 && (
                <span className="count count--warn" title={`${reviewCount} operaciones marcadas para revisar`}>
                  {reviewCount} por revisar
                </span>
              )}
            </button>
          ))}
        </div>
        <span className="spacer" />
        {!narrow && !empty && withSearch && tab !== 'renta' && searchBox}
        {foldSearch && !searchOpen && (
          <button type="button" className="btn btn--icon tool-btn" onClick={() => setSearching(true)} aria-label="Buscar en la cartera" title="Buscar en la cartera">
            <Icon name="search" size={20} />
          </button>
        )}
        {!empty && tab !== 'renta' && (
          <button type="button" className="btn btn--icon tool-btn cartera-filter-btn" onClick={() => setShowFilters(true)}
            aria-label={activeFilters > 0 ? `Filtros (${activeFilters})` : 'Filtros'} title="Filtros">
            <Icon name="sliders" size={20} />
            {activeFilters > 0 && <span className="count" aria-hidden>{activeFilters}</span>}
          </button>
        )}
        {!mobile && printable && <MoreMenu actions={[{ label: 'Guardar como PDF', onClick: printReport }]} />}
        {!mobile && !empty && tab === 'registro' && <span className="cartera-toolbar__menu" ref={setMenuSlot} />}
        {!empty && (
          <button type="button" className={`btn btn--primary cartera-add${narrow ? ' btn--icon tool-btn' : ''}`} data-tour="operation" data-add-primary aria-label="Añadir operación" title={narrow ? 'Añadir operación' : undefined} onClick={() => setEditing({ op: null })}>
            {narrow ? <Icon name="plus" size={20} /> : 'Añadir operación'}
          </button>
        )}
      </div>

      {!empty && tab !== 'renta' && (
        <>
          {foldSearch && searchOpen && (
            <div className="cartera-filters no-print">
              {searchBox}
              <button type="button" className="btn btn--icon tool-btn" onClick={() => { setSearch(''); setSearching(false); }} aria-label="Cerrar la búsqueda" title="Cerrar la búsqueda">
                <Icon name="close" size={20} />
              </button>
            </div>
          )}
          {showFilters && (
            <Dialog title="Filtros" className="watchlist-filter-dialog cartera-filter-dialog" onClose={() => setShowFilters(false)} footer={(
              <>
                <button type="button" className="btn" onClick={clearFilters} disabled={!activeFilters}>Limpiar</button>
                <button type="button" className="btn btn--primary" onClick={() => setShowFilters(false)}>Listo</button>
              </>
            )}>
              {tagFilters}
              <div className="cartera-filters__extra" ref={setFilterSlot} />
            </Dialog>
          )}
        </>
      )}
      {full.ledger.issues.length > 0 && (
        <div className="error-box">
          El registro no cuadra:{' '}
          {full.ledger.issues
            .slice(0, 3)
            .map((i) => `${i.ticker} ${shortDate(i.date)}: ${privateText(i.message)}`)
            .join(' · ')}
        </div>
      )}
      {!empty && <SplitNotice model={full} onApply={(draft) => setEditing({ op: null, draft })} />}
      {/* En «En cartera» ya tiene su fila. */}
      {full.ledger.inTransitEur > 0 && tab !== 'abiertas' && <p className="muted">
        Hay {money(full.ledger.inTransitEur, 'EUR', 2)} en traspasos pendientes de entrada. Este importe está incluido en el valor de la cartera.
      </p>}

      <PrintHead tab={tab} filtered={tab !== 'renta' && (model !== full || !!extra?.count || (withSearch && !!search.trim()))} />
      <div role="tabpanel" id="cartera-panel" aria-labelledby={`cartera-tab-${tab}`}>
      {empty ? (
        <div className="empty">
          <p className="empty__title">Todavía no hay operaciones</p>
          <div className="empty__actions">
            <button type="button" className="btn btn--primary" onClick={() => setImporting(true)}>
              Importar operaciones
            </button>
            <button type="button" className="btn" data-tour="operation" data-add-primary onClick={() => setEditing({ op: null })}>
              Añadir operación
            </button>
          </div>
        </div>
      ) : (filtered || q) && tab !== 'renta' && model.view.operations.length === 0 ? (
        <NoMatch search={q ? search : ''} onClear={() => { setSearch(''); setSearching(false); setFilters(NO_FILTERS); }} />
      ) : (
        <>
          {tab === 'resumen' && <ResumenView model={model} full={full} mobile={mobile} onOpen={openFicha} />}
          {tab === 'abiertas' && <HoldingsView model={model} onOpen={toggleOpen} onTag={onTag} expanded={expand} />}
          {tab === 'exposicion' && <ExposureView model={model} onOpen={openFicha} mobile={mobile} search={typed} filterSlot={filterSlot} onFilters={setExtra} />}
          {tab === 'dividendos' && <DividendsView model={model} full={full} editing={!!editing} onOpen={openFicha} onApply={(draft) => setEditing({ op: null, draft })} />}
          {tab === 'cerradas' && <ClosedView model={model} onOpen={toggleOpen} onTag={onTag} expanded={expand} />}
          {tab === 'registro' && <RegistroView model={model} search={typed} filterSlot={filterSlot} menuSlot={menuSlot} mobile={mobile} onFilters={setExtra} onImport={() => setImporting(true)} onEdit={(op) => setEditing({ op })} />}
          {tab === 'renta' && <RentaView model={full} onOpen={openFicha} />}
        </>
      )}
      {mobile && printable && (
        <button type="button" className="btn cartera-print no-print" onClick={printReport}>Guardar como PDF</button>
      )}
      <p className="print-only print-legal">
        Informe generado por Portfolio Tracker con fines informativos. Los precios pueden ir retrasados (unos 15 min en
        las bolsas europeas) y los importes en euros usan el cambio del momento. No es asesoramiento financiero ni un
        documento fiscal.
      </p>
      </div>

      {ticker && mobile && (
        <div className="row-expand">
          <HoldingExpanded model={full} ticker={ticker} onClose={closeFicha} onWatch={onWatch}
            onEditOperation={(op) => setEditing({ op })} onAddOperation={(draft) => setEditing({ op: null, draft })} />
        </div>
      )}
      {editing && (
        <OperationDialog
          key={editing.op?.id ?? 'nueva'}
          operation={editing.op}
          draft={editing.draft}
          {...operationContext(full)}
          onClose={() => setEditing(null)}
          onRepeat={(draft) => setEditing({ op: null, draft })}
          onCreated={onOperationSaved}
          onUndone={onOperationUndone}
        />
      )}
      {importing && (
        <Suspense fallback={null}>
          <CarteraImportDialog view={full.view} onClose={() => setImporting(false)} />
        </Suspense>
      )}
    </div>
  );
}

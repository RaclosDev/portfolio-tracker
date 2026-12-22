import { DEFAULT_TAG_NAMES, instrumentKind, type CarteraRowBase, type Item, type Operation, type OperationInput } from '@/shared';
import type { PreviewPick } from '../search/SymbolPreview.tsx';
import { LOCALE } from '../../lib/locale.ts';
import { fold } from '../../lib/fold.ts';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { flushSync } from 'react-dom';
import { money, pct } from '../../lib/format.ts';
import { useAccountPref } from '../../lib/accountPrefs.ts';
import { anyQuoteToday } from '../../components/QuoteAge.tsx';
import { errorText } from '../../components/feedback.tsx';
import { confirmLeave } from '../../components/unsaved.ts';
import { tabListKeys } from '../../lib/tabs.ts';
import { PortfolioCharts, PortfolioMix } from './PortfolioCharts.tsx';
import { ExposureView } from './ExposureView.tsx';
import { TargetsCard } from './TargetsCard.tsx';
import { WealthCard } from './WealthCard.tsx';
import { DividendsView } from './DividendsView.tsx';
import { ClosedView, HoldingsView, type CarteraTag } from './HoldingsView.tsx';
import { buildModel, signed, type CarteraModel } from './model.ts';
import { TagFilters, type TypeFilter } from '../watchlist/TagFilters.tsx';
import { OperationDialog, type OperationDraft } from './OperationDialog.tsx';
import { RegistroView } from './RegistroView.tsx';
import { RentaView } from './RentaView.tsx';
import { TickerDialog } from './TickerDialog.tsx';
import { mainBroker } from '../items/boughtDraft.ts';
import { HoldingExpanded } from './HoldingExpanded.tsx';
import { TickerRail } from '../watchlist/TickerRail.tsx';
import { PortfolioSkeleton } from '../../components/Skeleton.tsx';
import { Icon } from '../../components/Icon.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { MOBILE, useMedia } from '../../lib/useMedia.ts';
import type { ExtraFilters } from './extraFilters.ts';
import { InfoTip } from '../../components/HoverInfo.tsx';
import { CARTERA_TAB_LABELS, CARTERA_TABS, carteraPath, LS_CARTERA_TAB, parseRoute, type CarteraTab } from '../../routes.ts';

const CarteraImportDialog = lazy(() => import('./CarteraImportDialog.tsx').then((m) => ({ default: m.CarteraImportDialog })));

type Tab = CarteraTab;
const TABS: { id: Tab; label: string }[] = CARTERA_TABS.map((id) => ({ id, label: CARTERA_TAB_LABELS[id] }));

function Figure({ label, value, sub, delta, title }: { label: string; value: string; sub?: string; delta?: number | null; title?: string }) {
  return (
    <div className="hl-cell" title={title}>
      <p className="hl-label">{label}</p>
      <p className={`hl-figure num${delta !== undefined ? ` delta ${signed(delta)}` : ''}`}>
        {value} {sub && <small>{sub}</small>}
      </p>
    </div>
  );
}

/** De dónde sale la ganancia: junto a los totales y, en el móvil, en su propia tarjeta bajo la evolución. */
function Breakdown({ model, className = '' }: { model: CarteraModel; className?: string }) {
  const s = model.valuation.summary;
  const complete = s.missing.length === 0;
  return (
    <section className={`cartera-breakdown ${className}`} aria-label="Desglose del resultado">
      <h2>De dónde sale la ganancia total</h2>
      <div className="highlights">
        <Figure label="Latente" value={money(complete ? s.unrealizedEur : null, 'EUR', 2)} sub={pct(complete && s.costEur ? s.unrealizedEur / s.costEur : null)} delta={s.unrealizedEur} title="Ganancia o pérdida de las acciones que sigues teniendo" />
        <Figure label="Ventas" value={money(s.realizedEur, 'EUR', 2)} delta={s.realizedEur} title="Importe de las ventas menos el coste FIFO de las acciones vendidas" />
        <Figure label="Cobros" value={money(s.incomeEur, 'EUR', 2)} title="Dividendos y primas (bruto − comisiones − retención en origen)" />
      </div>
    </section>
  );
}

function Totals({ model, mobile }: { model: CarteraModel; mobile: boolean }) {
  const s = model.valuation.summary;
  const complete = s.missing.length === 0;
  return (
    <div className="pcard portfolio-summary">
    <section className="highlights cartera-totals" aria-label="Resumen de la cartera">
      <Figure label="Valor actual en acciones" value={money(complete ? s.valueEur : null, 'EUR', 2)} title="Posiciones abiertas a precio de mercado. No incluye saldo en efectivo" />
      <Figure label={anyQuoteToday(model.valuation.open.map((r) => r.quote)) ? 'Variación de hoy' : 'Última sesión'} value={money(complete ? s.dayChangeEur : null, 'EUR', 2)} sub={pct(complete ? s.dayChangePct : null, 2)} delta={s.dayChangeEur}
        title="Variación de precio de las acciones que tienes ahora, al cambio actual. No es el resultado diario de la cuenta ni incluye ventas o cobros de hoy" />
      <Figure
        label="Ganancia total · desde el inicio"
        value={money(complete ? s.totalEur : null, 'EUR', 2)}
        delta={s.totalEur}
        title="Resultado económico acumulado: latente + ganancias en ventas + cobros"
      />
      {s.flowDays != null && s.flowDays < 365 && s.xirr != null ? (
        // Con menos de un año no se anualiza (norma de presentación de rentabilidades): se enseña la del periodo.
        <Figure label="Rentabilidad (TIR) · desde el inicio" value={pct((1 + s.xirr) ** (s.flowDays / 365) - 1, 2)} sub="sin anualizar" delta={s.xirr}
          title="Rentabilidad del dinero invertido según las fechas de compras, ventas y cobros, y el valor actual. Con menos de un año de historia no se anualiza" />
      ) : (
        <Figure label="TIR anual · desde el inicio" value={pct(s.xirr, 2)} delta={s.xirr} title="Rentabilidad anualizada del dinero invertido según las fechas de compras, ventas y cobros, y el valor actual de las acciones" />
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

function ResumenView({ model, full, mobile }: { model: CarteraModel; /** Sin filtros: el patrimonio y los pesos son de la cartera entera. */ full: CarteraModel; mobile: boolean }) {
  const { open } = model.valuation;
  const byBroker = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of open) {
      if (r.valueEur == null || r.ledger.shares <= 0) continue;
      const per = r.valueEur / r.ledger.shares;
      for (const [b, n] of Object.entries(r.ledger.sharesByBroker)) if (n > 0) m.set(b, (m.get(b) ?? 0) + n * per);
    }
    return [...m].map(([label, value]) => ({ label, value }));
  }, [open]);
  const years = useMemo(() => {
    const m = new Map<number, { realized: number; dividends: number; other: number }>();
    const get = (y: number) => m.get(y) ?? (m.set(y, { realized: 0, dividends: 0, other: 0 }), m.get(y)!);
    for (const s of model.ledger.sales) get(s.year).realized += s.gainEur;
    for (const i of model.ledger.income) {
      if (i.type === 'dividend' || i.type === 'attendance_premium') get(i.year).dividends += i.econEur;
      else get(i.year).other += i.econEur;
    }
    return [...m].sort((a, b) => b[0] - a[0]);
  }, [model.ledger]);
  const max = Math.max(1, ...years.map(([, v]) => Math.abs(v.realized + v.dividends + v.other)));
  const s = model.valuation.summary;

  return (
    <div className="portfolio-overview">
      <div className="portfolio-ledger">
        <Totals model={model} mobile={mobile} />
        {mobile && <Breakdown model={model} className="pcard portfolio-breakdown" />}
        <WealthCard model={full} />
        <TargetsCard model={full} />
        <section className="pcard portfolio-annual" aria-labelledby="annual-results-title">
          <div className="pcard__head">
            <h2 id="annual-results-title">Ventas y cobros por año</h2>
            <InfoTip label="Qué incluye: ventas y cobros por año">Lo ya realizado: ganancias en ventas y cobros. No incluye la variación del latente.</InfoTip>
          </div>
          <div className="table-wrap" role="region" aria-label="Detalle anual de ventas y cobros" tabIndex={0}>
            <table className="wl-table cartera-table">
              <thead>
                <tr>
                  <th scope="col">Año</th>
                  <th scope="col" className="al-right">Ganancia en ventas</th>
                  <th scope="col" className="al-right">Dividendos</th>
                  <th scope="col" className="al-right">Otros cobros</th>
                  <th scope="col" className="al-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {years.length === 0 && <tr><td colSpan={5} className="muted">Todavía no hay ventas ni cobros registrados.</td></tr>}
                {years.map(([y, v]) => {
                  const total = v.realized + v.dividends + v.other;
                  return (
                    <tr key={y}>
                      <td className="num">{y}</td>
                      <td className={`al-right num delta ${signed(v.realized)}`}>{money(v.realized, 'EUR', 2)}</td>
                      <td className="al-right num">{money(v.dividends, 'EUR', 2)}</td>
                      <td className="al-right num">{money(v.other, 'EUR', 2)}</td>
                      <td className="al-right">
                        <span className="databar">
                          <span
                            className={`databar__fill${total < 0 ? ' databar__fill--neg' : ''}`}
                            style={{ width: `${(Math.abs(total) / max) * 100}%` }}
                            aria-hidden
                          />
                          <span className={`databar__text num delta ${signed(total)}`}>{money(total, 'EUR', 2)}</span>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              {years.length > 0 && <tfoot><tr>
                <th scope="row">Total</th>
                <td className={`al-right num delta ${signed(s.realizedEur)}`}>{money(s.realizedEur, 'EUR', 2)}</td>
                <td className="al-right num">{money(s.dividendsEur, 'EUR', 2)}</td>
                <td className="al-right num">{money(s.otherIncomeEur, 'EUR', 2)}</td>
                <td className={`al-right num delta ${signed(s.realizedEur + s.incomeEur)}`}>{money(s.realizedEur + s.incomeEur, 'EUR', 2)}</td>
              </tr></tfoot>}
            </table>
          </div>
        </section>
      </div>
      <div className="portfolio-analytics">
        <PortfolioCharts model={model} />
        <PortfolioMix model={model} byBroker={byBroker} />
        <section className="pcard portfolio-lifetime" aria-labelledby="lifetime-title">
          <div className="pcard__head">
            <h2 id="lifetime-title">Desde el principio</h2>
          </div>
          <table className="renta-summary">
            <tbody>
              <tr>
                <th scope="row">Compras acumuladas</th>
                <td className="al-right num">{money(s.boughtEur, 'EUR', 2)}</td>
              </tr>
              <tr>
                <th scope="row">Coste de lo que tienes</th>
                <td className="al-right num">{money(model.ledger.tickers.reduce((sum, t) => sum + t.costEur, 0), 'EUR', 2)}</td>
              </tr>
              <tr>
                <th scope="row">Dividendos</th>
                <td className="al-right num">{money(s.dividendsEur, 'EUR', 2)}</td>
              </tr>
              <tr>
                <th scope="row">Primas y derechos</th>
                <td className="al-right num">{money(s.otherIncomeEur, 'EUR', 2)}</td>
              </tr>
              <tr>
                <th scope="row">Valores en cartera / cerrados</th>
                <td className="al-right num">
                  {model.valuation.open.length} / {model.valuation.closed.length}
                </td>
              </tr>
              <tr>
                <th scope="row">Operaciones</th>
                <td className="al-right num">{model.view.operations.length}</td>
              </tr>
            </tbody>
          </table>
        </section>
      </div>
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
  onOperationSaved?: (op: OperationInput, symbol: string | null, currency: string, quoteCurrency: string | null) => void;
}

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

export function CarteraPage({ model: full, isPending, error, onRetry, draft, onDraftUsed, onWatch, onOperationSaved }: Props) {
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
  const parsed = parseRoute(pathname);
  const tab: Tab = parsed?.page === 'cartera' ? parsed.tab : 'resumen';
  const setTab = useCallback((next: Tab) => { if (next !== tab) navigate(carteraPath(next)); }, [navigate, tab]);
  useEffect(() => localStorage.setItem(LS_CARTERA_TAB, tab), [tab]);
  /** Buscador común a todas las pestañas, siempre en el mismo sitio. En «En cartera» y «Cerradas» filtra los valores; Exposición y Registro lo aplican a sus filas. */
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  /** Hueco al final de la barra de filtros donde cada pestaña pone los suyos. */
  const [filterSlot, setFilterSlot] = useState<HTMLElement | null>(null);
  // Móvil: los filtros van en un diálogo, como en las listas, para que los datos empiecen arriba.
  const mobile = useMedia(MOBILE);
  // Las secciones se deslizan con el dedo: la abierta, siempre a la vista (también al llegar por un enlace o «Atrás»).
  const tabs = useRef<HTMLDivElement>(null);
  const loaded = !!full;
  useEffect(() => {
    const list = tabs.current;
    const on = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (list && on) list.scrollTo({ left: on.offsetLeft - (list.clientWidth - on.offsetWidth) / 2 });
  }, [tab, mobile, loaded]);
  const [showFilters, setShowFilters] = useState(false);
  // PDF del Resumen o de En cartera: la impresión del navegador («Guardar como PDF»), con la fecha del momento.
  const [printedAt, setPrintedAt] = useState(() => new Date());
  const printReport = () => {
    flushSync(() => setPrintedAt(new Date()));
    window.print();
  };
  /** Filtros propios de la pestaña (Exposición, Registro): cuántos hay puestos y cómo quitarlos. */
  const [extra, setExtra] = useState<ExtraFilters | null>(null);
  const withSearch = tab !== 'resumen' && tab !== 'dividendos';
  const searchable = tab === 'abiertas' || tab === 'cerradas';
  const q = searchable ? norm(search.trim()) : '';
  const model = useMemo(() => {
    if (!full || (!filtered && !q)) return full;
    const keep = new Set(
      tagged
        .filter((t) => (filters.type === 'all' || t.kind === filters.type) && (filters.currency === 'all' || t.currency === filters.currency))
        .filter((t) => !q || t.text.includes(q))
        .map((t) => t.ticker),
    );
    const m = buildModel({ ...full.view, operations: full.view.operations.filter((o) => keep.has(o.ticker)) });
    // Con un filtro, el % de cada valor sigue siendo sobre la cartera entera: si no, al ver solo USD Microsoft
    // pasaba del 9,3 % al 20,5 %, un peso que no tiene.
    const weights = new Map(full.valuation.open.map((r) => [r.ticker, r.weight]));
    return { ...m, valuation: { ...m.valuation, open: m.valuation.open.map((r) => ({ ...r, weight: weights.get(r.ticker) ?? r.weight })) } };
  }, [full, filtered, filters, tagged, q]);
  const [ticker, setTicker] = useState<string | null>(null);
  /** Valor desplegado bajo su fila en «En cartera» y «Cerradas», como en Vigilar. */
  const [openTicker, setOpenTicker] = useState<string | null>(null);
  // Antes de cambiar de ficha, lo que se esté editando en la abierta.
  const toggleOpen = (t: string) => void confirmLeave().then((ok) => { if (ok) setOpenTicker((cur) => (cur === t ? null : t)); });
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
  const expand = (t: string, rows: CarteraRowBase[]) =>
    t === openTicker ? (
      <HoldingExpanded
        model={full}
        ticker={t}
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
        onClose={() => setOpenTicker(null)}
        onWatch={onWatch}
        onEditOperation={(op) => setEditing({ op })}
        onAddOperation={(draft) => setEditing({ op: null, draft })}
      />
    ) : null;

  const printable = !empty && (tab === 'resumen' || tab === 'abiertas');
  const activeFilters = Number(filters.type !== 'all') + Number(filters.currency !== 'all') + (extra?.count ?? 0);
  const clearFilters = () => {
    setFilters({ type: 'all', currency: 'all' });
    extra?.clear();
  };
  // «En cartera» lleva la lupa junto a Latente, Hoy y Total, como la lista de Vigilar: una línea menos sobre los datos.
  const foldSearch = mobile && tab === 'abiertas';
  const searchOpen = searching || !!search;
  const searchBox = (
    <input
      autoFocus={foldSearch && searching}
      type="search"
      className="search"
      placeholder={SEARCH_HINT[tab] ?? 'Buscar valor, ticker o ISIN'}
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
              {t.id === 'abiertas' && <span className="count">{model.valuation.open.length}</span>}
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
        {mobile && !empty && tab !== 'renta' && (
          <button type="button" className="btn btn--icon cartera-filter-btn" onClick={() => setShowFilters(true)}
            aria-label={activeFilters > 0 ? `Filtros (${activeFilters})` : 'Filtros'} title="Filtros">
            <Icon name="sliders" size={20} />
            {activeFilters > 0 && <span className="count" aria-hidden>{activeFilters}</span>}
          </button>
        )}
        {!empty && tab !== 'renta' && (
          <button type="button" className="btn btn--primary cartera-add" data-tour="operation" data-add-primary aria-label="Añadir operación" onClick={() => setEditing({ op: null })}>
            Añadir operación
          </button>
        )}
        {!mobile && printable && (
          <button type="button" className="btn no-print" onClick={printReport} title="Guardar como PDF o imprimir, con la fecha y el aviso legal">
            PDF
          </button>
        )}
      </div>

      {!empty && tab !== 'renta' && (mobile ? (
        <>
          {withSearch && (!foldSearch || searchOpen) && (
            <div className="cartera-filters no-print">
              {searchBox}
              {foldSearch && (
                <button type="button" className="btn btn--icon tool-btn" onClick={() => { setSearch(''); setSearching(false); }} aria-label="Cerrar la búsqueda" title="Cerrar la búsqueda">
                  <Icon name="close" size={20} />
                </button>
              )}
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
      ) : (
        <div className="cartera-filters no-print">
          {withSearch && searchBox}
          {tagFilters}
          {filtered && (
            <button type="button" className="btn btn--ghost" onClick={() => setFilters({ type: 'all', currency: 'all' })}>
              Quitar filtros
            </button>
          )}
          <div className="cartera-filters__extra" ref={setFilterSlot} />
        </div>
      ))}
      {full.ledger.issues.length > 0 && (
        <div className="error-box">
          El registro no cuadra:{' '}
          {full.ledger.issues
            .slice(0, 3)
            .map((i) => `${i.ticker} ${i.date}: ${i.message}`)
            .join(' · ')}
        </div>
      )}
      {full.ledger.inTransitEur > 0 && <p className="muted">
        Hay {money(full.ledger.inTransitEur, 'EUR', 2)} en traspasos pendientes de entrada. Este importe está incluido en el valor de la cartera.
      </p>}

      {/* Solo en el PDF: qué es, de cuándo y el aviso legal. */}
      <div className="print-only print-head">
        <strong>Portfolio Tracker · {tab === 'abiertas' ? 'Posiciones en cartera' : 'Resumen de la cartera'}</strong>
        <span>{printedAt.toLocaleString(LOCALE, { dateStyle: 'long', timeStyle: 'short' })}</span>
      </div>
      <div role="tabpanel" id="cartera-panel" aria-labelledby={`cartera-tab-${tab}`}>
      {empty ? (
        <div className="empty">
          <p>Todavía no hay operaciones. Importa un Excel o CSV de tu bróker o añade la primera compra.</p>
          <div className="row-actions" style={{ justifyContent: 'center' }}>
            <button type="button" className="btn btn--primary" onClick={() => setImporting(true)}>
              Importar operaciones
            </button>
            <button type="button" className="btn" data-tour="operation" onClick={() => setEditing({ op: null })}>
              Añadir operación
            </button>
          </div>
        </div>
      ) : (filtered || q) && tab !== 'renta' && model.view.operations.length === 0 ? (
        <p className="muted center">{q ? `Ningún valor de la cartera encaja con «${search.trim()}».` : 'Ningún valor de la cartera encaja con estos filtros.'}</p>
      ) : (
        <>
          {tab === 'resumen' && <ResumenView model={model} full={full} mobile={mobile} />}
          {tab === 'abiertas' && <HoldingsView model={model} aside={foldSearch && !searchOpen && (
            <button type="button" className="btn btn--icon tool-btn" onClick={() => setSearching(true)} aria-label="Buscar en la cartera" title="Buscar en la cartera">
              <Icon name="search" size={20} />
            </button>
          )} onOpen={toggleOpen} onTag={onTag} expanded={expand} />}
          {tab === 'exposicion' && <ExposureView model={model} onOpen={setTicker} search={search} filterSlot={filterSlot} mobile={mobile} onFilters={setExtra} />}
          {tab === 'dividendos' && <DividendsView model={model} onOpen={setTicker} />}
          {tab === 'cerradas' && <ClosedView model={model} onOpen={toggleOpen} onTag={onTag} expanded={expand} />}
          {tab === 'registro' && <RegistroView model={model} search={search} filterSlot={filterSlot} mobile={mobile} onFilters={setExtra} onImport={() => setImporting(true)} onEdit={(op) => setEditing({ op })} />}
          {tab === 'renta' && <RentaView model={full} />}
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

      {ticker && !editing && (
        <TickerDialog
          model={full}
          ticker={ticker}
          onClose={() => void confirmLeave().then((ok) => { if (ok) setTicker(null); })}
          onEditOperation={(op) => setEditing({ op })}
          onAddOperation={(draft) => setEditing({ op: null, draft })}
        />
      )}
      {editing && (
        <OperationDialog
          operation={editing.op}
          draft={editing.draft}
          // Un valor sin operaciones (se borraron) no manda: su símbolo guardado puede ser de otra cosa.
          instruments={full.view.instruments.filter((i) => full.view.operations.some((o) => o.ticker === i.ticker))}
          brokers={full.brokers}
          holdings={full.valuation.open.map((r) => ({
            ticker: r.ticker, members: r.ledger.members, name: r.name, shares: r.ledger.shares, price: r.price, currency: r.currency,
            broker: mainBroker(r.ledger).broker, sharesByBroker: r.ledger.sharesByBroker,
          }))}
          onClose={() => setEditing(null)}
          onCreated={onOperationSaved}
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

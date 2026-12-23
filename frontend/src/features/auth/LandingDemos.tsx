import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  computeExposure,
  computeMetrics,
  DEFAULT_STATUS_NAMES,
  localToday,
  OPERATION_LABELS,
  type AlertRecord,
  type CarteraView,
  type FundComposition,
  type Settings,
  type WatchlistRow,
  type WatchlistView,
} from '@/shared';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { keys } from '../../api/hooks.ts';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { money, pct, price, shortDate } from '../../lib/format.ts';
import { buildModel, type CarteraModel } from '../cartera/model.ts';
import { LotsTable } from '../cartera/TickerParts.tsx';
import { Highlights } from '../watchlist/Highlights.tsx';
import { nearestGap } from '../watchlist/order.ts';
import { columns, MobileLevel, PriceCell, type CellCtx } from '../watchlist/WatchlistTable.tsx';
import './landing-demos.css';

/*
 * La aplicación de verdad dentro de la portada. Los datos salen del servidor de la demo, que vive en el navegador
 * (demo/backend.ts): las mismas listas, cartera, cálculos y cotizaciones reales que se ven en /demo. Las piezas son las
 * de la aplicación (celdas de la tabla, logos, lotes…), con un QueryClient propio que ya trae los
 * ajustes, así que nada de esto llama al servidor de verdad ni necesita sesión.
 */

/* ------------------------------------------------------------------ datos */

interface DemoData {
  settings: Settings;
  watch: WatchlistView;
  sparks: Record<string, number[]>;
  model: CarteraModel;
  composition: Record<string, FundComposition | null>;
  alerts: AlertRecord[];
}

let pending: Promise<DemoData> | null = null;
function loadDemo(): Promise<DemoData> {
  pending ??= (async () => {
    const { demoFetch } = await import('../../demo/backend.ts');
    const get = async <T,>(url: string) => (await demoFetch('GET', url)).json() as Promise<T>;
    const [settings, watch, portfolio, composition, alerts] = await Promise.all([
      get<Settings>('/api/settings'),
      get<WatchlistView>('/api/lists/4/watchlist'),
      get<CarteraView>('/api/portfolio'),
      get<Record<string, FundComposition | null>>('/api/portfolio/composition'),
      get<AlertRecord[]>('/api/alerts'),
    ]);
    const symbols = watch.rows.map((r) => r.item.symbol).join(',');
    const sparks = await get<Record<string, number[]>>(`/api/market/sparklines?symbols=${encodeURIComponent(symbols)}&range=3m`);
    return { settings, watch, sparks, model: buildModel(portfolio), composition, alerts };
  })();
  pending.catch(() => { pending = null; });
  return pending;
}

const DemoContext = createContext<DemoData | null>(null);
const useDemo = () => useContext(DemoContext);

/**
 * Carga la demo cuando la parte de abajo de la portada se acerca a la pantalla (no antes: la portada abre igual de
 * rápido) y da a las piezas de la aplicación un QueryClient con los ajustes ya puestos.
 */
export function DemoProvider({ watch, children }: { watch: RefObject<HTMLElement | null>; children: ReactNode }) {
  const [data, setData] = useState<DemoData | null>(null);
  // Quien ha pulsado un enlace a una sección llega a ella aunque las demos de encima cambien de alto al cargar; en cuanto
  // se mueve por su cuenta, ya no.
  useEffect(() => {
    let goal: string | null = null;
    const aim = () => { goal = window.location.hash.slice(1) || null; };
    const free = () => { goal = null; };
    const moves = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const;
    aim();
    const grown = new ResizeObserver(() => { if (goal) document.getElementById(goal)?.scrollIntoView(); });
    if (watch.current) grown.observe(watch.current);
    window.addEventListener('hashchange', aim);
    moves.forEach((e) => window.addEventListener(e, free, { passive: true }));
    return () => {
      grown.disconnect();
      window.removeEventListener('hashchange', aim);
      moves.forEach((e) => window.removeEventListener(e, free));
    };
  }, [watch]);
  const client = useMemo(() => new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity, retry: false, refetchOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false } },
  }), []);
  useEffect(() => {
    const el = watch.current;
    let cancelled = false;
    const start = () => loadDemo().then((d) => {
      if (cancelled) return;
      client.setQueryData(keys.settings, d.settings);
      client.setQueryData(['portfolio-composition'], d.composition);
      setData(d);
    }, () => undefined);
    if (!el || !('IntersectionObserver' in window)) { void start(); return () => { cancelled = true; }; }
    const io = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return;
      io.disconnect();
      void start();
    // 300 px: con 1200 un móvil ya «veía» la sección al cargar y bajaba los 600 KB de la demo antes de mirar nada.
    }, { rootMargin: '300px 0px' });
    io.observe(el);
    return () => { cancelled = true; io.disconnect(); };
  }, [watch, client]);
  return (
    <QueryClientProvider client={client}>
      <DemoContext.Provider value={data}>{children}</DemoContext.Provider>
    </QueryClientProvider>
  );
}

function Loading({ height, label = 'Cargando la demo…' }: { height: number; label?: string }) {
  return <div className="pd-loading" style={{ minHeight: height }} role="status">{label}</div>;
}

/* ------------------------------------------------------ Marca tu precio */

const TABLE_COLUMNS = ['name', 'price', 'trend', 'level0', 'level1', 'level2', 'sell0', 'sell1', 'shares', 'net', 'diff', 'order'];
const SHOWN_ROWS = 7;

/** El aviso que manda el servidor cuando un valor entra en zona de compra, con el mismo texto. */
type Push = { id: number; row: WatchlistRow; title: string; body: string };

/** Lo más cerca de uno de tus precios, arriba: el orden por defecto de la lista. */
const byNearest = (a: WatchlistRow, b: WatchlistRow) =>
  (nearestGap(b.metrics) ?? -Infinity) - (nearestGap(a.metrics) ?? -Infinity);

/**
 * «Mi vigilancia» de la demo con la tabla de la aplicación: precio, tendencia, tus compras 1·2·3, tus ventas,
 * compra prevista y orden. Los precios de compra se cambian pulsándolos, como en la app; si uno toca la cotización,
 * la fila sube y llega el aviso.
 */
export function WatchDemo() {
  const data = useDemo();
  const [rows, setRows] = useState<WatchlistRow[] | null>(null);
  const [push, setPush] = useState<Push | null>(null);
  const [blink, setBlink] = useState<number | null>(null);
  useEffect(() => { if (data) setRows([...data.watch.rows].sort(byNearest)); }, [data]);
  useEffect(() => {
    if (!push) return;
    const id = window.setTimeout(() => setPush(null), 6000);
    return () => window.clearTimeout(id);
  }, [push]);

  const onSaveLevel = useCallback((row: WatchlistRow, index: number, value: number | null, side: 'buy' | 'sell' = 'buy') => {
    if (!data) return;
    if (side === 'sell') {
      // Venta en la demo: se recalcula la fila y ya (los avisos de muestra son de compra).
      const sellPrices = [...(row.item.sellPrices ?? [])];
      if (value == null) sellPrices.splice(index, 1);
      else sellPrices[index] = value;
      const item = { ...row.item, sellPrices: sellPrices.sort((a, b) => a - b) };
      const fxRate = row.quote?.currency ? data.watch.fx[row.quote.currency] ?? null : null;
      const metrics = computeMetrics({ item, quote: row.quote, targets: row.targets, fxRate, settings: data.settings, today: localToday() });
      setRows((rs) => rs && rs.map((r) => (r.item.id === row.item.id ? { ...row, item, metrics } : r)));
      return;
    }
    const buyPrices = [...row.item.buyPrices];
    if (value == null) buyPrices.splice(index, 1);
    else buyPrices[index] = value;
    const item = { ...row.item, buyPrices: buyPrices.sort((a, b) => b - a) };
    const fxRate = row.quote?.currency ? data.watch.fx[row.quote.currency] ?? null : null;
    const metrics = computeMetrics({ item, quote: row.quote, targets: row.targets, fxRate, settings: data.settings, today: localToday() });
    const next: WatchlistRow = { ...row, item, metrics };
    setRows((rs) => rs && rs.map((r) => (r.item.id === row.item.id ? next : r)).sort(byNearest));
    setBlink(row.item.id);
    const q = row.quote;
    const first = item.buyPrices[0];
    if (metrics.status === 'reached' && row.metrics.status !== 'reached' && q?.price != null && first != null) {
      const name = item.name ?? item.symbol;
      setPush({ id: Date.now(), row: next, title: `${name}: en zona de compra`, body: `Cotiza a ${price(q.price, q.currency)}, por debajo de tu compra 1 (${price(first, q.currency)}).` });
    }
  }, [data]);

  // Lo que mide la demo ya cargada: si crece, el enlace a la sección de abajo se queda corto.
  if (!data || !rows) return <Loading height={690} />;
  const statusNames = data.settings.statusNames ?? DEFAULT_STATUS_NAMES;
  const ctx: CellCtx = {
    base: data.settings.baseCurrency ?? 'EUR',
    onTag: () => undefined,
    sparks: data.sparks,
    onToggle: () => undefined,
    isOpen: () => false,
    onSaveLevel,
    holdingOf: () => undefined,
  };
  const visible = TABLE_COLUMNS.map((id) => columns.find((c) => c.id === id)).filter((c) => c !== undefined);
  const level = (i: number) => columns.find((c) => c.id === `level${i}`);
  const shown = rows.slice(0, SHOWN_ROWS);
  const groups: { label: string | null; span: number }[] = [];
  for (const c of visible) {
    const last = groups.at(-1);
    if (last && last.label === (c.group ?? null)) last.span++;
    else groups.push({ label: c.group ?? null, span: 1 });
  }

  return (
    <div className="pd-watch">
      <div className={`pd-push${push ? ' is-on' : ''}`} role="status" aria-live="polite">
        {push && (
          <>
            <CompanyLogo isin={push.row.item.isin ?? push.row.quote?.isin} symbol={push.row.item.symbol} name={push.row.item.name ?? push.row.item.symbol} size={36} />
            <span className="pd-push__body"><strong>{push.title}</strong><span>{push.body}</span></span>
            <span className="pd-push__time">ahora</span>
          </>
        )}
      </div>
      <div className="pd-app">
        <Highlights rows={rows} base={ctx.base} onLocate={() => undefined} quoteInfo={null} />
        <div className="table-wrap table-wrap--watchlist">
          <table className="wl-table wl-table--watchlist">
            <thead>
              <tr className="group-row">
                {groups.map((g, i) => (
                  <th key={i} colSpan={g.span} className={g.label ? 'group' : 'group group--empty'} scope="colgroup">{g.label}</th>
                ))}
              </tr>
              <tr>
                {visible.map((c) => (
                  <th key={c.id} className={`${c.align ? `al-${c.align}` : ''} col-${c.id}${c.group ? ' in-group' : ''}`}>
                    <span title={c.title}>{c.label}</span>
                  </th>
                ))}
                <th className="col-mobile-price al-right">Precio</th>
                <th className="col-mobile-signal al-right">Estado</th>
                <th className="col-mobile-buy al-right">Compra 1</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.item.id} className={`row row--${r.metrics.status}${blink === r.item.id ? ' pd-blink' : ''}`} onAnimationEnd={() => setBlink(null)}>
                  {visible.map((c) => (
                    <td key={c.id} className={`${c.align ? `al-${c.align}` : ''} col-${c.id}`}>{c.cell(r, ctx)}</td>
                  ))}
                  <td className="col-mobile-price al-right"><PriceCell row={r} /></td>
                  <td className="col-mobile-signal al-right">
                    <span className="stack stack--right">
                      {r.metrics.status === 'unknown'
                        ? <span className="muted">Sin datos</span>
                        : <span className={`pill pill--${r.metrics.status}`}>{statusNames[r.metrics.status]}</span>}
                      {r.metrics.nearestDistancePct != null && r.metrics.status !== 'reached' && <span className="num sub">{pct(r.metrics.nearestDistancePct)}</span>}
                      {r.metrics.sellStatus === 'reached' && <span className="pill pill--sell">Zona de venta</span>}
                      {(r.item.orderActive || r.item.sellOrderActive) && <span className="pill watchlist-order-pill">Con orden</span>}
                    </span>
                  </td>
                  {/* En el móvil la app edita las compras en su diálogo; aquí la celda se puede pulsar también. */}
                  <td className="col-mobile-buy al-right">{level(0)?.cell(r, ctx) ?? <MobileLevel row={r} index={0} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="pd-caption">
        <strong>Pulsa un precio de compra</strong> y cámbialo, como en la aplicación: súbelo hasta la cotización y
        salta el aviso. Precios de compra de ejemplo.
      </p>
    </div>
  );
}

/* --------------------------------------------- Pruébalo: la demo entera */

const VIEWS = [
  { id: 'watchlist', tab: 'Vigilancia', text: 'La lista con la tendencia de cada valor, tus compras y ventas 1·2·3 y cuánto falta para cada una, la compra prevista, objetivos y órdenes. Pulsa un valor para abrir su gráfico.' },
  { id: 'portfolio', tab: 'Resumen', text: 'Lo que vale la cartera, lo ganado (latente, ventas y cobros), la TIR anual y su evolución frente a un índice.' },
  { id: 'positions', tab: 'En cartera', text: 'Cada posición con su precio medio, peso, plusvalía y sus lotes; también lo que ya vendiste.' },
  { id: 'exposure', tab: 'Exposición', text: 'Cuánto tienes de verdad de cada empresa, sumando lo que llevan dentro tus fondos y ETF.' },
  { id: 'tax', tab: 'Renta', text: 'Ganancias y pérdidas por FIFO, regla de los dos meses, dividendos y retenciones de cada ejercicio, listo para la declaración.' },
  { id: 'operations', tab: 'Registro', text: 'Compras, ventas, dividendos, scrip y splits en un solo registro, con su bróker y sus notas.' },
] as const;

function DemoFrame({ view, label, active, dark, onReady }: { view: string; label: string; active: boolean; dark: boolean; onReady: () => void }) {
  const [ready, setReady] = useState(false);
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // La siguiente pestaña empieza a cargar cuando esta ya ha pintado, no antes (máximo 8 s).
  const waitForApp = (frame: HTMLIFrameElement, since = Date.now()) => {
    const doc = frame.contentDocument;
    const painted = doc?.getElementById('root')?.firstElementChild && !doc.querySelector('.enter-splash');
    if (painted || Date.now() - since > 8000) {
      setReady(true);
      timer.current = window.setTimeout(onReady, 250);
      return;
    }
    timer.current = window.setTimeout(() => waitForApp(frame, since), 120);
  };
  return (
    <iframe
      className={`pd-frame${active ? ' is-active' : ''}${ready ? ' is-ready' : ''}`}
      src={`/demo?vista=${view}&tema=${dark ? 'oscuro' : 'claro'}`} title={`Demo de Portfolio Tracker: ${label}`}
      aria-hidden={!active || undefined} tabIndex={active ? undefined : -1} inert={!active}
      onLoad={(e) => waitForApp(e.currentTarget)}
    />
  );
}

function useDark() {
  const read = () => {
    const forced = document.documentElement.dataset.theme;
    return forced ? forced === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  };
  const [dark, setDark] = useState(read);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => setDark(read());
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return dark;
}

/** La demo de verdad, incrustada, con una pestaña por pantalla; carga al acercarse y deja las demás preparadas. */
export function LiveApp() {
  const dark = useDark();
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || !('IntersectionObserver' in window)) { setNear(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e?.isIntersecting) { setNear(true); io.disconnect(); } }, { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const [active, setActive] = useState(0);
  const view = VIEWS[active]!;
  const [mounted, setMounted] = useState<string[]>([]);
  useEffect(() => {
    if (near) setMounted((m) => (m.includes(view.id) ? m : [...m, view.id]));
  }, [near, view.id]);
  const preloadNext = useCallback(() => {
    setMounted((m) => {
      const next = VIEWS.find((s) => !m.includes(s.id));
      return next ? [...m, next.id] : m;
    });
  }, []);
  const tabs = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);
  const measured = useRef(false);
  useLayoutEffect(() => {
    const el = tabs.current;
    if (!el) return;
    const measure = () => {
      const tab = el.querySelector<HTMLElement>('[aria-selected="true"]');
      measured.current = true;
      if (tab) setPill({ x: tab.offsetLeft, w: tab.offsetWidth });
    };
    // La primera medida la da el observador: aquí obligaría a maquetar una sección que aún no se ve.
    if (measured.current) measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [active]);
  return (
    <div ref={box} className="pd-live">
      <div
        ref={tabs} className={`lp-tabs${pill ? ' lp-tabs--pill' : ''}`} role="tablist" aria-label="Pantallas de la aplicación"
        style={pill ? ({ '--pill-x': `${pill.x}px`, '--pill-w': `${pill.w}px` } as CSSProperties) : undefined}
      >
        <span className="lp-tabs__pill" aria-hidden="true" />
        {VIEWS.map((s, i) => (
          <button
            key={s.id} type="button" role="tab" id={`lp-tab-${s.id}`} aria-selected={i === active} aria-controls="lp-screen"
            tabIndex={i === active ? 0 : -1} className={`lp-tab${i === active ? ' lp-tab--active' : ''}`}
            onClick={() => setActive(i)}
            onKeyDown={(e) => {
              const move = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
              if (!move) return;
              const next = (i + move + VIEWS.length) % VIEWS.length;
              setActive(next);
              document.getElementById(`lp-tab-${VIEWS[next]!.id}`)?.focus();
            }}
          >{s.tab}</button>
        ))}
      </div>
      <p key={view.id} className="pd-live__text">{view.text}</p>
      <div id="lp-screen" role="tabpanel" aria-labelledby={`lp-tab-${view.id}`} className="pd-live__frame">
        <Loading height={0} label="Abriendo la demo…" />
        {VIEWS.filter((s) => mounted.includes(s.id)).map((s) => (
          <DemoFrame key={`${s.id}-${dark}`} view={s.id} label={s.tab} active={s.id === view.id} dark={dark} onReady={preloadNext} />
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- Funciones */

function TargetsFeature({ data }: { data: DemoData }) {
  const row = data.watch.rows.find((r) => r.targets && r.item.brokerTarget != null && r.quote?.currency === 'USD') ?? data.watch.rows[0]!;
  const { quote, targets, item, metrics } = row;
  const cur = quote?.currency;
  const now = quote?.price;
  const lines: [string, number | null | undefined][] = [
    ...metrics.levels.map((l, i): [string, number] => [`Compra ${i + 1}`, l.price]),
    [item.brokerName ?? 'Tu bróker', item.brokerTarget],
    ['Consenso', targets?.mean],
    ['Mínimo del año', quote?.low52],
    ['Máximo del año', quote?.high52],
  ];
  return (
    <div className="pd-feature__demo pd-targets">
      <div className="with-logo pd-feature__who">
        <CompanyLogo isin={row.item.isin ?? row.quote?.isin} symbol={row.item.symbol} name={row.item.name ?? row.item.symbol} />
        <span className="stack"><span className="name">{row.item.name}</span><span className="sub">{row.item.symbol} · {price(row.quote?.price, row.quote?.currency)}</span></span>
      </div>
      <table className="wl-table pd-tax__table">
        <tbody>
          {lines.map(([label, v]) => v != null && (
            <tr key={label}>
              <td>{label}</td>
              <td className="al-right num">{price(v, cur)}</td>
              <td className="al-right num muted">{now ? pct(v / now - 1, 1) : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ExposureFeature({ data }: { data: DemoData }) {
  const exposure = useMemo(() => computeExposure(data.model.valuation.open, data.composition), [data]);
  const top = exposure.rows.filter((r) => r.fundsEur > 0).slice(0, 5);
  const max = Math.max(...top.map((r) => r.totalEur));
  return (
    <ul className="pd-feature__demo pd-expo">
      {top.map((r) => {
        const funds = r.parts.filter((p) => p.weight != null).map((p) => p.ticker.replace(/\..*$/, ''));
        return (
          <li key={r.key}>
            <CompanyLogo isin={r.isin} symbol={r.symbol ?? r.ticker ?? undefined} name={r.name} size={28} />
            <span className="pd-expo__name">
              <strong>{r.name}</strong>
              <span>{r.directEur > 0 ? `Directo ${money(r.directEur)} + ` : ''}en {funds.join(', ')}</span>
            </span>
            <span className="pd-expo__bar" aria-hidden="true">
              <i className="is-direct" style={{ width: `${(r.directEur / max) * 100}%` }} />
              <i className="is-funds" style={{ width: `${(r.fundsEur / max) * 100}%` }} />
            </span>
            <span className="num pd-expo__pct">{pct(r.weight, 1).replace('+', '')}</span>
          </li>
        );
      })}
    </ul>
  );
}

function LotsFeature({ data }: { data: DemoData }) {
  const t = data.model.ledger.tickers.filter((x) => x.shares > 0).sort((a, b) => b.openLots.length - a.openLots.length)[0];
  if (!t) return null;
  const row = data.model.valuation.open.find((r) => r.ticker === t.ticker);
  return (
    <div className="pd-feature__demo pd-lots">
      <div className="with-logo pd-feature__who">
        <CompanyLogo isin={t.isin ?? undefined} symbol={t.ticker} name={row?.name ?? t.ticker} />
        <span className="stack"><span className="name">{row?.name ?? t.ticker}</span><span className="sub">{t.openLots.length} lotes · {t.shares} acciones</span></span>
      </div>
      <LotsTable t={t} cur={row?.currency ?? 'EUR'} fxRate={row?.fxRate ?? null} valueEur={row?.valueEur ?? null} tiny />
    </div>
  );
}

function TaxFeature({ data }: { data: DemoData }) {
  const years = data.model.taxYears;
  const y = [...years].reverse().find((x) => x.year < new Date().getFullYear() && (x.sales.length || x.rcmLines.length)) ?? years.at(-1);
  if (!y) return null;
  const lines: [string, number][] = [
    ['Ganancias por ventas (FIFO)', y.gains],
    ['Pérdidas', -y.losses],
    ['Dividendos e intereses', y.rcmGross],
    ['Retenciones', -(y.withholdingEs + y.withholdingForeign)],
  ];
  if (y.deferred) lines.push(['Aplazado por la regla de los dos meses', y.deferred]);
  const shown = lines.filter(([, v]) => Math.abs(v) >= 0.005);
  return (
    <div className="pd-feature__demo pd-tax">
      <p className="pd-tax__year">Ejercicio {y.year}</p>
      <table className="wl-table pd-tax__table">
        <tbody>
          {shown.map(([label, value]) => (
            <tr key={label}><td>{label}</td><td className="al-right num">{money(value, 'EUR', 2)}</td></tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>{y.balanceEstimate >= 0 ? 'A pagar (estimado)' : 'A devolver (estimado)'}</td>
            <td className={`al-right num${y.balanceEstimate >= 0 ? '' : ' delta up'}`}>{money(Math.abs(y.balanceEstimate), 'EUR', 2)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function AlertsFeature({ data }: { data: DemoData }) {
  const bySymbol = new Map(data.watch.rows.map((r) => [r.item.symbol, r]));
  const orderRow = data.watch.rows.find((r) => r.item.orderActive);
  return (
    <div className="pd-feature__demo pd-alerts">
      {data.alerts.slice(0, 3).map((a) => {
        const r = bySymbol.get(a.symbol);
        return (
          <div key={`${a.symbol}-${a.kind}`} className="pd-alert">
            <CompanyLogo isin={r?.item.isin ?? r?.quote?.isin} symbol={a.symbol} name={r?.item.name ?? a.symbol} size={32} />
            <span className="pd-push__body"><strong>{a.title}</strong><span>{a.body}</span></span>
          </div>
        );
      })}
      {orderRow?.item.orderUntil && (
        <p className="pd-alerts__order">
          <span className="badge badge--order">Activa @ {price(orderRow.item.orderPrice, orderRow.quote?.currency)}</span>
          {orderRow.item.name}, hasta {shortDate(orderRow.item.orderUntil)}: te avisa antes de que caduque.
        </p>
      )}
    </div>
  );
}

function HistoryFeature({ data }: { data: DemoData }) {
  const s = data.model.valuation.summary;
  const ops = [...data.model.view.operations].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
  const names = data.model.names;
  const inst = new Map(data.model.view.instruments.map((i) => [i.ticker, i]));
  return (
    <div className="pd-feature__demo pd-hist">
      <div className="pd-hist__kpis">
        <div><span>Valor</span><strong className="num">{money(s.valueEur)}</strong></div>
        <div><span>Ganado en total</span><strong className={`num delta ${s.totalEur >= 0 ? 'up' : 'down'}`}>{money(s.totalEur)}</strong></div>
        <div><span>TIR anual</span><strong className="num">{s.xirr == null ? '–' : pct(s.xirr)}</strong></div>
      </div>
      <ul className="pd-hist__ops">
        {ops.map((o) => (
          <li key={o.id}>
            <CompanyLogo isin={inst.get(o.ticker)?.isin ?? undefined} symbol={o.ticker} name={names.get(o.ticker) ?? o.ticker} size={24} />
            <span className="pd-hist__what"><strong>{names.get(o.ticker) ?? o.ticker}</strong><span>{shortDate(o.date)} · {o.broker ?? 'Sin bróker'}</span></span>
            <span className={`badge pd-hist__kind pd-hist__kind--${o.type}`}>{OPERATION_LABELS[o.type]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const FEATURES = [
  { title: 'Objetivos y rango del año', text: 'Tu precio frente a tus compras, el objetivo de tu bróker, el consenso de los analistas y el rango de 52 semanas, todo junto.', Demo: TargetsFeature },
  { title: 'Exposición de verdad', text: 'Suma lo que tienes de cada empresa en directo y dentro de tus fondos y ETF: así ves cuánto Apple o Microsoft llevas en realidad.', Demo: ExposureFeature },
  { title: 'Lotes y plusvalías por FIFO', text: 'Cada compra es un lote con su coste; las ventas se casan con las más antiguas y cada lote enseña su plusvalía.', Demo: LotsFeature },
  { title: 'La Renta, calculada', text: 'Ganancias y pérdidas, dividendos, retenciones y la regla de los dos meses de cada ejercicio, con lo que te saldría a pagar o a devolver.', Demo: TaxFeature },
  { title: 'Avisos y órdenes', text: 'Una notificación en el móvil cuando un valor llega a tu precio de compra o de venta o se queda muy cerca, y otra antes de que caduque una orden.', Demo: AlertsFeature },
  { title: 'Tu historial, con su rentabilidad', text: 'Importa las operaciones de tu bróker desde CSV o Excel y la cartera calcula lo ganado y la TIR anual desde la primera compra.', Demo: HistoryFeature },
] as const;

export function Features() {
  const data = useDemo();
  return (
    <ul className="pd-features">
      {FEATURES.map(({ title, text, Demo }) => (
        <li key={title} className="pd-feature">
          <h3>{title}</h3>
          <p>{text}</p>
          {data ? <Demo data={data} /> : <Loading height={180} label="Cargando…" />}
        </li>
      ))}
    </ul>
  );
}

import { operationCurrency } from './operationCurrency.ts';
import { PriceAlertButton } from '../alerts/PriceAlerts.tsx';
import { brokerShares, DEFAULT_SETTINGS, OPERATION_LABELS, instrumentKind, localToday, positionStats, sellMetrics, tradingViewSymbol, type Item, type Operation } from '@/shared';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { avgPrice, money, pct, qty, share, shortDate, shortMoney } from '../../lib/format.ts';
import { useSize } from '../../lib/useSize.ts';
import { CandleChart } from '../watchlist/LazyCandleChart.tsx';
import { useEscape } from '../../lib/useEscape.ts';
import { dayLabel } from '../../components/QuoteAge.tsx';
import { LANDSCAPE_PHONE, MOBILE, useMedia } from '../../lib/useMedia.ts';
import { startUnder, useFichaView } from '../../components/FichaSwitch.tsx';
import { PanelTabs, ValueShell } from '../../components/ValueShell.tsx';
import type { Neighbours } from '../../lib/valueSwipe.ts';
import { confirmLeave } from '../../components/unsaved.ts';
import { useAccountPref } from '../../lib/accountPrefs.ts';
import { useItems, useSettings } from '../../api/hooks.ts';
import { Icon } from '../../components/Icon.tsx';
import { sellLines } from '../watchlist/chartLines.ts';
import type { PreviewPick } from '../search/SymbolPreview.tsx';
import { signed, type CarteraModel } from './model.ts';
import { heldFor } from './heldFor.ts';
import { mainBroker } from '../items/boughtDraft.ts';
import { SellPlan } from './SellPlan.tsx';
import { SellSimulator } from './SellSimulator.tsx';
import { sellListing } from './watchItem.ts';
import { FundHoldings, InstrumentForm, LotsTable, OperationsTable, compositionSource, useTicker } from './TickerParts.tsx';
import type { OperationDraft } from './OperationDialog.tsx';

type Tab = 'resumen' | 'grafico' | 'lotes' | 'operaciones' | 'fondo' | 'datos';
const TAB_KEY = 'watchlist.cartera.detalle.pestana';
const isText = (v: unknown) => typeof v === 'string' && v.length > 0;

interface Props {
  model: CarteraModel;
  ticker: string;
  onClose: () => void;
  onEditOperation: (op: Operation) => void;
  onAddOperation: (draft: OperationDraft) => void;
  /** Ir al valor en Vigilar (`item`) o, si no está en ninguna lista, elegir en cuál ponerlo. */
  onWatch?: (value: PreviewPick, item: Item | undefined) => void;
  /** Carril con los demás valores de la tabla, como en Vigilar. */
  rail?: ReactNode;
  near?: Neighbours;
}

function Row({ label, children, tone }: { label: string; children: ReactNode; tone?: string }) {
  return (
    <div className="sheet__row">
      <dt>{label}</dt>
      <dd className={tone ? `num delta ${tone}` : 'num'}>{children}</dd>
    </div>
  );
}

/** Una cifra con su dato debajo. `note`: aclaración, siempre en gris (no es una ganancia ni una pérdida). */
function Kpi({ box, label, children, tone, sub, note, title }: { box?: (el: HTMLElement | null) => void; label: string; children: ReactNode; tone?: string; sub?: ReactNode; note?: ReactNode; title?: string }) {
  return (
    <div ref={box} className="sheet-kpi" title={title}>
      <dt>{label}</dt>
      <dd>
        <span className={tone ? `num delta ${tone}` : 'num'}>{children}</span>
        {sub != null && <span className={`sheet-kpi__sub num${tone ? ` delta ${tone}` : ''}`}>{sub}</span>}
        {note != null && <span className="sheet-kpi__sub">{note}</span>}
      </dd>
    </div>
  );
}

type OpFilter = 'all' | 'buy' | 'sell' | 'income';
const BUY_TYPES = new Set<Operation['type']>(['buy', 'transfer_in', 'scrip']);
const SELL_TYPES = new Set<Operation['type']>(['sell', 'transfer_out']);

/** Al abrirlo, lo pega bajo la cabecera (en móvil, con la fila del valor encima). */
function useScrollIntoPlace(box: React.RefObject<HTMLDivElement | null>, ticker: string) {
  useEffect(() => {
    const tr = box.current?.closest('tr');
    if (!tr) return;
    const prev = tr.previousElementSibling as HTMLElement | null;
    const anchor = prev && prev.offsetHeight > 0 ? prev : tr;
    requestAnimationFrame(() => {
      const header = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
      const delta = anchor.getBoundingClientRect().top - Math.max(0, header);
      if (Math.abs(delta) < 2) return;
      const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollBy({ top: delta, behavior: smooth ? 'smooth' : 'auto' });
      // Al abrir, la fila y la cabecera de la tabla se ocultan y todo sube: al acabar se ajusta lo que falte.
      let done = false;
      const fix = () => {
        if (done || !tr.isConnected) return;
        done = true;
        window.removeEventListener('scrollend', fix);
        window.dispatchEvent(new Event('resize'));
        const again = prev && prev.offsetHeight > 0 ? prev : tr;
        const rest = again.getBoundingClientRect().top - Math.max(0, document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0);
        if (Math.abs(rest) >= 2) window.scrollBy({ top: rest, behavior: 'auto' });
      };
      window.addEventListener('scrollend', fix);
      window.setTimeout(fix, 1200);
    });
  }, [box, ticker]);
}

/**
 * Detalle de un valor de la cartera bajo su fila, con el mismo visor que Vigilar: velas a la izquierda
 * (con el coste medio marcado) y, a la derecha, el resumen, los lotes, las operaciones y sus datos.
 */
export function HoldingExpanded({ model, ticker, onClose, onEditOperation, onAddOperation, onWatch, rail, near }: Props) {
  const d = useTicker(model, ticker);
  const itemsQ = useItems();
  const bands = (useSettings().data ?? DEFAULT_SETTINGS).bands;
  const { t, row, gone, inst, composition, ops, cur, fxRate, lastBroker, valueEur, avgNative } = d;
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  // Con sitio de sobra, las tablas llevan todas sus columnas (precio, bróker, coste fiscal).
  const [dataRef, dataSize] = useSize<HTMLElement>();
  const wide = dataSize.w >= 760;
  const tiny = dataSize.w > 0 && dataSize.w < 440;
  const [cardRef, cardSize] = useSize<HTMLElement>();
  useScrollIntoPlace(box, ticker);
  const phone = useMedia(MOBILE);
  const [fichaView, setFichaView] = useFichaView();
  const [chosen, setTab] = useAccountPref<Tab>(TAB_KEY, 'resumen', isText);
  const [simulating, setSimulating] = useState(false);
  const [opFilter, setOpFilter] = useState<OpFilter>('all');

  /** Cerrar la ficha sin llevarse por delante los precios de venta o los datos a medio escribir. */
  const close = useCallback(() => void confirmLeave().then((ok) => { if (ok) onClose(); }), [onClose]);

  useEscape(close);

  if (!t) return null;
  const name = row?.name ?? inst?.name ?? ticker;
  const quote = row?.quote ?? null;
  const symbol = inst?.symbol ?? null;
  const quotes = model.view.quotes;
  const sellAt = sellListing(row?.listings ?? (inst ? [inst] : []), itemsQ.data, quotes);
  const item = sellAt?.item;
  const sell = item && t.shares > 0 ? sellMetrics(item, sellAt.price, bands, localToday()) : null;
  /** El gráfico es del ticker principal: solo lleva lo que está en su divisa y su bolsa. */
  const chartCur = (symbol && quotes[symbol]?.currency) || inst?.currency || cur;
  const isFund = composition != null && composition.holdings.length > 0;
  const kind = instrumentKind(inst ?? { ticker, name }, quote?.quoteType);
  const unit = kind === 'FUND' ? 'participaciones' : 'acciones';
  const Units = kind === 'FUND' ? 'Participaciones' : 'Acciones';
  const holding = row && 'valueEur' in row ? row : null;
  const closedTotal = row && 'totalEur' in row ? row.totalEur : null;
  // Las cerradas no traen precio en la fila: se toma de la cotización.
  const last = row?.price ?? quote?.price ?? null;
  const change = row?.changePct ?? quote?.changePct ?? null;
  const st = positionStats(t, ops, valueEur);
  const income = t.dividendsEur + t.otherIncomeEur;
  const totalEur = holding ? holding.historicEur : closedTotal;
  // Sobre todo lo invertido en el valor (también lo ya vendido y lo recibido por traspaso), como el «Total» de la tabla.
  const totalPct = holding ? holding.historicPct : row && 'totalPct' in row ? row.totalPct : null;
  // Coste que entró (+) o salió (−) por traspaso: la base del porcentaje lo cuenta; «comprado» no.
  const transferredEur = t.investedEur - t.boughtEur;
  const dayPct = holding?.dayChangeEur != null && holding.valueEur != null && holding.valueEur - holding.dayChangeEur > 0
    ? holding.dayChangeEur / (holding.valueEur - holding.dayChangeEur)
    : null;
  const brokers = brokerShares(t);
  // En las tarjetas, sin céntimos o abreviado si no cabe; el importe exacto va entonces en el detalle. Lo que cabe
  // depende del tamaño de letra: una cifra ocupa algo más de media letra (y puede entrar 4 px en el margen de la tarjeta).
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const fits = (v: number) => cardSize.w === 0 || shortMoney(v, { cents: 100_000 }).length * 0.55 * rem <= cardSize.w + 4;
  const eur = (v: number | null | undefined) => phone || tiny ? shortMoney(v, { cents: holding ? 0 : 10_000 }) : shortMoney(v, { cents: v == null || fits(v) ? 100_000 : 0 });
  const tirKpi = (
    <Kpi
      label={st.tirAnnual ? 'TIR anual' : 'TIR'}
      tone={signed(st.tir == null ? null : st.tir * 100)}
      note={st.tir != null && !st.tirAnnual ? 'sin anualizar' : undefined}
      title="Desde la primera compra: rentabilidad del dinero metido según las fechas de compras, ventas y cobros (y el valor de hoy)"
    >
      {st.tir != null ? pct(st.tir, tiny ? 1 : 2) : '–'}
    </Kpi>
  );
  const isIncome = (o: Operation) => t.income.some((i) => i.id === o.id);
  const opGroups = ([
    ['all', 'Todas', ops.length],
    ['buy', 'Compras', ops.filter((o) => BUY_TYPES.has(o.type)).length],
    ['sell', 'Ventas', ops.filter((o) => SELL_TYPES.has(o.type)).length],
    ['income', 'Cobros', ops.filter(isIncome).length],
  ] as [OpFilter, string, number][]).filter(([v, , n]) => v === 'all' || n > 0);
  const shownOps = opFilter === 'all' || !opGroups.some(([v]) => v === opFilter)
    ? ops
    : ops.filter((o) => (opFilter === 'buy' ? BUY_TYPES.has(o.type) : opFilter === 'sell' ? SELL_TYPES.has(o.type) : isIncome(o)));
  const marks = ops.filter((o) => o.type === 'buy' || o.type === 'sell').map((o) => ({ date: o.date, side: o.type === 'buy' ? ('buy' as const) : ('sell' as const) }));

  // En el móvil el gráfico es una pestaña más; en escritorio está siempre a la izquierda.
  // Un fondo tiene una pestaña más: sin los números caben todas.
  const n = (label: string, count: number) => (phone || isFund ? label : `${label} · ${count}`);
  const tabs: [Tab, string][] = [
    ['resumen', 'Resumen'],
    ...(phone ? [['grafico', 'Gráfico'] as [Tab, string]] : []),
    ...(t.openLots.length ? [['lotes', n('Lotes', t.openLots.length)] as [Tab, string]] : []),
    ['operaciones', n('Operaciones', ops.length)],
    ...(isFund ? [['fondo', phone ? 'Qué lleva' : 'Fondo'] as [Tab, string]] : []),
    ['datos', 'Datos'],
  ];
  const data = chosen !== 'grafico' && tabs.some(([v]) => v === chosen) ? chosen : 'resumen';
  const tab: Tab = phone && fichaView === 'grafico' ? 'grafico' : data;
  const choose = (v: Tab, bar?: HTMLElement | null) => void confirmLeave().then((ok) => {
    if (!ok) return;
    setFichaView(v === 'grafico' ? 'grafico' : 'datos');
    if (v !== 'grafico') setTab(v);
    if (!phone) return;
    requestAnimationFrame(() => {
      // Con el móvil ya en horizontal, el gráfico se abre a pantalla completa, como en Vigilar.
      if (v === 'grafico' && matchMedia(LANDSCAPE_PHONE).matches) return void window.dispatchEvent(new CustomEvent('ficha:chart-full'));
      // Lo elegido empieza justo debajo de las pestañas (igual que el selector de la ficha de Vigilar).
      startUnder(bar ?? null);
    });
  });
  const tabBar = (
    <PanelTabs id={id} tabs={tabs} current={tab} onChoose={choose} className={phone ? 'xp__switch xp__switch--tabs' : ''}
      controls={(v) => (v === 'grafico' ? `${id}-chart` : `${id}-panel`)} />
  );
  const pills = (
    <>
      {t.shares <= 0 && <span className="pill">{gone ? 'Traspaso en camino' : 'Cerrada'}</span>}
      {sell?.sellStatus === 'reached' && <span className="pill pill--sell">Zona de venta</span>}
      {sell?.sellStatus === 'veryNear' && <span className="pill pill--sell-near">Cerca de venta</span>}
      {sell && item?.sellOrderActive && <span className="pill watchlist-order-pill">Orden de venta</span>}
    </>
  );
  const bell = symbol && <PriceAlertButton iconOnly={!phone} symbol={quote?.symbol ?? symbol} name={name} current={last} currency={quote?.currency} />;
  const tools = (
    <>
      {!phone && <span className="xp__pills">{pills}</span>}
      {!phone && bell}
      {t.shares > 0 && (
        <>
          <button type="button" className="btn btn--small" onClick={() => onAddOperation({ ticker, type: 'buy', broker: lastBroker })}>Compra</button>
          <button type="button" className="btn btn--small" onClick={() => onAddOperation({ ticker, type: 'sell', ...mainBroker(t) })}>Venta</button>
        </>
      )}
      {onWatch && sellAt && itemsQ.data && (
        <button
          type="button"
          className="btn btn--small"
          title={item ? 'Abrir la lista de Vigilar donde lo tienes' : 'Añadirlo a una lista para seguir su precio'}
          onClick={() => onWatch({ symbol: sellAt.symbol, name, isin: sellAt.isin }, item)}
        >
          <Icon name="eye" size={14} /> {item && !phone ? 'Ver en Vigilar' : 'Vigilar'}
        </button>
      )}
      {phone && bell}
    </>
  );
  // Lo que las tablas del móvil (desde 10.000 €) y las tarjetas enseñan sin céntimos.
  const small = phone || tiny;
  const figures: [string, number | null | undefined][] = holding
    ? [['Valoración', holding.valueEur], ['Latente', holding.unrealizedEur], ['Ganancia total', totalEur]]
    : [['Resultado', closedTotal], ['Ventas', t.realizedEur], ['Cobros', income], ['Invertido', t.boughtEur], ...(gone ? [['En camino', gone.valueEur], ['Latente', gone.unrealizedEur]] as [string, number | null][] : [['Recibido', st.proceedsEur]] as [string, number][])];
  const exact = figures.filter((r): r is [string, number] =>
    r[1] != null && (Math.abs(r[1]) >= (small ? 10_000 : 100_000) || (!small && !fits(r[1]))) && (Math.abs(r[1]) < 1_000_000 ? Math.abs(r[1] - Math.round(r[1])) >= 0.005 : true))
    .map(([label, v]) => <Row key={label} label={label}>{money(v, 'EUR', 2)}</Row>);
  const isin = inst?.isin ?? t.isin;

  return (
    <ValueShell
      box={box}
      className="xp--cartera"
      active
      rail={rail}
      near={near}
      name={name}
      isin={inst?.isin ?? quote?.isin}
      symbol={quote?.symbol}
      sub={<>
        <span className="ticker">{ticker}</span>
        {quote?.exchange && <> · {quote.exchange}</>}
        {cur && <> · {cur}</>}
        {kind === 'FUND' ? ' · Fondo' : kind === 'ETF' ? ' · ETF' : ''}
      </>}
      price={last ?? (t.shares > 0 ? null : undefined)}
      currency={cur}
      changePct={change}
      quote={quote}
      stale={quote?.stale}
      status={pills}
      tools={tools}
      view={fichaView}
      switcher={tabBar}
      chart={symbol && (
        <CandleChart
          key={symbol}
          symbol={symbol}
          isin={inst?.isin}
          name={name}
          price={last}
          quote={quotes[symbol] ?? quote}
          lines={t.shares > 0 ? [
            ...(avgNative && chartCur === cur ? [{ price: avgNative, title: 'Coste medio' }] : []),
            ...(item && sellAt.symbol === symbol ? sellLines(item) : []),
          ] : []}
          marks={marks}
          tvSymbol={tradingViewSymbol(symbol, quote?.quoteType)}
        />
      )}
      noChart={(
        <p className="empty">
          Este valor no tiene símbolo de cotización, así que no hay gráfico.{' '}
          <button type="button" className="link-btn" onClick={() => choose('datos')}>
            Añadir el símbolo
          </button>
        </p>
      )}
      chartPanel={{ id: `${id}-chart`, 'aria-labelledby': `${id}-tab-grafico` }}
      dataRef={dataRef}
      onClose={close}
    >
      {simulating && (
        <SellSimulator model={model} ticker={ticker} name={name} fund={kind === 'FUND'} price={last} currency={cur} fxRate={fxRate} onClose={() => setSimulating(false)}
          onSell={(draft) => {
            setSimulating(false);
            // El precio es de la bolsa que cotiza: la venta va a ese valor; si no es ninguno de los tuyos, se deja por escribir.
            const at = row?.listings.find((i) => i.symbol && i.symbol === quote?.symbol);
            onAddOperation(at || !quote || cur === inst?.currency ? { ...draft, ticker: at?.ticker ?? draft.ticker } : { ...draft, price: undefined, fees: undefined });
          }} />
      )}
      {!phone && tabBar}
      <div className={`xp-tab${wide ? ' xp-tab--wide' : ''}`} role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${data}`}>
        {data === 'resumen' && (
          <div className="sheet">
            <dl className={`sheet-kpis${holding ? '' : ' sheet-kpis--two'}`}>
              {holding ? (
                <>
                  <Kpi box={cardRef} label="Valoración" note={holding.weight != null ? `${share(holding.weight, 1)} ${tiny ? 'peso' : 'cartera'}` : undefined}>
                    {eur(holding.valueEur)}
                  </Kpi>
                  <Kpi label="Latente" tone={signed(holding.unrealizedEur)} sub={pct(holding.unrealizedPct)} title="Si vendieras hoy: valor − coste">
                    {eur(holding.unrealizedEur)}
                  </Kpi>
                  <Kpi label="Total" tone={signed(totalEur)} sub={pct(totalPct)} title="Latente + ventas + cobros; % sobre todo lo invertido">
                    {eur(totalEur)}
                  </Kpi>
                  <Kpi label={dayLabel([holding])} tone={signed(holding.dayChangeEur)} sub={pct(dayPct, 2)}>
                    {eur(holding.dayChangeEur)}
                  </Kpi>
                  <Kpi label="Precio medio" title="Precio medio de compra y cuánto está por encima o por debajo el precio actual">
                    {avgNative ? avgPrice(avgNative, cur) : '–'}
                  </Kpi>
                  {tirKpi}
                </>
              ) : (
                <>
                  <Kpi box={cardRef} label="Resultado" tone={signed(closedTotal)} sub={pct(totalPct)} title={gone ? 'Latente + ventas + cobros; % sobre todo lo invertido' : 'Ventas + cobros; % sobre todo lo invertido'}>
                    {eur(closedTotal)}
                  </Kpi>
                  <Kpi label="Ventas" tone={signed(t.realizedEur)} note={`${st.sells} ${st.sells === 1 ? 'venta' : 'ventas'}`}>
                    {eur(t.realizedEur)}
                  </Kpi>
                  <Kpi label="Cobros" note={t.income.length ? `${t.income.length} ${t.income.length === 1 ? 'cobro' : 'cobros'}` : undefined}>
                    {eur(income)}
                  </Kpi>
                  <Kpi
                    label="Invertido"
                    note={`${st.buys} ${st.buys === 1 ? 'compra' : 'compras'}`}
                    title={Math.abs(transferredEur) >= 0.005
                      ? `Lo comprado en este fondo. El % del resultado ${transferredEur > 0 ? 'cuenta además' : 'no cuenta'} ${money(Math.abs(transferredEur), 'EUR', 2)} de coste ${transferredEur > 0 ? 'recibido' : 'enviado'} por traspaso`
                      : undefined}
                  >
                    {eur(t.boughtEur)}
                  </Kpi>
                  {gone ? (
                    <>
                      <Kpi label="En camino">{eur(gone.valueEur)}</Kpi>
                      <Kpi label="Latente" tone={signed(gone.unrealizedEur)} sub={pct(gone.unrealizedPct)}>{eur(gone.unrealizedEur)}</Kpi>
                    </>
                  ) : (
                    <>
                      <Kpi label="Recibido" title="Lo cobrado en las ventas, sin comisiones">
                        {eur(st.proceedsEur)}
                      </Kpi>
                      {tirKpi}
                    </>
                  )}
                </>
              )}
            </dl>

            {holding && (
              <button type="button" className="btn sell-sim__open" onClick={() => setSimulating(true)}>
                ¿Y si vendo? <span className="muted">Ganancia e impuestos</span>
              </button>
            )}

            {/* Con la lista de valores ya cargada: si no, parecería que no hay precios puestos. */}
            {holding && sellAt && itemsQ.data && (
              <SellPlan
                key={sellAt.symbol}
                symbol={sellAt.symbol}
                isin={sellAt.isin}
                name={name}
                price={sellAt.price}
                stale={sellAt.stale}
                average={sellAt.currency === cur ? avgNative : null}
                currency={sellAt.currency}
                item={item}
              />
            )}

            {/* El detalle va seguido y sin repetir las tarjetas de arriba. */}
            {holding && (
              <section className="sheet__section">
                <h3>Posición</h3>
                <dl>
                  <Row label={Units}>{qty(t.shares)}</Row>
                  {brokers.length > 1 && brokers.map(([b, shares]) => (
                    <Row key={b} label={`· en ${b}`}>
                      {qty(shares)}
                      <span className="sheet__sub">{share(shares / t.shares, 0)}</span>
                    </Row>
                  ))}
                  {brokers.length === 1 && <Row label="Bróker">{brokers[0]![0]}</Row>}
                  {exact}
                  <Row label="Coste">{money(t.costEur, 'EUR', 2)}</Row>
                  {Math.abs(t.taxCostEur - t.costEur) >= 0.5 && <Row label="Coste fiscal">{money(t.taxCostEur, 'EUR', 2)}</Row>}
                  {Math.abs(t.investedEur - t.costEur) >= 0.5 && <Row label="Invertido en total">{money(t.investedEur, 'EUR', 2)}</Row>}
                  {(t.sales.length > 0 || t.realizedEur !== 0) && (
                    <Row label="Ganancia en ventas" tone={signed(t.realizedEur)}>{money(t.realizedEur, 'EUR', 2)}</Row>
                  )}
                  {cur !== 'EUR' && fxRate != null && <Row label="Cambio">{`1 € = ${fxRate.toLocaleString('es-ES', { maximumFractionDigits: 4 })} ${cur}`}</Row>}
                </dl>
              </section>
            )}

            {t.income.length > 0 && (
              <section className="sheet__section">
                <h3>Cobros</h3>
                <dl>
                  <Row label="Bruto">
                    {money(st.grossIncomeEur, 'EUR', 2)}
                    <span className="sheet__sub">{t.income.length} {t.income.length === 1 ? 'cobro' : 'cobros'}</span>
                  </Row>
                  {st.withholdingForeignEur > 0 && <Row label="Retención en origen">{money(-st.withholdingForeignEur, 'EUR', 2)}</Row>}
                  {st.incomeFeesEur > 0 && <Row label="Comisiones">{money(-st.incomeFeesEur, 'EUR', 2)}</Row>}
                  {/* Sin nada que descontar sería la misma cifra dos veces. */}
                  {(Math.abs(income - st.grossIncomeEur) >= 0.005 || t.otherIncomeEur !== 0) && <Row label="Cobrado">
                    {money(income, 'EUR', 2)}
                    {t.otherIncomeEur !== 0 && <span className="sheet__sub">{money(t.dividendsEur, 'EUR', 2)} dividendos · {money(t.otherIncomeEur, 'EUR', 2)} otros</span>}
                  </Row>}
                  {st.withholdingEsEur > 0 && (
                    <Row label="Retención en España">
                      {money(-st.withholdingEsEur, 'EUR', 2)}
                      <span className="sheet__sub">a cuenta de la Renta</span>
                    </Row>
                  )}
                  <Row label="Últimos 12 meses">
                    {money(st.lastYearIncomeEur, 'EUR', 2)}
                    {holding?.valueEur && st.lastYearIncomeEur > 0 ? <span className="sheet__sub">{share(st.lastYearIncomeEur / holding.valueEur, 2)} sobre el valor</span> : null}
                  </Row>
                  {holding && t.incomeSinceOpenEur > 0 && Math.abs(t.incomeSinceOpenEur - income) >= 0.005 && t.costEur > 0 && t.cycleStart && (
                    <Row label={`Desde ${shortDate(t.cycleStart)}`}>
                      {money(t.incomeSinceOpenEur, 'EUR', 2)}
                      <span className="sheet__sub">{share(t.incomeSinceOpenEur / t.costEur, 1)} sobre el coste</span>
                    </Row>
                  )}
                  {st.lastIncome && (
                    <Row label="Último">
                      {money(st.lastIncome.econEur, 'EUR', 2)}
                      <span className="sheet__sub">{shortDate(st.lastIncome.date)} · {OPERATION_LABELS[st.lastIncome.type]}</span>
                    </Row>
                  )}
                </dl>
              </section>
            )}

            {!holding && exact.length > 0 && (
              <section className="sheet__section">
                <h3>Importe exacto</h3>
                <dl>{exact}</dl>
              </section>
            )}

            <section className="sheet__section">
              <h3>Historial</h3>
              <dl>
                <Row label="Primera compra">
                  {shortDate(t.firstDate)}
                  <span className="sheet__sub">hace {heldFor(t.firstDate)}</span>
                </Row>
                {holding && t.cycleStart && t.cycleStart !== t.firstDate && (
                  <Row label="Posición actual desde">
                    {shortDate(t.cycleStart)}
                    <span className="sheet__sub">hace {heldFor(t.cycleStart)}</span>
                  </Row>
                )}
                <Row label="Última operación">{shortDate(t.lastDate)}</Row>
                {holding && (
                  <Row label="Compras">
                    {st.buys}
                    <span className="sheet__sub">{money(t.boughtEur, 'EUR', 2)}</span>
                  </Row>
                )}
                {holding && st.sells > 0 && (
                  <Row label="Ventas">
                    {st.sells}
                    <span className="sheet__sub">{qty(t.soldShares)} {unit} · {money(st.proceedsEur, 'EUR', 2)}</span>
                  </Row>
                )}
                {!holding && t.soldShares > 0 && <Row label={`${Units} vendidas`}>{qty(t.soldShares)}</Row>}
                {!holding && Math.abs(transferredEur) >= 0.005 && (
                  <Row label={transferredEur > 0 ? 'Recibido por traspaso' : 'Enviado por traspaso'}>{money(Math.abs(transferredEur), 'EUR', 2)}</Row>
                )}
                {st.feesEur > 0 && <Row label="Comisiones">{money(st.feesEur, 'EUR', 2)}</Row>}
              </dl>
            </section>

            {t.sales.length > 0 && (
              <section className="sheet__section">
                <h3>Fiscal</h3>
                <dl>
                  <Row label="Resultado fiscal" tone={signed(st.taxGainEur)}>{money(st.taxGainEur, 'EUR', 2)}</Row>
                  {st.deferredEur > 0 && (
                    <Row label="Pérdida aplazada">
                      {money(st.deferredEur, 'EUR', 2)}
                      <span className="sheet__sub">regla de recompra</span>
                    </Row>
                  )}
                  {Math.abs(st.computableEur - st.taxGainEur) >= 0.005 && (
                    <Row label="A declarar" tone={signed(st.computableEur)}>{money(st.computableEur, 'EUR', 2)}</Row>
                  )}
                </dl>
              </section>
            )}

            {inst?.notes && (
              <section className="sheet__section sheet__notes">
                <h3>Notas</h3>
                <p>{inst.notes}</p>
              </section>
            )}
          </div>
        )}
        {data === 'lotes' && (
          <>
            <p className="xp-tab__note muted small">Al vender salen primero los más antiguos.</p>
            <LotsTable t={t} unit={unit} cur={cur} fxRate={fxRate} valueEur={valueEur} compact={!wide} tiny={tiny} />
          </>
        )}
        {data === 'operaciones' && (
          <>
            <div className="xp-tab__actions">
              <button type="button" className="btn btn--small" onClick={() => onAddOperation({ ticker, broker: lastBroker })}>Otra operación</button>
            </div>
            {opGroups.length > 2 && (
              <div className="segmented segmented--small xp-tab__filter" role="group" aria-label="Filtrar operaciones">
                {opGroups.map(([v, label, n]) => (
                  <button key={v} type="button" className={opFilter === v ? 'on' : ''} aria-pressed={opFilter === v} onClick={() => setOpFilter(v)}>
                    {label}
                    <span className="count">{n}</span>
                  </button>
                ))}
              </div>
            )}
            <OperationsTable ops={shownOps} t={t} unit={unit} curOf={(o) => { const i = model.view.instruments.find((x) => x.ticker === o.ticker); return operationCurrency(o, i, i?.symbol ? quotes[i.symbol]?.currency : cur); }} onEdit={onEditOperation} compact={!wide} tiny={tiny} />
          </>
        )}
        {data === 'fondo' && composition && (
          <>
            <p className="xp-tab__note muted small">
              {composition.holdings.length} posiciones · {compositionSource(composition)}
            </p>
            <FundHoldings composition={composition} valueEur={valueEur} />
          </>
        )}
        {data === 'datos' && (
          <>
            {(isin || t.members.length > 1) && (
              <dl className="xp-tab__facts">
                {isin && <Row label="ISIN">{isin}</Row>}
                {t.members.length > 1 && <Row label="Agrupa">{t.members.join(' · ')}</Row>}
              </dl>
            )}
            <InstrumentForm key={ticker} model={model} ticker={ticker} compact />
          </>
        )}
      </div>
    </ValueShell>
  );
}

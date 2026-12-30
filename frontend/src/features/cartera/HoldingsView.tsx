import { shortCompany } from '../../lib/companyName.ts';
import { averageNativePrice, brokerShares, DEFAULT_SETTINGS, DEFAULT_TAG_NAMES, instrumentKind, localToday, sellMetrics, type CarteraRowBase, type ClosedRow, type HoldingRow } from '@/shared';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { useEffect, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useItems, useSettings } from '../../api/hooks.ts';
import { useSparklines } from '../../api/sparklines.ts';
import { sellListing } from './watchItem.ts';
import type { TypeFilter } from '../watchlist/TagFilters.tsx';
import { Icon } from '../../components/Icon.tsx';
import { useAccountPref } from '../../lib/accountPrefs.ts';
import { dayLabel, QuoteAge } from '../../components/QuoteAge.tsx';
import { avgPrice, MINOR_CURRENCY, money, qty, pct, price, shortDate } from '../../lib/format.ts';
import { Sparkline } from '../watchlist/Sparkline.tsx';
import { useEur } from './useEur.ts';
import { heldCount, signed, type CarteraModel } from './model.ts';
import { DataBar, SortTable, type Column } from './SortTable.tsx';

/** Importe con su porcentaje debajo; los dos con el color del importe (un +0,4 % no queda gris junto a +20 €). */
function Delta({ v, sub }: { v: number | null | undefined; sub?: number | null }) {
  const eur = useEur();
  return <div className="stack stack--right">
    <span className={`num delta ${signed(v)}`}>{eur(v)}</span>
    {sub !== undefined && <span className={`sub num delta ${signed(v)}`}>{pct(sub)}</span>}
  </div>;
}

/** Etiqueta pulsable de una fila (divisa o tipo): filtra la tabla por ella, como en Vigilar. */
export type CarteraTag = { kind: 'currency'; value: string } | { kind: 'type'; value: TypeFilter };
type OnTag = (tag: CarteraTag) => void;

function Tag({ tag, className, title, label, onTag }: { tag: CarteraTag; className: string; title: string; label: string; onTag?: OnTag }) {
  if (!onTag) return <span className={`badge ${className}`} title={title}>{label}</span>;
  return (
    <button
      type="button"
      className={`badge badge--btn ${className}`}
      title={`${title}Pulsa para ver solo ${label}`}
      onClick={(e) => {
        e.stopPropagation();
        onTag(tag);
      }}
    >
      {label}
    </button>
  );
}

function NameCell({ r, open, onOpen, onTag, quote, status }: { r: HoldingRow | ClosedRow; open?: boolean; onOpen: (ticker: string) => void; onTag?: OnTag; quote?: ReactNode; status?: ReactNode }) {
  const names = useSettings().data?.tagNames ?? DEFAULT_TAG_NAMES;
  const kind = instrumentKind(r.instrument ?? { ticker: r.ticker, name: r.name }, r.quote?.quoteType);
  const kindLabel = kind === 'ETF' ? names.etf : kind === 'FUND' ? 'Fondo' : null;
  return (
    <div className="with-logo">
    <CompanyLogo isin={r.instrument?.isin ?? r.quote?.isin} symbol={r.quote?.symbol} name={r.name} />
    <div className="stack">
      <button type="button" className="name name-btn" aria-expanded={open} onClick={(event) => {
        event.stopPropagation();
        onOpen(r.ticker);
      }}><span className="name-btn__text">{shortCompany(r.name)}</span></button>
      {quote}
      <span className="sub">
        <span className="ticker">{r.ticker}</span>
        {r.quote?.exchange && <span className="sub-exchange"> · {r.quote.exchange}</span>}
        {/* Solo la excepción, como en Vigilar: otra divisa o lo que no es una acción. */}
        {r.currency !== 'EUR' && <Tag
          tag={{ kind: 'currency', value: r.currency }}
          className="badge--fx"
          title={MINOR_CURRENCY[r.currency] ? `${MINOR_CURRENCY[r.currency]}. ` : ''}
          label={r.currency}
          onTag={onTag}
        />}
        {kindLabel && (
          <Tag
            tag={{ kind: 'type', value: kind as TypeFilter }}
            className={kind === 'ETF' ? 'badge--etf' : ''}
            title=""
            label={kindLabel}
            onTag={onTag}
          />
        )}
        {r.sector && <span className="muted sub-sector"> · {r.sector}</span>}
        {status}
      </span>
    </div>
    </div>
  );
}

/** «En cartera»: lo que tienes hoy, cuánto vale y cuánto llevas ganado con cada valor. */
type MobileCol = 'unrealized' | 'day' | 'historic';
const MOBILE_COLS: MobileCol[] = ['unrealized', 'day', 'historic'];
const MOBILE_COL_KEY = 'watchlist.cartera.columnaMovil';
const isMobileCol = (v: unknown) => MOBILE_COLS.some((id) => id === v);

export function HoldingsView({ model, onOpen, onTag, expanded }: { model: CarteraModel; onOpen: (ticker: string) => void; onTag?: OnTag; expanded?: (ticker: string, rows: CarteraRowBase[]) => ReactNode | null }) {
  const [savedCol, saveMobileCol] = useAccountPref<MobileCol>(MOBILE_COL_KEY, 'unrealized', isMobileCol);
  // Desde «Variación de hoy» del Resumen: ordenada por el día, y en el móvil con su columna, sin cambiar lo guardado.
  const navigate = useNavigate();
  const { pathname, state } = useLocation() as { pathname: string; state: { daySort?: 'asc' | 'desc' } | null };
  const [daySort] = useState(state?.daySort);
  // Solo al llegar: si se quedase en el historial, recargar o volver atrás pisaría el orden que se haya elegido después.
  useEffect(() => { if (state?.daySort) void navigate(pathname, { replace: true, state: null }); }, [pathname, state, navigate]);
  const [forced, setForced] = useState<MobileCol | null>(daySort ? 'day' : null);
  const mobileCol = forced ?? savedCol;
  const pickMobileCol = (col: MobileCol) => { setForced(null); saveMobileCol(col); };
  const eur = useEur();
  const { open, summary: s } = model.valuation;
  const day = dayLabel(open);
  const mobileLabels: Record<MobileCol, string> = { unrealized: 'Latente', day, historic: 'Total' };
  // Los precios de venta que tienes puestos en Vigilar: la fila avisa si ya ha llegado o le falta poco.
  const items = useItems().data;
  const bands = (useSettings().data ?? DEFAULT_SETTINGS).bands;
  const sellPill = (r: HoldingRow) => {
    const at = sellListing(r.listings, items, model.view.quotes);
    const st = at?.item ? sellMetrics(at.item, at.price, bands, localToday()).sellStatus : null;
    return st === 'reached' ? <span className="pill pill--sell">Zona de venta</span>
      : st === 'veryNear' ? <span className="pill pill--sell-near">Cerca de venta</span> : null;
  };
  const rows = [...open, ...model.valuation.transit];
  /** Lo que viaja de un fondo del que queda parte: la ficha se abre en la fila del fondo. */
  const second = (r: HoldingRow) => !!r.inTransit && open.some((x) => x.ticker === r.ticker);
  const held = heldCount(model.valuation);
  const symbols = open.map((r) => r.instrument?.symbol).filter((x): x is string => !!x);
  const sparks = useSparklines(symbols, '1y');
  const maxValue = Math.max(0, ...rows.map((r) => r.valueEur ?? 0));
  const maxHist = Math.max(0, ...rows.map((r) => Math.abs(r.historicEur ?? 0)));
  const income = (r: HoldingRow) => r.ledger.dividendsEur + r.ledger.otherIncomeEur;
  // % del día sobre el valor de ayer (valor − variación), como el del resumen.
  const dayPct = (r: HoldingRow) => (r.dayChangeEur != null && r.valueEur != null && r.valueEur - r.dayChangeEur > 0 ? r.dayChangeEur / (r.valueEur - r.dayChangeEur) : null);
  // El % del total va sobre todo lo invertido en el valor (`historicPct`): lo ya vendido y lo recibido por traspaso
  // también. En la fila de totales, la suma de esas bases: el dinero de un traspaso cuenta solo en el fondo de destino.
  const priced = rows.filter((r) => r.historicEur != null);
  const histSum = priced.reduce((t, r) => t + r.historicEur!, 0);
  const investedSum = priced.reduce((t, r) => t + r.ledger.investedEur, 0);
  const incomeSum = rows.reduce((t, r) => t + income(r), 0);

  const columns: Column<HoldingRow>[] = [
    {
      id: 'name',
      label: 'Valor',
      sort: (r) => r.name.toLowerCase(),
      // En el móvil no cabe la columna Precio: el precio de hoy va bajo el nombre (en escritorio se oculta).
      cell: (r, open) => <NameCell r={r} open={open} onOpen={onOpen} onTag={onTag} status={r.inTransit ? <span className="pill pill--moving">Traspaso en camino</span> : sellPill(r)} quote={r.price != null && (
        <span className="name-price num" title={r.quote?.source}>
          {price(r.price, r.currency)}
          {r.quote?.stale && (
            <span className="stale" title="Precio sin actualizar">
              <Icon name="alert" label="Precio sin actualizar" />
            </span>
          )}
        </span>
      )} />,
      // Sin el precio de alguno, el total es solo de los demás: se dice de cuántos.
      total: `Total · ${s.missing.length ? `${held - s.missing.length} de ` : ''}${held} ${held === 1 ? 'valor' : 'valores'}`,
    },
    {
      id: 'shares',
      label: 'Posición',
      align: 'right',
      title: 'Acciones que tienes y precio medio de compra (con comisiones, al cambio de cada compra)',
      sort: (r) => r.ledger.shares,
      cell: (r) => {
        if (r.inTransit) return <span className="muted">–</span>;
        const avg = averageNativePrice(r.ledger, r.currency, r.fxRate);
        const brokers = brokerShares(r.ledger);
        // Desde cuándo y en qué bróker: al pasar el ratón y en la ficha. En la fila, dos líneas.
        const detail = [
          ...brokers.map(([b, n]) => (brokers.length > 1 ? `${b}: ${qty(Math.round(n * 1e4) / 1e4)}` : `En ${b}`)),
          ...(r.ledger.cycleStart ? [`Desde ${shortDate(r.ledger.cycleStart)}`] : []),
        ].join('\n');
        return (
          <div className="stack stack--right" title={detail || undefined}>
            <span className="num">{qty(r.ledger.shares)}</span>
            {avg != null && <span className="sub num">medio {avgPrice(avg, r.currency)}</span>}
          </div>
        );
      },
    },
    {
      id: 'price',
      label: 'Precio',
      align: 'right',
      title: 'Precio actual y variación del día',
      sort: (r) => r.changePct,
      cell: (r) => (r.inTransit ? <span className="muted">–</span> :
        <div className="stack stack--right">
          <span className="num" title={r.quote?.source}>
            {price(r.price, r.currency)}
            {r.quote?.stale && (
              <span className="stale" title="Precio sin actualizar">
                <Icon name="alert" label="Precio sin actualizar" />
              </span>
            )}
          </span>
          {r.price == null ? <button type="button" className="link sub" onClick={(event) => {
            event.stopPropagation();
            onOpen(r.ticker);
          }}>{r.instrument?.symbol ? 'Revisar cotización' : 'Vincular cotización'}</button>
            : <span className="price-line">
              {r.quote?.asOf ? <span className="sub" title={`Valor liquidativo · ${r.quote.source ?? ''}`}>VL {shortDate(r.quote.asOf)}</span> : <QuoteAge quote={r.quote} />}
              <span className={`sub num delta ${signed(r.changePct && r.changePct * 100)}`}>{pct(r.changePct, 2)}</span>
            </span>}
        </div>
      ),
    },
    {
      id: 'spark',
      label: '1 año',
      title: 'Cotización de los últimos 12 meses; la línea discontinua es tu precio medio de compra',
      cell: (r) => (r.instrument?.symbol && !r.inTransit
        ? <Sparkline closes={sparks.data?.[r.instrument.symbol]} cost={averageNativePrice(r.ledger, r.currency, r.fxRate)} period="12 meses" currency={r.currency} />
        : <span className="muted">–</span>),
    },
    {
      id: 'value',
      label: 'Valoración',
      align: 'right',
      title: 'Valor de mercado en euros, lo que costaron las acciones que quedan (FIFO, con comisiones) y su peso en la cartera',
      sort: (r) => r.valueEur,
      cell: (r) => (
        <DataBar value={r.valueEur} max={maxValue}>
          <div className="stack stack--right">
            <span className="num">{eur(r.valueEur)}</span>
            <span className="sub num">
              {/* En móvil no cabe el coste: queda el peso. */}
              <span className="value-cost">coste {eur(r.ledger.costEur)}{r.weight != null && ' · '}</span>
              {r.weight != null && <span title="Peso en la cartera">{pct(r.weight, 1).replace('+', '')}</span>}
            </span>
          </div>
        </DataBar>
      ),
      total: (
        <div className="stack stack--right">
          <span className="num">{eur(s.valueEur)}</span>
          <span className="sub num">coste {eur(s.costEur)}</span>
        </div>
      ),
    },
    {
      id: 'unrealized',
      label: 'Latente',
      align: 'right',
      title: 'Plusvalía si vendieras hoy: valor − coste',
      sort: (r) => r.unrealizedPct,
      cell: (r) => <Delta v={r.unrealizedEur} sub={r.unrealizedPct} />,
      total: <Delta v={s.unrealizedEur} sub={s.costEur ? s.unrealizedEur / s.costEur : null} />,
    },
    {
      id: 'day',
      label: day,
      align: 'right',
      title: 'Lo que ha ganado o perdido la posición en la sesión, en euros (con el cambio de divisa)',
      sort: (r) => r.dayChangeEur,
      cell: (r) => <Delta v={r.dayChangeEur} sub={dayPct(r)} />,
      total: <Delta v={s.dayChangeEur} sub={s.dayChangePct} />,
    },
    {
      id: 'historic',
      label: 'Total',
      align: 'right',
      title: 'Todo lo ganado con este valor desde la primera compra (latente + ventas + cobros) y su % sobre todo lo invertido en él',
      sort: (r) => r.historicEur,
      cell: (r) => {
        const inc = income(r);
        const sinceOpen = r.ledger.incomeSinceOpenEur;
        const detail = [
          `Latente ${money(r.unrealizedEur, 'EUR', 2)}`,
          `Ventas ${money(r.ledger.realizedEur, 'EUR', 2)}`,
          `Cobros ${money(inc, 'EUR', 2)}`,
          ...(sinceOpen > 0 && r.ledger.costEur > 0 && r.ledger.cycleStart
            ? [`Cobros desde ${shortDate(r.ledger.cycleStart)}: ${pct(sinceOpen / r.ledger.costEur, 1).replace('+', '')} sobre el coste`]
            : []),
        ].join('\n');
        return (
          <span title={detail}>
            <DataBar value={r.historicEur} max={maxHist}>
              <Delta v={r.historicEur} sub={r.historicPct} />
            </DataBar>
          </span>
        );
      },
      total: <span title={`Cobros ${money(incomeSum, 'EUR', 2)}`}><Delta v={histSum} sub={investedSum > 0 ? histSum / investedSum : null} /></span>,
    },
  ];

  if (!rows.length) return <p className="empty">No tienes ningún valor en cartera ahora mismo.</p>;
  return (
    <>
      {/* En el móvil caben tres columnas: la tercera la elige uno (Latente, la del día o Total). Con más ancho salen todas. */}
      <div className="segmented segmented--small cartera-open__pick" role="group" aria-label="Qué cifra ver en el móvil">
        {MOBILE_COLS.map((id) => (
          <button key={id} type="button" className={mobileCol === id ? 'on' : undefined} aria-pressed={mobileCol === id} onClick={() => pickMobileCol(id)}>
            {mobileLabels[id]}
          </button>
        ))}
      </div>
      <SortTable
        rows={rows}
        columns={columns}
        rowKey={(r) => (second(r) ? `${r.ticker}|camino` : r.ticker)}
        storageKey="watchlist.cartera.orden.abiertas"
        defaultSort={{ id: 'value', dir: 'desc' }}
        openingSort={daySort && { id: 'day', dir: daySort }}
        className={`cartera-compact cartera-open show-${mobileCol}`}
        onRowClick={(r) => onOpen(r.ticker)}
        expanded={expanded && ((r, sorted) => (second(r) ? null : expanded(r.ticker, sorted.filter((x) => !second(x)))))}
      />
    </>
  );
}

/** «Cerradas»: valores que ya no tienes, con lo que ganaste o perdiste en total. */
export function ClosedView({ model, onOpen, onTag, expanded }: { model: CarteraModel; onOpen: (ticker: string) => void; onTag?: OnTag; expanded?: (ticker: string, rows: CarteraRowBase[]) => ReactNode | null }) {
  const eur = useEur();
  const { closed } = model.valuation;
  const max = Math.max(0, ...closed.map((r) => Math.abs(r.totalEur)));
  const sum = (f: (r: ClosedRow) => number) => closed.reduce((s, r) => s + f(r), 0);
  const columns: Column<ClosedRow>[] = [
    { id: 'name', label: 'Valor', sort: (r) => r.name.toLowerCase(), cell: (r, open) => <NameCell r={r} open={open} onOpen={onOpen} onTag={onTag} />, total: `Total · ${closed.length} ${closed.length === 1 ? 'valor' : 'valores'}` },
    {
      id: 'dates',
      label: 'Periodo',
      sort: (r) => r.ledger.lastDate,
      cell: (r) => (
        <span className="num">
          {shortDate(r.ledger.firstDate)} – {shortDate(r.ledger.lastDate)}
        </span>
      ),
    },
    {
      id: 'bought',
      label: 'Invertido',
      align: 'right',
      sort: (r) => r.ledger.boughtEur,
      cell: (r) => {
        // Coste que entró (+) o salió (−) por traspaso: no es una compra, pero sí base del % de la columna siguiente.
        const transferred = r.ledger.investedEur - r.ledger.boughtEur;
        return (
          <div className="stack stack--right">
            <span className="num">{eur(r.ledger.boughtEur)}</span>
            {Math.abs(transferred) >= 0.005 && (
              <span className="sub num" title="Coste de las participaciones que llegaron o se fueron por traspaso: cuenta en el porcentaje">
                {transferred > 0 ? '+' : '−'}{eur(Math.abs(transferred))} por traspaso
              </span>
            )}
          </div>
        );
      },
    },
    {
      id: 'realized',
      label: 'Ventas',
      align: 'right',
      title: 'Resultado de las ventas (precio de venta − coste FIFO)',
      sort: (r) => r.ledger.realizedEur,
      cell: (r) => <Delta v={r.ledger.realizedEur} sub={r.ledger.investedEur > 0 ? r.ledger.realizedEur / r.ledger.investedEur : null} />,
      total: <Delta v={sum((r) => r.ledger.realizedEur)} />,
    },
    {
      id: 'income',
      label: 'Cobros',
      align: 'right',
      sort: (r) => r.ledger.dividendsEur + r.ledger.otherIncomeEur,
      cell: (r) => <span className="num">{eur(r.ledger.dividendsEur + r.ledger.otherIncomeEur)}</span>,
      total: <span className="num">{money(sum((r) => r.ledger.dividendsEur + r.ledger.otherIncomeEur), 'EUR', 2)}</span>,
    },
    {
      id: 'total',
      label: 'Total',
      align: 'right',
      sort: (r) => r.totalEur,
      cell: (r) => (
        <DataBar value={r.totalEur} max={max}>
          <span className={`num delta ${signed(r.totalEur)}`}>{eur(r.totalEur)}</span>
        </DataBar>
      ),
      total: <Delta v={sum((r) => r.totalEur)} />,
    },
  ];
  if (!closed.length) return <p className="empty">Todavía no has cerrado ninguna posición.</p>;
  return (
    <SortTable
      rows={closed}
      columns={columns}
      rowKey={(r) => r.ticker}
      storageKey="watchlist.cartera.orden.cerradas"
      defaultSort={{ id: 'total', dir: 'desc' }}
      className="cartera-compact cartera-closed"
      onRowClick={(r) => onOpen(r.ticker)}
      expanded={expanded && ((r, rows) => expanded(r.ticker, rows))}
    />
  );
}

import { useStableColumns } from '../../lib/useStableColumns.ts';
import { isPrivate, usePrivate } from '../../lib/privacy.ts';
import { MOBILE, useMedia } from '../../lib/useMedia.ts';
import { bringRow, neighboursOf, slideTo } from '../../lib/valueSwipe.ts';
import { DEFAULT_STATUS_NAMES, DEFAULT_TAG_NAMES, displayTicker, isMuted, localToday, MAX_BUY_LEVELS, type HoldingRow, type LevelView, type WatchlistRow } from '@/shared';
import { sellStatusName } from './sell.ts';
import { DEFAULT_SORT, nearestGap, nextSort, savedSort, type SortDir } from './order.ts';
import { LOCALE } from '../../lib/locale.ts';
import { useSettings } from '../../api/hooks.ts';
import { shortCompany } from '../../lib/companyName.ts';
import { hasOrder, orderExpired, type Side } from './side.ts';
import { secondGap, shownLevels, shownTitle } from './shownLevels.ts';
import { sameRow, sameShallow } from './rowEquality.ts';
import { Fragment, memo, startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState, Suspense, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { dismissToast, toast } from '../../components/feedback.tsx';
import { confirmLeave } from '../../components/unsaved.ts';
import { Icon } from '../../components/Icon.tsx';
import { QuoteAge } from '../../components/QuoteAge.tsx';
import { ExtQuote, extPhase, extTitle } from '../../components/SessionMark.tsx';
import { TagName } from '../../components/TagName.tsx';
import {
  compact,
  firstInvalidNumber,
  MINOR_CURRENCY,
  money,
  num,
  parseDecimal,
  pct,
  price,
  RECOMMENDATION_ES,
  shortDate, qty,
} from '../../lib/format.ts';
import { KEY_DATE_LABEL, upcoming } from '../../lib/keyDates.ts';
import { useAccountPref } from '../../lib/accountPrefs.ts';
import { preloadQuietly } from '../../lib/missingChunk.ts';
import { PerInfo } from './PerInfo.tsx';
import { NoteCell } from './NoteCell.tsx';
import { HoldingInfo, holdingFinder } from './HoldingInfo.tsx';
import { Sparkline } from './Sparkline.tsx';
import { retryableLazy, SectionBoundary } from '../../lib/sectionBoundary.tsx';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { TickerRail, type RailItem } from './TickerRail.tsx';
import { flushSync } from 'react-dom';
import { useWidth } from '../../lib/useWidth.ts';

// La ficha, con su gráfico y sus datos, no hace falta para pintar la lista: se baja justo después.
const loadValue = () => import('./ValueExpanded.tsx').then((m) => ({ default: m.ValueExpanded }));
const ValueExpanded = retryableLazy(loadValue);
/** Es solo por adelantar: si no baja, la app no se recarga. */
export const preloadValue = () => void preloadQuietly(loadValue);

/** Lo que necesitan las celdas además de la fila (exportado: la portada pinta filas con estas mismas celdas). */
export interface CellCtx {
  base: string;
  onTag: (tag: Tag) => void;
  sparks: Record<string, number[]> | undefined;
  /** Despliega o recoge la vista ampliada del valor. */
  onToggle: (row: WatchlistRow) => void;
  isOpen: (row: WatchlistRow) => boolean;
  /** Cambia (o quita, con null) un precio de compra o, con `side: 'sell'`, uno de venta. */
  onSaveLevel: (row: WatchlistRow, index: number, value: number | null, side?: 'buy' | 'sell') => void;
  /** Posición en la cartera del valor, si la tiene (solo en las listas propias). */
  holdingOf: (row: WatchlistRow) => HoldingRow | undefined;
}

export interface Column {
  id: string;
  label: string;
  /** Encabezado de grupo (fila superior de la cabecera). */
  group?: string;
  title?: string;
  align?: 'right' | 'center';
  sort?: (r: WatchlistRow) => number | string | null;
  cell: (r: WatchlistRow, ctx: CellCtx) => ReactNode;
  /** Oculta por defecto: se activa en Ajustes → Aspecto → Columnas. */
  optional?: boolean;
}

/** El consenso es una media: más de dos decimales es ruido (igual que en la ficha). */
const cents = (v: number | null | undefined) => (v == null ? v : Math.round(v * 100) / 100);

const nextEvent = (r: WatchlistRow) => upcoming(r)[0];

/** Etiqueta pulsable de una fila (divisa o tipo) que activa el filtro correspondiente. */
export type Tag = { kind: 'currency'; value: string } | { kind: 'type'; value: 'ETF' | 'EQUITY' };



function TagButton({ tag, className, title, onTag }: { tag: Tag; className: string; title?: string; onTag: (t: Tag) => void }) {
  const names = useSettings().data?.tagNames ?? DEFAULT_TAG_NAMES;
  return (
    <button
      type="button"
      className={`badge badge--btn ${className}`}
      title={title ?? 'Filtrar por esta etiqueta'}
      onClick={(e) => {
        e.stopPropagation();
        onTag(tag);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {tag.kind === 'type' ? (tag.value === 'ETF' ? names.etf : names.equity) : tag.value}
    </button>
  );
}

/** Precio de compra editable en la propia celda: clic para cambiarlo, Enter guarda, Esc cancela. */
function LevelCell({ row, index, onSave, side = 'buy' }: { row: WatchlistRow; index: number; onSave: CellCtx['onSaveLevel']; side?: 'buy' | 'sell' }) {
  const sell = side === 'sell';
  const levels = sell ? (row.metrics.sellLevels ?? []) : row.metrics.levels;
  const level: LevelView | undefined = levels[index];
  const names = useSettings().data?.statusNames ?? DEFAULT_STATUS_NAMES;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  /** El aviso de «no es un precio»: se quita en cuanto se guarda uno bueno. */
  const invalid = useRef<number | null>(null);
  const cell = useRef<HTMLButtonElement>(null);
  const back = () => requestAnimationFrame(() => cell.current?.focus());
  // Solo se puede añadir el siguiente nivel libre (no dejar huecos: 1, 2, 3).
  const canAdd = !level && index === levels.length;
  const what = sell ? 'Venta' : 'Compra';
  // La venta va siempre con su color, para no confundirla con una compra.
  const pillClass = !level ? '' : !sell || level.status === 'unknown' ? `pill--${level.status}`
    : level.status === 'reached' ? 'pill--sell' : level.status === 'veryNear' ? 'pill--sell-near' : 'pill--sell-far';
  const statusName = !level || level.status === 'unknown' ? undefined : sell ? sellStatusName(level.status, names) : names[level.status];

  const [bad, setBad] = useState(false);
  const start = () => {
    setBad(false);
    setValue(level ? String(level.price).replace('.', ',') : '');
    setEditing(true);
  };
  const forget = () => {
    if (invalid.current != null) dismissToast(invalid.current);
    invalid.current = null;
    setBad(false);
  };
  const commit = (onInvalid: 'close' | 'keep' = 'close') => {
    // Solo la celda vacía quita el precio: «45,2 USD» no es un número y antes lo borraba sin decir nada.
    if (firstInvalidNumber([value])) {
      if (invalid.current != null) dismissToast(invalid.current);
      invalid.current = toast(`«${value.trim()}» no es un precio. Escribe solo el número.`, { kind: 'error' });
      setBad(onInvalid === 'keep');
      if (onInvalid === 'close') setEditing(false);
      return;
    }
    forget();
    setEditing(false);
    const n = parseDecimal(value);
    if (n === (level?.price ?? null)) return;
    onSave(row, index, n, side);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { commit('keep'); back(); } // si está mal, se puede corregir sin volver a escribirlo
    else if (e.key === 'Escape') {
      e.stopPropagation();
      forget();
      setEditing(false);
      back();
    }
  };

  if (editing) {
    return (
      // Lo que había sigue ocupando su sitio, invisible: así la columna no cambia de ancho.
      <span className="cell-editing">
        <span aria-hidden className={level ? 'cell-edit stack stack--right' : 'cell-add'}>
          {level ? <><span className="num">{price(level.price, row.quote?.currency)}</span><span className={`pill ${pillClass}`}>{pct(level.distancePct)}</span></> : <span className="cell-add__text">Añadir</span>}
        </span>
      <input
        className="cell-input"
        inputMode="decimal"
        autoFocus
        aria-invalid={bad || undefined}
        aria-label={`${what} ${index + 1} de ${row.item.name ?? row.item.symbol} (vacío para quitarla)`}
        value={value}
        onFocus={(e) => e.target.select()}
        onChange={(e) => { setValue(e.target.value); setBad(false); }}
        onKeyDown={onKey}
        onBlur={() => commit()}
        onDoubleClick={(e) => e.stopPropagation()}
      />
      </span>
    );
  }
  if (!level) {
    return canAdd ? (
      <button ref={cell} type="button" className="cell-add" onClick={start} onDoubleClick={(e) => e.stopPropagation()} title={`Añadir precio de ${sell ? 'venta' : 'compra'}`} aria-label={`Añadir ${what.toLowerCase()} ${index + 1}`}>
        <span className="cell-add__text">Añadir</span>
      </button>
    ) : (
      null
    );
  }
  return (
    <button
      ref={cell}
      type="button"
      className="cell-edit stack stack--right"
      onClick={start}
      onDoubleClick={(e) => e.stopPropagation()}
      aria-label={`Cambiar ${what.toLowerCase()} ${index + 1}: ${price(level.price, row.quote?.currency)}${statusName ? `, ${pct(level.distancePct)}, ${statusName}` : ''}`}
    >
      <span className="num">{price(level.price, row.quote?.currency)}</span>
      <span className={`pill ${pillClass}`} title={statusName}>
        {level.status === 'reached' ? '✓ ' : ''}
        {pct(level.distancePct)}
      </span>
    </button>
  );
}

/** Una orden del banco en la columna Orden: «Compra @ 10,00 €» o «Venta @ 12,00 €», con su plazo debajo. */
function OrderBadge({ side, expired, price: p, until, daysLeft, currency }: {
  side: 'buy' | 'sell'; expired: boolean; price: number | null; until: string | null; daysLeft: number | null; currency?: string | null;
}) {
  return (
    <>
      <span className={`badge ${expired ? 'badge--danger' : 'badge--order'}`}>
        {side === 'buy' ? 'Compra' : 'Venta'}{expired ? ' caducada' : ''} {p != null && `@ ${price(p, currency)}`}
      </span>
      {until && (
        <span className="sub">
          hasta {shortDate(until)}
          {daysLeft != null && daysLeft >= 0 && ` · ${daysLeft} d`}
        </span>
      )}
    </>
  );
}

function Upside({ value }: { value: number | null }) {
  if (value == null) return null;
  return <span className={`delta ${value > 0 ? 'up' : value < 0 ? 'down' : ''}`}>{pct(value, 0)}</span>;
}

/**
 * Fase del mercado que se marca junto al precio: punto verde con la sesión abierta; sol o luna en la preapertura y
 * después del cierre (`ExtQuote`). Cerrado (o desconocido) no lleva marca: así no añade ruido.
 */
const MARKET_MARK: Record<string, { cls: string; label: string }> = {
  REGULAR: { cls: 'mkt--open', label: 'Mercado abierto' },
};

/**
 * Al desplegar un valor, su fila sube hasta quedar justo debajo de la cabecera fija, con el gráfico a la vista.
 * Espera a que se pinte el despliegue para medir bien.
 */
/** La fila del valor o, si está oculta (escritorio con el detalle abierto), el propio detalle. */
function anchorOf(id: number) {
  const row = document.getElementById(`fila-${id}`);
  return row?.getClientRects().length ? row : document.getElementById(`detalle-${id}`);
}

/** Igual que `scrollToRow`, pero al momento y sin animar: para colocar la página dentro de una transición. */
function snapToRow(id: number) {
  const row = anchorOf(id);
  if (!row) return;
  const header = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
  window.scrollBy({ top: row.getBoundingClientRect().top - Math.max(0, header), behavior: 'instant' });
}

function scrollToRow(id: number) {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const row = anchorOf(id);
      if (!row) return;
      const header = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
      // Pegada a la cabecera, sin hueco: si no, asoma el borde de la fila anterior y se ve una doble línea.
      const delta = row.getBoundingClientRect().top - Math.max(0, header);
      if (Math.abs(delta) < 2) return;
      const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollBy({ top: delta, behavior: smooth ? 'smooth' : 'auto' });
      // Al abrir, la cabecera de la tabla se oculta y todo sube un poco: al acabar se ajusta lo que falte.
      let done = false;
      const fix = () => {
        if (done) return;
        done = true;
        window.removeEventListener('scrollend', fix);
        const again = anchorOf(id);
        const top = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
        const rest = again ? again.getBoundingClientRect().top - Math.max(0, top) : 0;
        if (Math.abs(rest) >= 2) window.scrollBy({ top: rest, behavior: 'auto' });
      };
      window.addEventListener('scrollend', fix);
      window.setTimeout(fix, 1200);
    }),
  );
}

/** Nivel de compra en la fila del móvil: precio y distancia, sin edición (se edita en la ficha). */
/** Precio de una celda estrecha: desde 10.000 sin decimales, que se montaban sobre la columna de al lado. */
const cellPrice = (v: number | null | undefined, currency?: string | null) =>
  price(v != null && Math.abs(v) >= 10_000 ? Math.round(v) : v, currency).replace(/,00(?=\D*$)/, (m) => (v != null && Math.abs(v) >= 10_000 ? '' : m));

export function MobileLevel({ row, index, mark }: { row: WatchlistRow; index: number; mark?: boolean }) {
  const level: LevelView | undefined = row.metrics.levels[index];
  if (!level) return <span className="muted">–</span>;
  return (
    <span className="stack stack--right">
      <span className="num">{cellPrice(level.price, row.quote?.currency)}</span>
      <span className={`pill pill--${level.status}`}>
        {mark && <b className="pill__mark">C{index + 1}</b>}
        {level.status === 'reached' ? '✓ ' : ''}
        {pct(level.distancePct)}
      </span>
    </span>
  );
}

/** Uno de los dos precios de la fila del móvil y la tableta: el de venta lo dice, porque comparte columna con los de compra. */
function ShownLevelCell({ row, column, view }: { row: WatchlistRow; column: 0 | 1; view: Side }) {
  const shown = shownLevels(row, view)[column];
  if (!shown) return <span className="muted">–</span>;
  const { side, index, level } = shown;
  if (side === 'buy') return <MobileLevel row={row} index={index} mark={view === 'all'} />;
  return (
    <span className="stack stack--right">
      <span className="num">{cellPrice(level.price, row.quote?.currency)}</span>
      <span className={`pill ${level.status === 'reached' ? 'pill--sell' : level.status === 'veryNear' ? 'pill--sell-near' : 'pill--sell-far'}`}>
        {view === 'all' ? <b className="pill__mark">V{index + 1}</b> : <span className="sr-only">Venta {index + 1}: </span>}
        {/* Al llegar basta con decirlo; hasta entonces, lo que le falta por subir. */}
        {level.status === 'reached' ? `✓ ${pct(level.distancePct)}` : pct(level.distancePct)}
      </span>
    </span>
  );
}

export function PriceCell({ row }: { row: WatchlistRow }) {
  const { quote } = row;
  const mkt = quote && !quote.stale && quote.marketState ? MARKET_MARK[quote.marketState] : undefined;
  return (
    <div className="stack stack--right">
      <span className="num strong">
        {mkt && <span className={`mkt ${mkt.cls}`} role="img" aria-label={mkt.label} title={`${mkt.label}${quote?.exchange ? ` · ${quote.exchange}` : ''}`} />}
        {cellPrice(quote?.price, quote?.currency)}
        {quote?.stale && (
          <span className="stale" title={`Sin actualizar: dato guardado del ${new Date(quote.fetchedAt).toLocaleString(LOCALE)}`}>
            <Icon name="alert" label="Dato sin actualizar" />
          </span>
        )}
      </span>
      {quote?.changePct != null && (
        <span className={`delta ${quote.changePct > 0 ? 'up' : quote.changePct < 0 ? 'down' : ''}`}>
          {pct(quote.changePct, 2)}
        </span>
      )}
      <ExtQuote quote={quote} iconAlone />
      <QuoteAge quote={quote} />
    </div>
  );
}

/** Columnas de la tabla; la portada usa las mismas celdas con los datos de la demo. */
export const columns: Column[] = [
  {
    id: 'name',
    label: 'Valor',
    sort: (r) => (r.item.name ?? r.item.symbol).toLowerCase(),
    cell: (r, { base, onTag, onToggle, isOpen }) => {
      const { item, quote } = r;
      return (
        <div className="with-logo">
        <CompanyLogo isin={item.isin ?? quote?.isin} symbol={item.symbol} name={item.name ?? displayTicker(item)} />
        <div className="stack">
          <button
            type="button"
            className="name name-btn"
            title={`${item.name ?? item.symbol} · ${isOpen(r) ? 'recoger el detalle' : 'ver el detalle'}`}
            aria-expanded={isOpen(r)}
            aria-controls={`detalle-${item.id}`}
            onClick={() => onToggle(r)}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            {/* El recorte va en un elemento de dentro: Safari no recorta por líneas el texto directo de un botón. */}
            <span className="name-btn__text">{shortCompany(item.name ?? item.symbol)}</span>
          </button>
          <span className="sub">
            <span className="ticker" title={[item.isin ?? quote?.isin, `Cotización: ${item.symbol}`].filter(Boolean).join(' · ')}>
              {displayTicker(item)}
            </span>
            {quote?.exchange && <span className="sub-exchange"> · {quote.exchange}</span>}
            {/* Solo la excepción: otra divisa o lo que no es una acción. Los demás se filtran en Filtros. */}
            {quote?.currency && quote.currency !== base && (
              <TagButton
                tag={{ kind: 'currency', value: quote.currency }}
                className="badge--fx"
                title={`${MINOR_CURRENCY[quote.currency] ? MINOR_CURRENCY[quote.currency] + '. ' : ''}Pulsa para ver solo ${quote.currency}`}
                onTag={onTag}
              />
            )}
            {quote?.quoteType === 'ETF' && (
              <TagButton
                tag={{ kind: 'type', value: 'ETF' }}
                className="badge--etf"
                title="Pulsa para ver solo ETF"
                onTag={onTag}
              />
            )}
            {isMuted(item.mutedUntil, localToday()) && (
              <span
                className="badge badge--muted"
                title={item.mutedUntil === 'always' ? 'Avisos silenciados' : `Avisos silenciados hasta el ${shortDate(item.mutedUntil)}`}
              >
                <TagName k="muted" />
              </span>
            )}
          </span>
        </div>
        </div>
      );
    },
  },
  {
    id: 'price',
    label: 'Hoy',
    align: 'right',
    sort: (r) => r.quote?.changePct ?? null,
    title: 'Ordena por variación (%)',
    cell: (r) => <PriceCell row={r} />,
  },
  {
    id: 'trend',
    label: 'Tendencia 3 m',
    title: 'Evolución de los últimos 3 meses',
    cell: (r, { sparks }) => <Sparkline closes={sparks?.[r.item.symbol]} level={r.item.buyPrices[0] ?? r.item.sellPrices?.[0]} currency={r.quote?.currency} />,
  },
  ...Array.from({ length: MAX_BUY_LEVELS }, (_, i): Column => ({
    id: `level${i}`,
    label: `${i + 1}`,
    group: 'Precios de compra',
    title: `Ordena por distancia a la compra ${i + 1}`,
    align: 'right',
    sort: (r) => r.metrics.levels[i]?.distancePct ?? null,
    cell: (r, { onSaveLevel }) => <LevelCell row={r} index={i} onSave={onSaveLevel} />,
  })),
  ...Array.from({ length: MAX_BUY_LEVELS }, (_, i): Column => ({
    id: `sell${i}`,
    label: `${i + 1}`,
    group: 'Precios de venta',
    title: `Ordena por distancia a la venta ${i + 1}`,
    align: 'right',
    // Al revés que la compra: lo que falta por subir es positivo y lo que ya está en zona, negativo. Con el signo
    // cambiado, el primer clic (de mayor a menor) deja arriba lo que está en zona y después lo más cercano, como en compra.
    sort: (r) => {
      const d = r.metrics.sellLevels?.[i]?.distancePct;
      return d == null ? null : -d;
    },
    cell: (r, { onSaveLevel }) => <LevelCell row={r} index={i} onSave={onSaveLevel} side="sell" />,
  })),
  {
    id: 'broker',
    label: 'Bróker',
    group: 'Objetivos',
    align: 'right',
    optional: true,
    sort: (r) => r.metrics.upsideBrokerPct,
    cell: ({ item, metrics, quote }) =>
      item.brokerTarget == null ? (
        <span className="muted">–</span>
      ) : (
        <div className="stack stack--right">
          <span className="num">
            {price(item.brokerTarget, quote?.currency)} <Upside value={metrics.upsideBrokerPct} />
          </span>
          {item.brokerName && <span className="sub">{item.brokerName}</span>}
        </div>
      ),
  },
  {
    id: 'consensus',
    label: 'Consenso',
    group: 'Objetivos',
    align: 'right',
    optional: true,
    sort: (r) => r.metrics.upsideConsensusPct,
    cell: ({ targets, metrics, quote }) =>
      targets?.mean == null ? (
        <span className="muted">–</span>
      ) : (
        <div
          className="stack stack--right"
          title={`Media ${price(cents(targets.mean), quote?.currency)} · mediana ${price(cents(targets.median), quote?.currency)} · rango ${price(targets.low, quote?.currency)}–${price(targets.high, quote?.currency)}`}
        >
          <span className="num">
            {price(cents(targets.mean), quote?.currency)} <Upside value={metrics.upsideConsensusPct} />
          </span>
          <span className="sub">
            {targets.analysts ?? '?'} analistas
            {targets.recommendation && targets.recommendation !== 'none' && ` · ${RECOMMENDATION_ES[targets.recommendation] ?? targets.recommendation}`}
          </span>
        </div>
      ),
  },
  {
    id: 'events',
    label: 'Fechas clave',
    group: 'Datos',
    optional: true,
    title: 'Próxima presentación de resultados y próxima fecha ex-dividendo',
    sort: (r) => nextEvent(r)?.days ?? null,
    cell: (r) => {
      const ev = upcoming(r);
      if (!ev.length) return <span className="muted">–</span>;
      return (
        <div className="stack">
          {ev.map((e) => (
            <span key={e.kind} className={e.days <= 7 ? 'event event--soon' : 'event'}>
              {KEY_DATE_LABEL[e.kind]} {shortDate(e.date)}
              {' '}<span className="muted">· {e.days === 0 ? 'hoy' : `${e.days} d`}</span>
            </span>
          ))}
        </div>
      );
    },
  },
  {
    id: 'mcap',
    label: 'Capitaliz.',
    group: 'Datos',
    optional: true,
    align: 'right',
    title: 'Capitalización bursátil en la divisa del valor',
    sort: (r) => r.targets?.marketCap ?? null,
    cell: ({ targets, quote }) => (
      <span className="num">{compact(targets?.marketCap, quote?.currency === 'GBp' ? 'GBP' : quote?.currency)}</span>
    ),
  },
  {
    id: 'shares',
    label: 'Acciones',
    group: 'Compra prevista',
    align: 'right',
    sort: (r) => r.metrics.shares,
    cell: ({ item, metrics }, { base }) => (
      <div className="stack stack--right" title={metrics.sharesCalc != null && !isPrivate() ? `Calculado: ${money(metrics.investAmount, base)} / precio de entrada = ${Number.isInteger(metrics.shares) ? num(metrics.sharesCalc, 1) : qty(metrics.shares)}` : undefined}>
        <span className="num">{metrics.shares != null ? qty(metrics.shares) : num(metrics.shares)}</span>
        {item.sharesOverride != null && <span className="sub">a mano</span>}
      </div>
    ),
  },
  {
    id: 'net',
    label: 'Importe',
    group: 'Compra prevista',
    align: 'right',
    sort: (r) => r.metrics.netBase,
    title: 'Acciones × precio de entrada',
    cell: ({ metrics, quote }, { base }) => (
      <div className="stack stack--right">
        <span className="num">{money(metrics.netBase, base)}</span>
        {quote?.currency && quote.currency !== base && metrics.netNative != null && (
          <span className="sub">{money(metrics.netNative, quote.currency)}</span>
        )}
      </div>
    ),
  },
  {
    id: 'diff',
    label: 'Ahorro',
    group: 'Compra prevista',
    align: 'right',
    sort: (r) => r.metrics.diffBase,
    title: 'Lo que ahorras frente a comprar hoy: acciones × (precio actual − precio de entrada)',
    cell: ({ metrics }, { base }) => <span className="num">{metrics.diffBase != null && metrics.diffBase > 0 ? money(metrics.diffBase, base) : '–'}</span>,
  },
  {
    id: 'order',
    label: 'Orden',
    title: 'Órdenes puestas en el banco: de compra y de venta. Ordena por la que caduca antes',
    sort: (r) => {
      const days = [
        r.item.orderActive ? (r.metrics.orderDaysLeft ?? 9999) : null,
        r.item.sellOrderActive ? (r.metrics.sellOrderDaysLeft ?? 9999) : null,
      ].filter((d): d is number => d != null);
      return days.length ? Math.min(...days) : null;
    },
    cell: ({ item, metrics, quote }) =>
      item.orderActive || item.sellOrderActive ? (
        <div className="stack">
          {item.orderActive && (
            <OrderBadge side="buy" expired={metrics.orderExpired} price={item.orderPrice} until={item.orderUntil}
              daysLeft={metrics.orderDaysLeft} currency={quote?.currency} />
          )}
          {item.sellOrderActive && (
            <OrderBadge side="sell" expired={metrics.sellOrderExpired} price={item.sellOrderPrice} until={item.sellOrderUntil}
              daysLeft={metrics.sellOrderDaysLeft} currency={quote?.currency} />
          )}
        </div>
      ) : null,
  },
  {
    id: 'notes',
    label: 'Notas',
    title: 'Notas del valor y, si lo tienes en cartera, el resumen de la posición',
    cell: (r, { holdingOf }) => {
      const h = holdingOf(r);
      if (!h && !r.item.notes) return null;
      return (
        <span className="info-icons">
          {h && <HoldingInfo h={h} />}
          {r.item.notes && <NoteCell note={r.item.notes} />}
        </span>
      );
    },
  },
  {
    id: 'per',
    label: 'PER',
    group: 'Valoración',
    optional: true,
    align: 'right',
    title: 'Precio / beneficio de los últimos 12 meses',
    sort: (r) => r.targets?.trailingPE ?? null,
    cell: ({ targets, quote, metrics }) => (
      <PerInfo
        pe={targets?.trailingPE}
        current={quote?.price}
        levels={metrics.levels.map((l) => l.price)}
        currency={quote?.currency}
      />
    ),
  },
  {
    id: 'yield',
    label: 'Rent. div.',
    group: 'Valoración',
    optional: true,
    align: 'right',
    title: 'Rentabilidad por dividendo anual al precio actual',
    sort: (r) => r.targets?.dividendYield ?? null,
    cell: ({ targets }) => (
      <span className="num">{targets?.dividendYield ? pct(targets.dividendYield).replace('+', '') : '–'}</span>
    ),
  },
];

/** Punto del carril: primero lo que ya está en zona, luego lo que está muy cerca o cerca. */
function railSignal({ metrics: { status, sellStatus } }: WatchlistRow): RailItem['signal'] {
  if (sellStatus === 'reached') return 'sell';
  if (status === 'reached' || status === 'veryNear') return status;
  if (sellStatus === 'veryNear') return 'sellNear';
  return status === 'near' ? 'near' : null;
}

/** Nombre completo de cada columna (para Ajustes y para la vista en tarjetas). */
const fullLabel = (c: Column) =>
  c.group === 'Precios de compra' ? `Compra ${c.label}`
    : c.group === 'Precios de venta' ? `Venta ${c.label}`
      : c.group === 'Objetivos' ? `Objetivo ${c.label.toLowerCase()}` : c.label;

function compare(a: number | string | null, b: number | string | null, dir: SortDir) {
  if (a == null && b == null) return 0;
  if (a == null) return 1; // vacíos siempre al final
  if (b == null) return -1;
  const r = typeof a === 'string' ? a.localeCompare(String(b), 'es') : a - (b as number);
  return dir === 'asc' ? r : -r;
}

interface Props {
  rows: WatchlistRow[];
  listId: number;
  baseCurrency: string;
  blink: boolean;
  hiddenColumns: string[];
  extraColumns: string[];
  sparks: Record<string, number[]> | undefined;
  onEdit: (row: WatchlistRow) => void;
  /** Cómo se llama la variación de esta lista: «Hoy» o «Última sesión». */
  day: string;
  /** «Visitados»: la fila abre la ficha previa (nada que editar) en vez de desplegarse; `among`, los de la lista en su orden. */
  onOpen?: (row: WatchlistRow, among: string[]) => void;
  /** Qué valor tiene la ficha abierta (null: ninguno). */
  onOpened?: (id: number | null) => void;
  /** «Lo he comprado» desde el detalle abierto; sin él (lista ajena) no sale el botón. */
  onBought?: (row: WatchlistRow) => void | Promise<void>;
  /** «Lo he vendido» y «Cobro» de un valor que está en la cartera. */
  onSold?: (row: WatchlistRow, holding: HoldingRow) => void | Promise<void>;
  onIncome?: (row: WatchlistRow, holding: HoldingRow) => void | Promise<void>;
  onTag: (tag: Tag) => void;
  onSaveLevel: CellCtx['onSaveLevel'];
  /** Valores en cartera, para marcarlos en la tabla. */
  holdings?: HoldingRow[];
  /** Pintar todas las filas desde el principio: se va a saltar a una. */
  allRows?: boolean;
  /** Lado que se mira: decide los precios de la fila y por cuáles se ordena. */
  side?: Side;
}

/** Filas del primer pintado: llenan de sobra cualquier pantalla. */
const FIRST_ROWS = 30;
/** Solo se reparte la primera tabla de la visita; al volver a ella, entera de una vez, para que «Atrás» recupere el desplazamiento. */
let firstTable = true;

/** Columnas que se pueden ocultar desde Ajustes → Aspecto (todas menos "Valor"). */
export const COLUMN_OPTIONS = columns
  .filter((c) => c.id !== 'name')
  .map((c) => ({ id: c.id, label: fullLabel(c), optional: !!c.optional }));

/** Una columna se ve si es normal y no está oculta, o si es opcional y se ha activado. */
export const isColumnVisible = (c: { id: string; optional?: boolean }, hidden: string[], extra: string[]) =>
  c.optional ? extra.includes(c.id) : !hidden.includes(c.id);

/** En «Visitados» no hay precios, compra prevista ni órdenes. */
const isPlanColumn = (c: Column) => /^(level|sell)\d$/.test(c.id) || c.group === 'Compra prevista' || c.id === 'order';

interface RowHandlers {
  onToggle: (row: WatchlistRow) => void;
  onEdit: (row: WatchlistRow) => void;
  onTag: (tag: Tag) => void;
  onSaveLevel: CellCtx['onSaveLevel'];
}

interface RowProps {
  r: WatchlistRow;
  open: boolean;
  visible: Column[];
  base: string;
  sparks: Record<string, number[]> | undefined;
  findHolding: ReturnType<typeof holdingFinder>;
  h: RefObject<RowHandlers>;
  /** El día de hoy: avisos silenciados, fechas próximas y «cierre de ayer» cambian con él aunque la fila no cambie. */
  today: string;
  view: Side;
}

/**
 * Una fila de la tabla. Con `memo`, el refresco de precios (cada dos segundos) solo repinta las filas cuyo dato ha
 * cambiado: antes se repintaban todas, y con una lista larga la pantalla iba a tirones aunque no se tocase nada.
 * La comparación salta el `fetchedAt` de la cotización, que cambia en cada sondeo (ver `rowEquality.ts`).
 */
const Row = memo(function Row({ r, open, visible, base, sparks, findHolding, h, view }: RowProps) {
  usePrivate(); // el memo no ve el modo privado: sin esto, la fila seguía con los importes a la vista
  const ctx = useMemo<CellCtx>(() => ({
    base,
    sparks,
    onTag: (tag) => h.current.onTag(tag),
    onToggle: (row) => h.current.onToggle(row),
    isOpen: () => open,
    // El lado (compra o venta) tiene que llegar hasta la página: sin él, una venta se guardaba como compra.
    onSaveLevel: (row, index, value, side) => h.current.onSaveLevel(row, index, value, side),
    holdingOf: (row) => findHolding(row.item.symbol, row.item.isin ?? row.quote?.isin),
  }), [base, sparks, open, findHolding, h]);
  /** Cuándo empezó un clic en esta fila: el segundo de un doble clic en «Crear lista» caía aquí y abría su edición. */
  const clicked = useRef(0);
  const onRowClick = (e: MouseEvent<HTMLTableRowElement>) => {
    if (e.detail === 1) clicked.current = e.timeStamp;
    // Los botones, campos y etiquetas de la fila hacen lo suyo; el segundo clic de un doble clic, tampoco.
    if (e.detail > 1 || (e.target as HTMLElement).closest('button, a, input, select, textarea, label')) return;
    h.current.onToggle(r);
  };
  return (
    <tr
      id={`fila-${r.item.id}`}
      className={`row row--${r.metrics.status}${r.metrics.sellStatus === 'reached' ? ' row--sell' : ''}${orderExpired(r, 'all') ? '' : ' row--order'}${open ? ' row--open' : ''}${(r.quote?.price ?? 1) < 0.001 ? ' row--tiny' : ''}`}
      onClick={onRowClick}
      onDoubleClick={(e) => {
        if (!clicked.current || e.timeStamp - clicked.current > 1000) return;
        h.current.onToggle(r); // deshace el despliegue del primer clic
        h.current.onEdit(r);
      }}
    >
      {visible.map((c) => (
        <Fragment key={c.id}>
          <td className={`${c.align ? `al-${c.align}` : ''} col-${c.id}`} data-label={fullLabel(c)}>
            {c.cell(r, ctx)}
          </td>
        </Fragment>
      ))}
      <td className="col-mobile-price al-right"><PriceCell row={r} /></td>
      <td className="col-mobile-buy al-right">
        <span className="stack stack--right">
          <ShownLevelCell row={r} column={0} view={view} />
          {hasOrder(r, view) && (orderExpired(r, view)
            ? <span className="pill watchlist-order-pill watchlist-order-pill--expired">Caducada</span>
            : <span className="pill watchlist-order-pill">Con orden</span>)}
        </span>
      </td>
      <td className="col-mobile-buy al-right"><ShownLevelCell row={r} column={1} view={view} /></td>
      <td className="col-actions">
        <button
          type="button"
          className="icon-btn"
          onClick={() => h.current.onEdit(r)}
          aria-label={`Editar ${r.item.name ?? r.item.symbol}`}
          title="Editar"
        >
          <Icon name="pencil" />
        </button>
      </td>
    </tr>
  );
}, (prev, next) => sameRow(prev.r, next.r) && sameShallow({ ...prev, r: null }, { ...next, r: null }));

const NO_SORT: { id?: string; dir?: SortDir } = {};
const isSavedSort = (v: unknown) => typeof v === 'object' && v != null && !Array.isArray(v);
const sortKey = (listId: number) => `watchlist.orden.${listId}`;
export function WatchlistTable({ rows, listId, baseCurrency, blink, hiddenColumns, extraColumns, sparks, onEdit, onOpen, onOpened, onBought, onSold, onIncome, onTag, onSaveLevel, holdings, allRows, side = 'all', day }: Props) {
  const [wrapRef, wrapWidth] = useWidth<HTMLDivElement>();
  const table = useRef<HTMLTableElement>(null);
  /** Si quedan columnas por ver a la derecha: el borde lleva sombra. */
  const markMore = () => {
    const wrap = table.current?.parentElement;
    wrap?.classList.toggle('has-more', wrap.scrollWidth - wrap.clientWidth - wrap.scrollLeft > 2);
  };
  // Sin dependencias: el ancho de la tabla cambia con las filas, las columnas y la letra.
  useLayoutEffect(markMore);
  // El tercer precio que nadie usa no ocupa columna (se pone en la ficha) y, si no cabe todo, la tendencia cede ante las órdenes.
  const bigFont = useSettings().data?.fontSize === 'xlarge';
  const tight = useMedia(`(min-width: 1024px) and (max-width: ${bigFont ? 1699 : 1149}px)`);
  const spare = [
    tight && rows.some((r) => r.item.orderActive || r.item.sellOrderActive) && 'trend',
    !rows.some((r) => r.metrics.levels[2]) && 'level2',
    !rows.some((r) => r.metrics.sellLevels?.[2]) && 'sell2',
  ].filter(Boolean).join(' ');
  const visited = !!onOpen;
  const visible = useMemo(
    () => columns.filter((c) => isColumnVisible(c, hiddenColumns, extraColumns) && !spare.split(' ').includes(c.id) && !(visited && isPlanColumn(c))),
    [hiddenColumns, extraColumns, spare, visited],
  );

  // El orden elegido se recuerda por lista, en la cuenta.
  const [saved, changeSort] = useAccountPref<{ id?: string; dir?: SortDir }>(sortKey(listId), NO_SORT, isSavedSort);
  const sort = useMemo(() => savedSort(saved), [saved]);

  // Valores desplegados (vista ampliada bajo su fila). Un clic en la fila la abre o la cierra.
  const [open, setOpen] = useState<Set<number>>(() => new Set());
  // Con una ficha abierta las filas no se mueven: guardar un precio en ella la mandaba a otra parte de la lista.
  const [frozen, setFrozen] = useState<number[] | null>(null);
  // Solo mientras esa ficha esté en la lista: con su valor quitado, o en otra lista, manda el orden elegido.
  const held = frozen != null && rows.some((r) => open.has(r.item.id)) ? frozen : null;
  const sorted = useMemo(() => {
    if (held) {
      const at = new Map(held.map((id, i) => [id, i]));
      return [...rows].sort((a, b) => (at.get(a.item.id) ?? Infinity) - (at.get(b.item.id) ?? Infinity) || 0);
    }
    // El orden de siempre no es de ninguna columna: lo más cerca de uno de tus precios, arriba.
    const getValue = sort.id === DEFAULT_SORT.id ? (r: WatchlistRow) => nearestGap(r.metrics, side)
      : sort.id === 'near2' ? (r: WatchlistRow) => secondGap(r, side) : columns.find((c) => c.id === sort.id)?.sort;
    if (!getValue) return rows;
    return [...rows].sort((a, b) => compare(getValue(a), getValue(b), sort.dir));
  }, [rows, sort, side, held]);

  const toggle = (id: string) => {
    setFrozen(null);
    changeSort(nextSort(sort, id));
  };

  // Al abrir la app, primero lo que se ve y el resto justo después, sin bloquear: con 150 valores, un móvil de gama
  // media tardaba 2,5 s en pintar la tabla entera y hasta entonces no se veía nada.
  const [full, setFull] = useState(() => !firstTable || !!allRows);
  useEffect(() => {
    firstTable = false;
    const id = window.setTimeout(() => startTransition(() => setFull(true)), 0);
    return () => window.clearTimeout(id);
  }, []);
  const painted = full ? sorted : sorted.slice(0, FIRST_ROWS);

  // Fila de grupos: columnas consecutivas con el mismo grupo comparten encabezado.
  const groups = useMemo(() => {
    const out: { label: string; span: number }[] = [];
    for (const c of visible) {
      const label = c.group ?? '';
      const last = out[out.length - 1];
      if (last && last.label === label && label) last.span++;
      else out.push({ label, span: 1 });
    }
    return out;
  }, [visible]);
  const hasGroups = groups.some((g) => g.label);

  const openNow = useRef(open);
  useLayoutEffect(() => { openNow.current = open; });
  // El último valor abierto: es el que muestra el carril y el que se transforma al saltar a otro.
  const [activeId, setActiveId] = useState<number | null>(null);
  const toggleRow = (r: WatchlistRow) => {
    const opening = !open.has(r.item.id);
    // Solo un valor abierto a la vez: abrir otro recoge el anterior para no ir dejando detalles por la lista.
    setOpen(opening ? new Set([r.item.id]) : new Set());
    setFrozen(opening ? sorted.map((x) => x.item.id) : null);
    if (opening) {
      setActiveId(r.item.id);
      // En el móvil la ficha es una pantalla propia: la lista no se mueve y al cerrarla se sigue donde se estaba.
      if (!matchMedia(MOBILE).matches) scrollToRow(r.item.id);
    }
    // Con teclado, el foco sigue a la ficha: entra al abrirla y vuelve al nombre al cerrarla.
    requestAnimationFrame(() => {
      const at = document.activeElement;
      if (at !== document.body && !at?.closest(`#fila-${r.item.id}, #detalle-${r.item.id}`)) return;
      const to = opening ? `#detalle-${r.item.id} .xp` : `#fila-${r.item.id} .name-btn`;
      document.querySelector<HTMLElement>(to)?.focus({ preventScroll: true });
    });
  };
  /** Pulsar una fila: antes de cerrar la ficha abierta, lo que se esté editando en ella. */
  const onToggle = (r: WatchlistRow) => (onOpen ? onOpen(r, sorted.map((x) => x.item.symbol)) : void confirmLeave().then((ok) => { if (ok) toggleRow(r); }));
  const isOpen = (r: WatchlistRow) => open.has(r.item.id);
  useEffect(() => {
    const last = [...open].pop();
    if (activeId == null || !open.has(activeId)) setActiveId(last ?? null);
  }, [open, activeId]);
  useEffect(() => onOpened?.([...open].pop() ?? null), [open, onOpened]);

  const swap = (from: WatchlistRow, to: WatchlistRow) => flushSync(() => {
    setOpen((prev) => {
      const next = new Set(prev);
      next.delete(from.item.id);
      next.add(to.item.id);
      return next;
    });
    setActiveId(to.item.id);
  });

  /**
   * Salto desde el carril: el valor abierto vuelve a su fila y se abre el elegido en su sitio. La página
   * se recoloca al instante para que el detalle no se mueva, y la transición solo cuenta el cambio: el
   * marcador baja o sube por el carril y el contenido entra desde ese lado.
   */
  const switchTo = (from: WatchlistRow, to: WatchlistRow) => {
    flushSync(() => setActiveId(from.item.id));
    const apply = () => {
      swap(from, to);
      snapToRow(to.item.id);
    };
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!document.startViewTransition || reduce) {
      apply();
      return;
    }
    const root = document.documentElement;
    root.dataset.xpSwitch = sorted.indexOf(to) > sorted.indexOf(from) ? 'down' : 'up';
    document.startViewTransition(apply).finished.finally(() => delete root.dataset.xpSwitch);
  };
  /** Lo mismo en el móvil, deslizando la cabecera de la ficha. */
  const slide = (from: WatchlistRow) => (to: WatchlistRow, dir: 1 | -1) => void confirmLeave().then((ok) => {
    // Mientras se guardaba lo escrito, otro gesto o ✕ pudo cambiar ya de ficha.
    if (!ok || !openNow.current.has(from.item.id)) return;
    bringRow(document.getElementById(`fila-${to.item.id}`));
    slideTo(dir, () => swap(from, to));
  });
  const railItems = useMemo<RailItem[]>(
    () =>
      sorted.map((r) => ({
        id: r.item.id,
        ticker: displayTicker(r.item),
        name: r.item.name,
        isin: r.item.isin ?? r.quote?.isin ?? null,
        price: r.quote?.price ?? null,
        currency: r.quote?.currency ?? null,
        changePct: r.quote?.changePct ?? null,
        phase: extPhase(r.quote),
        phaseTitle: extTitle(r.quote),
        signal: railSignal(r),
      })),
    [sorted],
  );
  const findHolding = useMemo(() => holdingFinder(holdings ?? []), [holdings]);
  const today = localToday();
  // Lo que hacen las filas al tocarlas, siempre en su última versión: así la fila no se repinta porque cambie una función.
  const handlers = useRef<RowHandlers>({ onToggle, onEdit, onTag, onSaveLevel });
  useLayoutEffect(() => {
    handlers.current = { onToggle, onEdit: onOpen ? onToggle : onEdit, onTag, onSaveLevel };
  });

  const detailOf = (r: WatchlistRow) => {
    const h = findHolding(r.item.symbol, r.item.isin ?? r.quote?.isin);
    return (
    <SectionBoundary label="la ficha" onReset={ValueExpanded.retry}><Suspense fallback={<div className="xp" aria-busy="true" />}>
    <ValueExpanded
      row={r}
      base={baseCurrency}
      holding={h}
      width={wrapWidth || undefined}
      onEdit={() => onEdit(r)}
      onBought={onBought && (() => onBought(r))}
      onSold={onSold && h && (() => onSold(r, h))}
      onIncome={onIncome && h && (() => onIncome(r, h))}
      onClose={() => toggleRow(r)} // la ficha ya ha preguntado
      active={r.item.id === activeId}
      near={neighboursOf(sorted, sorted.indexOf(r), slide(r))}
      rail={r.item.id === activeId && sorted.length > 1 ? (
        <TickerRail
          items={railItems}
          currentId={r.item.id}
          onPick={(id) => {
            // El que ya está abierto: se vuelve a encajar en la pantalla.
            if (id === r.item.id) return scrollToRow(r.item.id);
            const to = sorted.find((x) => x.item.id === id);
            if (to) void confirmLeave().then((ok) => { if (ok) switchTo(r, to); });
          }}
        />
      ) : undefined}
    />
    </Suspense></SectionBoundary>
    );
  };

  // Columnas que ninguna fila usa: el CSS las estrecha donde la tabla no cabe.
  const unused = `${rows.some((r) => r.metrics.levels[2]) ? '' : ' no-level2'}${rows.some((r) => r.metrics.sellLevels?.[2]) ? '' : ' no-sell2'}${
    rows.some((r) => r.item.orderActive || r.item.sellOrderActive) ? '' : ' no-order'}`;

  useStableColumns(table, `${visible.map((c) => c.id).join()}|${rows.map((r) => r.item.id).sort().join()}|${side}${unused}`);

  return (
    <div className="table-wrap table-wrap--watchlist" ref={wrapRef} onScroll={markMore}>
      <table ref={table} className={`wl-table wl-table--watchlist wl-table--app view-${side}${blink ? ' wl-table--blink' : ''}${visited ? ' wl-table--visited' : ''}${unused}`}>
        <colgroup data-stable />
        <thead>
          {hasGroups && (
            <tr className="group-row">
              {groups.map((g, i) => (
                <th key={i} colSpan={g.span} className={g.label ? 'group' : 'group group--empty'} scope="colgroup">
                  {g.label}
                </th>
              ))}
              <th className="group group--empty" />
            </tr>
          )}
          <tr>
            {visible.map((c) => {
              const sortId = c.id;
              return (
              <th
                key={c.id}
                className={`${c.align ? `al-${c.align}` : ''} col-${c.id}${c.group ? ' in-group' : ''}`}
                aria-sort={sort.id === sortId ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                aria-label={c.group ? fullLabel(c) : undefined}
              >
                {c.sort ? (
                  <button type="button" className="th-btn" onClick={() => toggle(sortId)} title={c.title} aria-label={c.group ? fullLabel(c) : undefined}>
                    {/* En tableta no está la fila de grupos que dice si el «1» es de compra o de venta. */}
                    <span>{c.group?.startsWith('Precios') && <span className="th-side">{fullLabel(c).replace(c.label, '')}</span>}{sortId === 'price' ? day : c.label}</span>
                    <span className="sort-ind" aria-hidden>
                      {sort.id === sortId ? (sort.dir === 'asc' ? '▲' : '▼') : ''}
                    </span>
                  </button>
                ) : (
                  <span title={c.title}>{c.label}</span>
                )}
              </th>
              );
            })}
            <th className="col-mobile-price al-right" aria-sort={sort.id === 'price' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
              <button type="button" className="th-btn" onClick={() => toggle('price')} title="Ordena por variación (%)">
                <span>{day}</span><span className="sort-ind" aria-hidden>{sort.id === 'price' ? (sort.dir === 'asc' ? '▲' : '▼') : ''}</span>
              </button>
            </th>
            <th className="col-mobile-buy al-right" aria-sort={sort.id === 'near' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
              <button type="button" className="th-btn" onClick={() => toggle('near')} title="Ordena por cercanía a tus precios de compra o venta">
                {shownTitle(rows, 0, side)}<span className="sort-ind" aria-hidden>{sort.id === 'near' ? (sort.dir === 'asc' ? '▲' : '▼') : ''}</span>
              </button>
            </th>
            <th className="col-mobile-buy al-right" aria-sort={sort.id === 'near2' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
              <button type="button" className="th-btn" onClick={() => toggle('near2')} title="Ordena por cercanía al precio de esta columna">
                {shownTitle(rows, 1, side)}<span className="sort-ind" aria-hidden>{sort.id === 'near2' ? (sort.dir === 'asc' ? '▲' : '▼') : ''}</span>
              </button>
            </th>
            <th className="col-actions">
              <span className="sr-only">Acciones</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {painted.map((r) => (
            <Fragment key={r.item.id}>
            <Row
              r={r}
              open={isOpen(r)}
              visible={visible}
              base={baseCurrency}
              sparks={sparks}
              findHolding={findHolding}
              h={handlers}
              today={today}
              view={side}
            />
            {isOpen(r) && (
              <tr className="row-expand" id={`detalle-${r.item.id}`}>
                <td colSpan={visible.length + 4}>
                  {detailOf(r)}
                </td>
              </tr>
            )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

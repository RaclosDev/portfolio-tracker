import { PriceAlertButton } from '../alerts/PriceAlerts.tsx';
import { DEFAULT_STATUS_NAMES, displayTicker, isBuyable, isFundType, tradingViewSymbol, type FundComposition, type HoldingRow, type WatchlistRow } from '@/shared';
import { useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client.ts';
import { useSettings } from '../../api/hooks.ts';
import { Icon } from '../../components/Icon.tsx';
import { useEscape } from '../../lib/useEscape.ts';
import { MOBILE, useMedia } from '../../lib/useMedia.ts';
import { FichaSwitch, useFichaView } from '../../components/FichaSwitch.tsx';
import { PanelTabs, ValueShell } from '../../components/ValueShell.tsx';
import { confirmLeave, LeaveLayer } from '../../components/unsaved.ts';
import type { Neighbours } from '../../lib/valueSwipe.ts';
import { watchlistLines } from './chartLines.ts';
import { useAccountPref } from '../../lib/accountPrefs.ts';
import { CandleChart } from './LazyCandleChart.tsx';
import { QuoteSheet } from './QuoteSheet.tsx';
import { FundHoldings, compositionSource } from '../cartera/TickerParts.tsx';
import { ExtQuote } from '../../components/SessionMark.tsx';

type View = 'velas' | 'composicion';
const VIEW_KEY = 'watchlist.detalle.vista';
const isViewId = (v: unknown) => typeof v === 'string' && v.length > 0;
/** En los fondos y ETF, el panel tiene además la pestaña con lo que llevan dentro. */
const FUND_VIEWS: [View, string][] = [['velas', 'Datos'], ['composicion', 'Fondo']];

/** Empresas que lleva dentro un fondo o ETF, como en la exposición de la cartera pero de ese fondo solo. */
function FundInside({ loading, composition }: { loading: boolean; composition: FundComposition | undefined }) {
  if (loading) {
    return (
      <p className="preview__loading xp-composition__state" role="status">
        <span className="combo__spinner" aria-hidden /> Buscando qué lleva dentro…
      </p>
    );
  }
  if (!composition) return <p className="muted xp-composition__state">Ninguna fuente publica qué lleva dentro este fondo.</p>;
  return (
    <div className="xp-composition">
      <p className="sub xp-composition__meta">
        {composition.holdings.length} posiciones · {compositionSource(composition)}
      </p>
      <FundHoldings composition={composition} />
    </div>
  );
}

interface Props {
  row: WatchlistRow;
  base: string;
  /** La posición, si lo tienes en cartera. */
  holding?: HoldingRow;
  /** Ancho visible de la tabla, para que el detalle no se salga de la pantalla al deslizarla. */
  width?: number;
  /** Sin él la ficha no se edita (valor abierto desde el buscador, que aún no está en la lista). */
  onEdit?: () => void;
  /** «Lo he comprado»: pasa el valor a la cartera con la compra prevista, como desde el lápiz. */
  onBought?: () => void | Promise<void>;
  /** «Lo he vendido» y «Cobro», solo si lo tienes en cartera. */
  onSold?: () => void | Promise<void>;
  onIncome?: () => void | Promise<void>;
  /** Botones de la cabecera junto a cerrar (p. ej. «Añadir a Vigilar»). */
  actions?: ReactNode;
  onClose: () => void;
  /** Carril con los demás valores de la lista, a la izquierda (solo en escritorio). */
  rail?: ReactNode;
  near?: Neighbours;
  /** Es el detalle que protagoniza la transición al saltar de un valor a otro. */
  active?: boolean;
}

/**
 * Detalle de un valor de Vigilar: la ficha común con sus botones y, en el panel, los precios y datos del valor (y, en
 * los fondos, lo que llevan dentro).
 */
export function ValueExpanded({ row, base, holding, width, onEdit, onBought, onSold, onIncome, onClose, rail, near, active, actions }: Props) {
  const settings = useSettings().data;
  /** Cerrar la ficha sin llevarse por delante lo que se esté editando en ella. */
  const layer = useContext(LeaveLayer);
  const close = () => void confirmLeave(layer).then((ok) => { if (ok) onClose(); });
  useEscape(close);
  const names = settings?.statusNames ?? DEFAULT_STATUS_NAMES;
  /** La ficha de la derecha en edición: todo (lápiz) o el campo pulsado (clic para editar). */
  const [editing, setEditing] = useState<{ field: string; inline: boolean } | null>(null);
  // Se guarda en la cuenta. Sin vista guardada (primera visita, la demo) se abre la gráfica.
  const [stored, setView] = useAccountPref<string>(VIEW_KEY, 'velas', isViewId);
  // Las antiguas pestañas de TradingView y del gráfico histórico pasan a ser la gráfica de velas.
  const chosen = (stored === 'tradingview' || stored === 'grafico' ? 'velas' : stored) as View;
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const { item, quote, metrics } = row;
  // El precio en directo que va pidiendo la gráfica abierta (sin pedirlo aquí): la cabecera dice lo mismo.
  const live = useQuery({ queryKey: ['live', item.symbol], queryFn: () => api.live(item.symbol), enabled: false }).data;
  const shownPrice = live?.price || quote?.price;
  // Los fondos sin cotización en bolsa no están en TradingView: sin enlace para abrirlo allí.
  const tvSymbol = tradingViewSymbol(item.symbol, quote?.quoteType);
  const fund = isFundType(quote?.quoteType);
  const compositionQ = useQuery({
    queryKey: ['composition', item.symbol],
    queryFn: () => api.composition(item.symbol),
    enabled: fund,
    retry: false,
    // Las gestoras la publican una vez al mes.
    staleTime: 12 * 60 * 60_000,
  });
  // En el móvil, la ficha con los datos y, debajo, la gráfica.
  const phone = useMedia(MOBILE);
  // Abierta con el teclado, el foco entra en ella (la fila ya lo intenta, pero aquí puede no haber cargado todavía).
  useEffect(() => {
    const at = document.activeElement;
    if (at === document.body || at?.closest(`#fila-${row.item.id}`)) box.current?.focus({ preventScroll: true });
  }, [row.item.id]);
  const [fichaView, setFichaView] = useFichaView();
  const view: View = !phone && fund && chosen === 'composicion' ? 'composicion' : 'velas';

  /** La operación que se ha pedido, mientras llega la cartera (ver `openOperation`). */
  const [opening, setOpening] = useState<string | null>(null);
  const opens = (what: string, open: () => void | Promise<void>) => ({
    'aria-busy': opening === what || undefined,
    onClick: () => {
      if (opening) return;
      setOpening(what);
      void Promise.resolve(open()).finally(() => setOpening(null));
    },
  });

  const status = (
      <>
        {!phone && metrics.status !== 'unknown' && <span className={`pill pill--${metrics.status}`}>{names[metrics.status]}</span>}
        {metrics.sellStatus === 'reached' && <span className="pill pill--sell">Zona de venta</span>}
        {metrics.sellStatus === 'veryNear' && <span className="pill pill--sell-near">Cerca de venta</span>}
        {!phone && item.orderActive && <span className="pill watchlist-order-pill">Orden de compra</span>}
        {!phone && item.sellOrderActive && <span className="pill watchlist-order-pill">Orden de venta</span>}
      </>
  );
  const bell = <PriceAlertButton iconOnly={!phone} symbol={item.symbol} name={item.name || item.symbol} current={shownPrice ?? null} currency={quote?.currency} />;
  const tools = (
    <>
      {!phone && bell}
      {onBought && (holding || isBuyable(quote?.quoteType)) && (
        <button type="button" className="btn btn--small" {...opens('buy', onBought)} title="Lo he comprado: apuntar la compra en la cartera">
          <Icon name="buy" size={14} /> Compra
        </button>
      )}
      {onSold && (
        <button type="button" className="btn btn--small" {...opens('sell', onSold)} title="Lo he vendido: apuntar la venta en la cartera">
          <Icon name="sell" size={14} /> Venta
        </button>
      )}
      {onIncome && (
        <button type="button" className="btn btn--small" {...opens('income', onIncome)} title="Apuntar en la cartera un dividendo de este valor">
          <Icon name="wallet" size={14} /> Dividendo
        </button>
      )}
      {actions}
      {phone && bell}
    </>
  );
  return (
    <ValueShell
      box={box}
      width={width}
      active={active}
      rail={rail}
      near={near}
      name={item.name ?? item.symbol}
      isin={item.isin ?? quote?.isin}
      symbol={item.symbol}
      sub={<>
        <span className="ticker">{displayTicker(item)}</span>
        {quote?.exchange && <> · {quote.exchange}</>}
        {quote?.currency && <> · {quote.currency}</>}
      </>}
      price={shownPrice ?? null}
      currency={quote?.currency}
      changePct={quote?.changePct}
      quote={quote}
      stale={quote?.stale}
      extra={<ExtQuote quote={quote} iconAlone />}
      status={status}
      tools={tools}
      view={fichaView}
      switcher={<FichaSwitch view={fichaView} onChange={setFichaView} />}
      chart={<CandleChart key={item.symbol} symbol={item.symbol} isin={item.isin} name={item.name ?? item.symbol} price={quote?.price} quote={quote} lines={watchlistLines(row)} tvSymbol={tvSymbol} />}
      onClose={close}
    >
      {!phone && fund && <PanelTabs id={id} tabs={FUND_VIEWS} current={view} onChoose={setView} />}
      <div className="xp-tab" {...(!phone && fund ? { role: 'tabpanel', id: `${id}-panel`, 'aria-labelledby': `${id}-tab-${view}` } : {})}>
        {view === 'composicion' ? <FundInside loading={compositionQ.isLoading} composition={compositionQ.data} /> : (
          <QuoteSheet
            key={editing ? `edit-${item.id}` : item.id}
            row={row}
            base={base}
            holding={holding}
            editing={!!editing}
            inline={editing?.inline}
            focus={editing?.field}
            onEditField={onEdit && ((field) => setEditing({ field, inline: true }))}
            onEdit={onEdit && (() => setEditing({ field: 'l0', inline: false }))}
            onDone={() => setEditing(null)}
            onMore={onEdit && (() => {
              setEditing(null);
              onEdit();
            })}
          />
        )}
      </div>
      {/* En el móvil no hay pestañas: lo que lleva dentro va bajo la ficha. */}
      {phone && fund && (
        <div className="xp-composition--phone">
          <h3 className="xp-composition__title">Qué lleva dentro</h3>
          <FundInside loading={compositionQ.isLoading} composition={compositionQ.data} />
        </div>
      )}
    </ValueShell>
  );
}

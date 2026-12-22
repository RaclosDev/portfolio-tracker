import { useKeepScroll } from '../../lib/useKeepScroll.ts';
import { PriceAlertButton } from '../alerts/PriceAlerts.tsx';
import { DEFAULT_STATUS_NAMES, displayTicker, isFundType, tradingViewSymbol, type FundComposition, type WatchlistRow } from '@/shared';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client.ts';
import { useSettings } from '../../api/hooks.ts';
import { Icon } from '../../components/Icon.tsx';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { pct, price } from '../../lib/format.ts';
import { keepTabInside } from '../../lib/keepTabInside.ts';
import { tabListKeys } from '../../lib/tabs.ts';
import { useEscape } from '../../lib/useEscape.ts';
import { MOBILE, useMedia } from '../../lib/useMedia.ts';
import { FichaSwitch, useFichaView } from '../../components/FichaSwitch.tsx';
import { BackClose } from '../../components/backClose.ts';
import { confirmLeave } from '../../components/unsaved.ts';
import { watchlistLines } from './chartLines.ts';
import { useAccountPref } from '../../lib/accountPrefs.ts';
import { CandleChart } from './LazyCandleChart.tsx';
import { QuoteSheet } from './QuoteSheet.tsx';
import { FundHoldings, compositionSource } from '../cartera/TickerParts.tsx';
import { ExtQuote } from '../../components/SessionMark.tsx';

type View = 'velas' | 'composicion';
const VIEW_KEY = 'watchlist.detalle.vista';
const isViewId = (v: unknown) => typeof v === 'string' && v.length > 0;
const VIEWS: [View, string][] = [['velas', 'Gráfica']];
/** Los fondos y ETF tienen además la pestaña con lo que llevan dentro. */
const FUND_VIEWS: [View, string][] = [...VIEWS, ['composicion', 'Qué lleva dentro']];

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
  /** Ancho visible de la tabla, para que el detalle no se salga de la pantalla al deslizarla. */
  width?: number;
  /** Sin él la ficha no se edita (valor abierto desde el buscador, que aún no está en la lista). */
  onEdit?: () => void;
  /** «Lo he comprado»: pasa el valor a la cartera con la compra prevista, como desde el lápiz. */
  onBought?: () => void;
  /** «Lo he vendido» y «Cobro», solo si lo tienes en cartera. */
  onSold?: () => void;
  onIncome?: () => void;
  /** Botones de la cabecera junto a cerrar (p. ej. «Añadir a Vigilar»). */
  actions?: ReactNode;
  onClose: () => void;
  /** Carril con los demás valores de la lista, a la izquierda (solo en escritorio). */
  rail?: ReactNode;
  /** Es el detalle que protagoniza la transición al saltar de un valor a otro. */
  active?: boolean;
}

/**
 * Alto del detalle en escritorio: lo que queda de pantalla bajo la cabecera y la fila abierta, que
 * es donde la deja el scroll automático. Así se ve solo ese valor, sin asomar la fila siguiente.
 */
function useFillScreen(box: React.RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      const header = document.querySelector('.topbar')?.getBoundingClientRect().height ?? 0;
      const row = el.closest('tr')?.previousElementSibling?.getBoundingClientRect().height ?? 0;
      el.style.setProperty('--xp-fill', `${Math.round(window.innerHeight - header - row)}px`);
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [box]);
}

/**
 * Detalle de un valor bajo su fila. A la izquierda, el gráfico (con el nombre y el precio en su barra) y, en los
 * fondos, lo que llevan dentro; a la derecha, los botones y la ficha con todos sus datos.
 */
export function ValueExpanded({ row, base, width, onEdit, onBought, onSold, onIncome, onClose, rail, active, actions }: Props) {
  const settings = useSettings().data;
  /** Cerrar la ficha sin llevarse por delante lo que se esté editando en ella. */
  const close = () => void confirmLeave().then((ok) => { if (ok) onClose(); });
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
  useFillScreen(box);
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
  const views = fund ? FUND_VIEWS : VIEWS;
  // En el móvil, la ficha con los datos y, debajo, la gráfica.
  const phone = useMedia(MOBILE);
  // Abierta con el teclado, el foco entra en ella (la fila ya lo intenta, pero aquí puede no haber cargado todavía).
  useEffect(() => {
    const at = document.activeElement;
    if (at === document.body || at?.closest(`#fila-${row.item.id}`)) box.current?.focus({ preventScroll: true });
  }, [row.item.id]);
  useKeepScroll(phone);
  const [fichaView, setFichaView] = useFichaView();
  const view = phone ? 'velas' : views.some(([v]) => v === chosen) ? chosen : 'velas';
  const choose = (v: View) => setView(v);

  const closeBtn = (
    <button type="button" className="icon-btn xp__close" onClick={close} aria-label="Cerrar el detalle" title="Cerrar (Esc)">
      <Icon name="close" size={18} />
    </button>
  );
  // El nombre, el precio y la zona del valor solo en el móvil: en escritorio ya los dicen el carril de la izquierda,
  // el símbolo de la barra del gráfico y su leyenda. Los botones van arriba de la ficha de la derecha.
  const ident = (
    <>
      {/* En escritorio la fila del valor se oculta al abrirlo: su nombre pasa aquí. */}
      <CompanyLogo className="xp__logo" isin={item.isin ?? quote?.isin} symbol={item.symbol} name={item.name ?? displayTicker(item)} size={phone ? 36 : 28} />
      <div className="xp__id" aria-hidden>
        <span className="xp__name" title={item.name ?? item.symbol}>{item.name ?? item.symbol}</span>
        <span className="sub">
          <span className="ticker">{displayTicker(item)}</span>
          {quote?.exchange && <> · {quote.exchange}</>}
          {quote?.currency && <> · {quote.currency}</>}
        </span>
      </div>
      <div className="xp__quote">
        <span className="xp__price num">{price(shownPrice, quote?.currency)}</span>
        {quote?.changePct != null && (
          <span className={`delta ${quote.changePct >= 0 ? 'up' : 'down'}`}>{pct(quote.changePct, 2)} hoy</span>
        )}
        <ExtQuote quote={quote} iconAlone />
      </div>
      {phone && closeBtn}
    </>
  );
  const status = (
      <p className="xp__status">
        {!phone && metrics.status !== 'unknown' && <span className={`pill pill--${metrics.status}`}>{names[metrics.status]}</span>}
        {metrics.sellStatus === 'reached' && <span className="pill pill--sell">Zona de venta</span>}
        {metrics.sellStatus === 'veryNear' && <span className="pill pill--sell-near">Cerca de venta</span>}
        {!phone && item.orderActive && <span className="pill watchlist-order-pill">Orden de compra</span>}
        {!phone && item.sellOrderActive && <span className="pill watchlist-order-pill">Orden de venta</span>}
      </p>
  );
  const tools = (
    <div className="xp__tools">
      {onBought && (
        <button type="button" className="btn btn--small" onClick={onBought} title="Lo he comprado: apuntar la compra en la cartera">
          <Icon name="buy" size={14} /> Compra
        </button>
      )}
      {onSold && (
        <button type="button" className="btn btn--small" onClick={onSold} title="Lo he vendido: apuntar la venta en la cartera">
          <Icon name="sell" size={14} /> Venta
        </button>
      )}
      {onIncome && (
        <button type="button" className="btn btn--small" onClick={onIncome} title="Apuntar en la cartera un dividendo de este valor">
          <Icon name="wallet" size={14} /> Dividendo
        </button>
      )}
      {actions}
      {/* En escritorio el aviso se pone desde «Alerta» de la barra del gráfico: aquí estaría repetido. */}
      {phone && <PriceAlertButton symbol={item.symbol} name={item.name || item.symbol} current={row.quote?.price ?? null} currency={row.quote?.currency} />}
      {!phone && closeBtn}
    </div>
  );
  const chart = (
    <CandleChart key={item.symbol} symbol={item.symbol} isin={item.isin} name={item.name ?? item.symbol} price={quote?.price} lines={watchlistLines(row)} tvSymbol={tvSymbol} />
  );

  return (
    <div ref={box} tabIndex={-1} className={`xp${rail ? ' xp--rail' : ''}${active ? ' xp--active' : ''}${phone ? ` xp--show-${fichaView}` : ' xp--compact'}`} style={width ? { width } : undefined} {...(phone ? { role: 'dialog', 'aria-modal': true, onKeyDown: keepTabInside } : { role: 'region' })} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="sr-only">Detalle de {item.name ?? item.symbol}</h2>
      {rail}
      <div className="xp__main">
      {phone && (
        <>
          <header className="xp__head">{ident}</header>
          <div className="xp__under">
            {status}
            {tools}
          </div>
        </>
      )}

      <BackClose onBack={close} />
      {phone && <FichaSwitch view={fichaView} onChange={setFichaView} />}
      <div className="xp__body">
        <section className="xp__panel xp__visual">
          {/* Los fondos tienen además lo que llevan dentro: dos pestañas pequeñas. El resto, solo la gráfica. */}
          {!phone && fund && (
          <div className="xp__tabbar">
          <div className="xp__tabs" role="tablist" aria-label="Vista" onKeyDown={tabListKeys}>
            {views.map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="tab"
                id={`${id}-tab-${v}`}
                aria-controls={`${id}-panel`}
                aria-selected={view === v}
                tabIndex={view === v ? 0 : -1}
                className={view === v ? 'on' : ''}
                onClick={() => choose(v)}
              >
                {label}
              </button>
            ))}
          </div>
          </div>
          )}
          <div className="xp__view" {...(phone || !fund ? { role: 'group', 'aria-label': 'Gráfica' } : { role: 'tabpanel', id: `${id}-panel`, 'aria-labelledby': `${id}-tab-${view}` })}>
          {view === 'composicion' ? (
            <FundInside loading={compositionQ.isLoading} composition={compositionQ.data} />
          ) : chart}
          </div>
        </section>
        <section className="xp__panel xp__data" aria-label="Datos">
          {!phone && tools}
          <QuoteSheet
            key={editing ? `edit-${item.id}` : item.id}
            row={row}
            base={base}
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
          {/* En el móvil no hay pestañas: lo que lleva dentro va bajo la ficha. */}
          {phone && fund && (
            <div className="xp-composition--phone">
              <h3 className="xp-composition__title">Qué lleva dentro</h3>
              <FundInside loading={compositionQ.isLoading} composition={compositionQ.data} />
            </div>
          )}
        </section>
      </div>
      </div>
    </div>
  );
}

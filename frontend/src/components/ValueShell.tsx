import type { Quote } from '@/shared';
import { useContext, useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { pct, price } from '../lib/format.ts';
import { PricesOffline } from '../lib/pricesOffline.ts';
import { keepTabInside } from '../lib/keepTabInside.ts';
import { tabListKeys } from '../lib/tabs.ts';
import { holdRootClass } from '../lib/rootClass.ts';
import { useKeepScroll } from '../lib/useKeepScroll.ts';
import { MOBILE, useMedia } from '../lib/useMedia.ts';
import { useValueSwipe, type Neighbours } from '../lib/valueSwipe.ts';
import { BackClose } from './backClose.ts';
import { CompanyLogo } from './CompanyLogo.tsx';
import type { FichaView } from './FichaSwitch.tsx';
import { Icon } from './Icon.tsx';
import { ChangeDay } from './QuoteAge.tsx';

/**
 * Alto del detalle en escritorio: lo que queda de pantalla bajo la cabecera y la fila abierta, que
 * es donde la deja el scroll automático. Así se ve solo ese valor, sin asomar la fila siguiente.
 * Y el ancho visible de la tabla: si es más ancha que la pantalla, la ficha no crece con ella.
 */
function useFillScreen(box: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      const header = document.querySelector('.topbar')?.getBoundingClientRect().height ?? 0;
      const row = el.closest('tr')?.previousElementSibling?.getBoundingClientRect().height ?? 0;
      el.style.setProperty('--xp-fill', `${Math.round(window.innerHeight - header - row)}px`);
    };
    const wrap = el.closest('tr')?.closest('.table-wrap');
    const span = () => { if (wrap) el.style.setProperty('--xp-width', `${wrap.clientWidth}px`); };
    fit();
    span();
    const sized = new ResizeObserver(span);
    if (wrap) sized.observe(wrap);
    window.addEventListener('resize', fit);
    return () => { sized.disconnect(); window.removeEventListener('resize', fit); };
  }, [box]);
}

interface Props {
  box: RefObject<HTMLDivElement | null>;
  className?: string;
  /** Ancho visible de la tabla, para que el detalle no se salga de la pantalla al deslizarla. */
  width?: number;
  /** Es el detalle que protagoniza la transición al saltar de un valor a otro. */
  active?: boolean;
  /** Carril con los demás valores, a la izquierda (solo en escritorio). */
  rail?: ReactNode;
  /** Los valores de al lado: en el móvil se pasa a ellos deslizando la cabecera. */
  near?: Neighbours;
  name: string;
  isin?: string | null;
  symbol?: string | null;
  /** Bajo el nombre: ticker, bolsa y divisa. */
  sub: ReactNode;
  price: number | null | undefined;
  currency?: string | null;
  changePct?: number | null;
  /** El precio es el último guardado: la fuente no contesta. */
  stale?: boolean;
  /** De dónde sale el día de la variación. */
  quote: Quote | null | undefined;
  /** Junto al precio (cotización fuera de hora). */
  extra?: ReactNode;
  /** Avisos de zona y órdenes. */
  status: ReactNode;
  /** Botones propios de cada pantalla; el de cerrar lo pone la ficha. */
  tools: ReactNode;
  /** Móvil: qué se ve, los datos o el gráfico, y con qué se cambia. */
  view: FichaView;
  switcher: ReactNode;
  /** `null`: sin gráfico; la cabecera sale entonces también en escritorio, que si no la dicen el carril y el gráfico. */
  chart: ReactNode;
  noChart?: ReactNode;
  chartPanel?: { id: string; 'aria-labelledby': string };
  dataRef?: (el: HTMLElement | null) => void;
  onClose: () => void;
  /** Contenido del panel de la derecha. */
  children: ReactNode;
}

/**
 * La ficha de un valor, la misma en Vigilar, en Cartera y en el buscador: carril, gráfico y panel de datos (en el móvil,
 * cabecera, botones y un selector). Cada pantalla pone solo sus botones y lo que va dentro del panel.
 */
export function ValueShell(p: Props) {
  const id = useId();
  const phone = useMedia(MOBILE);
  const offline = useContext(PricesOffline) || (p.stale ? 'Precio sin actualizar' : '');
  useFillScreen(p.box);
  useKeepScroll(phone);
  const head = useRef<HTMLElement>(null);
  useValueSwipe(head, phone ? p.near : undefined);
  // En el móvil la ficha tapa la página: la de detrás no se desliza. En el buscador va en un diálogo, que ya lo hace.
  useLayoutEffect(() => (p.box.current?.closest('.row-expand') ? holdRootClass('has-ficha') : undefined), [p.box]);
  const closeBtn = (
    <button type="button" className="icon-btn xp__close" onClick={p.onClose} aria-label="Cerrar el detalle" title="Cerrar (Esc)">
      <Icon name="close" size={18} />
    </button>
  );
  const tools = <div className="xp__tools">{p.tools}{!phone && closeBtn}</div>;
  const classes = ['xp', p.className, p.rail && 'xp--rail', p.active && 'xp--active', phone ? `xp--show-${p.view}` : 'xp--compact'];
  return (
    <div ref={p.box} tabIndex={-1} className={classes.filter(Boolean).join(' ')} style={p.width ? { width: p.width } : undefined}
      {...(phone ? { role: 'dialog', 'aria-modal': true, onKeyDown: keepTabInside } : { role: 'region' })} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="sr-only">Detalle de {p.name}</h2>
      {p.rail}
      <div className="xp__main">
        {(phone || !p.chart) && (
          <header ref={head} className="xp__head">
            <CompanyLogo className="xp__logo" isin={p.isin} symbol={p.symbol} name={p.name} size={36} />
            <div className="xp__id" aria-hidden>
              <span className="xp__name" title={p.name}>{p.name}</span>
              <span className="sub">{p.sub}</span>
            </div>
            <div className="xp__quote">
              {p.price !== undefined && <span className="xp__price num">
                {offline && p.price != null && <span className="stale" title={offline}><Icon name="alert" label={offline} /></span>}
                {price(p.price, p.currency)}
              </span>}
              {p.changePct != null && <span className={`delta ${p.changePct >= 0 ? 'up' : 'down'}`}>{pct(p.changePct, 2)} <ChangeDay quote={p.quote} /></span>}
              {p.extra}
            </div>
            {phone && closeBtn}
          </header>
        )}
        {phone && (
          <div className="xp__under">
            <p className="xp__status">{p.status}</p>
            {tools}
          </div>
        )}
        <BackClose onBack={p.onClose} />
        {phone && p.switcher}
        <div className="xp__body">
          <section className="xp__panel xp__visual" {...(phone && p.chartPanel ? { role: 'tabpanel', ...p.chartPanel } : { 'aria-label': 'Gráfico' })}>
            {p.chart ?? p.noChart}
          </section>
          <section ref={p.dataRef} className="xp__panel xp__data" aria-label="Datos">
            {!phone && tools}
            {p.children}
          </section>
        </div>
      </div>
    </div>
  );
}

/** Pestañas del panel de datos (en el móvil de Cartera, también el selector con el gráfico). */
export function PanelTabs<T extends string>({ id, tabs, current, onChoose, className = '', controls }: {
  id: string; tabs: [T, string][]; current: T; onChoose: (v: T, bar: HTMLElement | null) => void; className?: string;
  /** Panel de cada pestaña, si no es el de siempre. */
  controls?: (v: T) => string;
}) {
  return (
    <div className={`xp__tabs ${className}`.trim()} role="tablist" aria-label="Datos del valor" onKeyDown={tabListKeys}>
      {tabs.map(([v, label]) => (
        <button key={v} type="button" role="tab" id={`${id}-tab-${v}`} aria-controls={controls?.(v) ?? `${id}-panel`}
          aria-selected={current === v} tabIndex={current === v ? 0 : -1} className={current === v ? 'on' : ''}
          onClick={(e) => onChoose(v, e.currentTarget.parentElement)}>
          {label}
        </button>
      ))}
    </div>
  );
}

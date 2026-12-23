import { sellLevelStatus, type Bands, type Item, type RowMetrics } from '@/shared';
import { useId, type ReactNode } from 'react';
import { DateField } from '../../components/DateField.tsx';
import { parseDecimal, pct, price } from '../../lib/format.ts';
import { useOrderPrice } from './orderPrice.ts';
import { OrderRenew } from './OrderRenew.tsx';
import { orderEnds, orderTerm } from './orderTerm.ts';
import { sellStatusName, type SellDraft } from './sell.ts';

/*
 * «Tus precios de venta»: las tres ventas y la orden, para ver y para editar. Las usan la ficha de Vigilar y la de
 * Cartera, que enseñan y guardan lo mismo.
 */

interface ViewProps {
  item: Pick<Item, 'sellOrderActive' | 'sellOrderPrice' | 'sellOrderUntil'>;
  metrics: Pick<RowMetrics, 'sellLevels' | 'sellOrderDaysLeft' | 'sellOrderExpired'>;
  now: number | null;
  currency: string | null | undefined;
  names: Record<string, string>;
  /** Campo que se abre al pulsar la fila (clic para editar); sin él, no se pulsa. */
  tap?: (field: string) => string | undefined;
  /** Algo más bajo un precio puesto (en Cartera, lo que ganarías frente a tu precio medio). */
  note?: (price: number) => ReactNode;
  /** El valor guardado: con él, una orden caducada se puede renovar o quitar. */
  saved?: Item;
}

export function SellLevelsView({ item, metrics, now, currency, names, tap, note, saved }: ViewProps) {
  const pr = (v: number) => price(v, currency);
  const order = item.sellOrderActive && item.sellOrderPrice != null ? item.sellOrderPrice : null;
  /** El nivel que coincide con la orden se marca con su color. */
  const orderLevel = order == null ? -1 : (metrics.sellLevels ?? []).findIndex((l) => Math.abs(l.price - order) < 1e-9);
  const term = orderTerm(item.sellOrderUntil, metrics.sellOrderExpired, metrics.sellOrderDaysLeft);
  const renew = saved && orderEnds(metrics.sellOrderDaysLeft) && <OrderRenew item={saved} side="sell" />;
  return (
    <ol className="sheet-levels sheet-levels--sell">
      {[0, 1, 2].slice(0, (metrics.sellLevels?.length ?? 0) + 1).map((i) => {
        const l = metrics.sellLevels?.[i];
        const st = l?.status ?? 'unknown';
        return (
          <li key={i} data-edit={tap?.(`s${i}`)} className={`sheet-level sheet-level--${st}${l && i === orderLevel ? ' sheet-level--order' : ''}`}>
            <span className="sheet-level__dot" />
            <span className="sheet-level__name">
              Venta {i + 1}
              {st !== 'unknown' && <small>{st === 'reached' ? 'En zona' : sellStatusName(st, names)}</small>}
            </span>
            <span className={`sheet-level__price num${l ? '' : ' sheet-level__add'}`}>{l ? pr(l.price) : tap?.('s0') ? 'Añadir' : '–'}</span>
            <span className="sheet-level__dist num">{l ? pct(l.distancePct, 1) : ''}</span>
            {l && note?.(l.price) && <span className="sheet-level__order">{note(l.price)}</span>}
            {l && i === orderLevel && <span className="sheet-level__order">Orden de venta {term}{renew}</span>}
          </li>
        );
      })}
      {/* La orden va aparte si su precio no es uno de tus niveles. */}
      {item.sellOrderActive && orderLevel < 0 && (
        <li data-edit={tap?.('sellOrderPrice')} className="sheet-level sheet-level--unknown sheet-level--order">
          <span className="sheet-level__dot" />
          <span className="sheet-level__name">Orden de venta</span>
          <span className="sheet-level__price num">{order != null ? pr(order) : 'Sin precio'}</span>
          <span className="sheet-level__dist num">
            {order != null && now ? pct(order / now - 1, 1) : ''}
          </span>
          {term && <span className="sheet-level__order">{term.replace(/^h/, 'H')}{renew}</span>}
        </li>
      )}
    </ol>
  );
}

interface FieldsProps {
  draft: SellDraft;
  onChange: (patch: Partial<SellDraft>) => void;
  now: number | null;
  /** `now` es un precio guardado: no sirve para proponer el de la orden. */
  stale?: boolean;
  /** Divisa del valor, de muestra en el precio de la orden. */
  currency: string;
  bands: Bands | undefined;
  names: Record<string, string>;
}

/** Lo mismo como campos, con el estado y la distancia recalculados al escribir (en zona cuando la cotización sube hasta ellos). */
export function SellLevelsFields({ draft: d, onChange, now, stale, currency, bands, names }: FieldsProps) {
  const uid = useId();
  const order = useOrderPrice('sell');
  const live = stale ? null : now;
  const distTo = (v: string) => {
    const p = parseDecimal(v);
    return p != null && p > 0 && now ? p / now - 1 : null;
  };
  return (
    <ol className="sheet-levels sheet-levels--sell">
      {d.sellLevels.map((v, i) => {
        const p = parseDecimal(v);
        const st = p != null && p > 0 && bands ? sellLevelStatus(p, now, bands) : 'unknown';
        const dist = distTo(v);
        return (
          <li key={i} className={`sheet-level sheet-level--${st}`}>
            <span className="sheet-level__dot" />
            <label className="sheet-level__name" htmlFor={`${uid}-s${i}`}>
              Venta {i + 1}
              {st !== 'unknown' && <small>{sellStatusName(st, names)}</small>}
            </label>
            <input
              id={`${uid}-s${i}`}
              data-field={`s${i}`}
              className="sheet-input num"
              inputMode="decimal"
              autoComplete="off"
              value={v}
              placeholder="–"
              onChange={(e) => {
                const sellLevels = d.sellLevels.map((x, j) => (j === i ? e.target.value : x));
                onChange({ sellLevels, sellOrderPrice: order.releveled(d.sellOrderPrice, sellLevels, live) });
              }}
            />
            <span className="sheet-level__dist num">{dist != null ? pct(dist, 1) : ''}</span>
          </li>
        );
      })}
      <li className={`sheet-level sheet-level--unknown${d.sellOrderActive ? ' sheet-level--order' : ''}`}>
        <span className="sheet-level__dot" />
        <label className={`sheet-level__name sheet-check${d.sellOrderActive ? '' : ' sheet-level__name--wide'}`}>
          <input type="checkbox" data-field="sellOrder" checked={d.sellOrderActive} onChange={(e) => onChange({ sellOrderActive: e.target.checked, sellOrderPrice: order.toggled(e.target.checked, d.sellOrderPrice, d.sellLevels, live) })} />
          Orden de venta
        </label>
        {d.sellOrderActive ? (
          <input
            className="sheet-input num"
            inputMode="decimal"
            autoComplete="off"
            aria-label="Precio de la orden de venta"
            data-field="sellOrderPrice"
            value={d.sellOrderPrice}
            placeholder={d.sellLevels[0] || currency}
            onChange={(e) => { order.typed(); onChange({ sellOrderPrice: e.target.value }); }}
          />
        ) : null}
        <span className="sheet-level__dist num">{d.sellOrderActive ? pct(distTo(d.sellOrderPrice || d.sellLevels[0] || ''), 1) : ''}</span>
        {d.sellOrderActive && (
          <label className="sheet-level__order sheet-level__until">
            Válida hasta
            <DateField clearable className="sheet-date" value={d.sellOrderUntil} onChange={(v) => onChange({ sellOrderUntil: v })} />
          </label>
        )}
      </li>
    </ol>
  );
}

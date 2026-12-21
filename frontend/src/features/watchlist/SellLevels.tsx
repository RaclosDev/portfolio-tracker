import { sellLevelStatus, type Bands, type Item, type RowMetrics } from '@/shared';
import { useId, type ReactNode } from 'react';
import { DateField } from '../../components/DateField.tsx';
import { parseDecimal, pct, price, shortDate } from '../../lib/format.ts';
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
}

export function SellLevelsView({ item, metrics, now, currency, names, tap, note }: ViewProps) {
  const pr = (v: number) => price(v, currency);
  const order = item.sellOrderActive && item.sellOrderPrice != null ? item.sellOrderPrice : null;
  /** El nivel que coincide con la orden se marca con su color. */
  const orderLevel = order == null ? -1 : (metrics.sellLevels ?? []).findIndex((l) => Math.abs(l.price - order) < 1e-9);
  const orderTerm = item.sellOrderUntil
    ? `hasta el ${shortDate(item.sellOrderUntil)}${metrics.sellOrderExpired ? ' · caducada' : metrics.sellOrderDaysLeft != null ? ` · ${metrics.sellOrderDaysLeft} d` : ''}`
    : '';
  return (
    <ol className="sheet-levels sheet-levels--sell">
      {[0, 1, 2].map((i) => {
        const l = metrics.sellLevels?.[i];
        const st = l?.status ?? 'unknown';
        return (
          <li key={i} data-edit={tap?.(`s${i}`)} className={`sheet-level sheet-level--${st}${l && i === orderLevel ? ' sheet-level--order' : ''}`}>
            <span className="sheet-level__dot" />
            <span className="sheet-level__name">
              Venta {i + 1}
              {st !== 'unknown' && <small>{sellStatusName(st, names)}</small>}
            </span>
            <span className={`sheet-level__price num${l ? '' : ' muted'}`}>{l ? pr(l.price) : '–'}</span>
            <span className="sheet-level__dist num">{l ? pct(l.distancePct, 1) : ''}</span>
            {l && note?.(l.price) && <span className="sheet-level__order">{note(l.price)}</span>}
            {l && i === orderLevel && <span className="sheet-level__order">Orden de venta {orderTerm}</span>}
          </li>
        );
      })}
      {/* La orden va aparte si no está puesta o si su precio no es uno de tus niveles. */}
      {(!item.sellOrderActive || orderLevel < 0) && (
        <li data-edit={tap?.(item.sellOrderActive ? 'sellOrderPrice' : 'sellOrder')} className={`sheet-level sheet-level--unknown${item.sellOrderActive ? ' sheet-level--order' : ''}`}>
          <span className="sheet-level__dot" />
          <span className={`sheet-level__name${item.sellOrderActive ? '' : ' sheet-level__name--wide'}`}>Orden de venta</span>
          {item.sellOrderActive && <span className="sheet-level__price num">{order != null ? pr(order) : 'Sin precio'}</span>}
          <span className={`sheet-level__dist num${item.sellOrderActive ? '' : ' muted'}`}>
            {!item.sellOrderActive ? 'No' : order != null && now ? pct(order / now - 1, 1) : ''}
          </span>
          {item.sellOrderActive && orderTerm && <span className="sheet-level__order">{orderTerm.replace(/^h/, 'H')}</span>}
        </li>
      )}
    </ol>
  );
}

interface FieldsProps {
  draft: SellDraft;
  onChange: (patch: Partial<SellDraft>) => void;
  now: number | null;
  /** Divisa del valor, de muestra en el precio de la orden. */
  currency: string;
  bands: Bands | undefined;
  names: Record<string, string>;
}

/** Lo mismo como campos, con el estado y la distancia recalculados al escribir (en zona cuando la cotización sube hasta ellos). */
export function SellLevelsFields({ draft: d, onChange, now, currency, bands, names }: FieldsProps) {
  const uid = useId();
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
              onChange={(e) => onChange({ sellLevels: d.sellLevels.map((x, j) => (j === i ? e.target.value : x)) })}
            />
            <span className="sheet-level__dist num">{dist != null ? pct(dist, 1) : ''}</span>
          </li>
        );
      })}
      <li className={`sheet-level sheet-level--unknown${d.sellOrderActive ? ' sheet-level--order' : ''}`}>
        <span className="sheet-level__dot" />
        <label className={`sheet-level__name sheet-check${d.sellOrderActive ? '' : ' sheet-level__name--wide'}`}>
          <input type="checkbox" data-field="sellOrder" checked={d.sellOrderActive} onChange={(e) => onChange({ sellOrderActive: e.target.checked })} />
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
            onChange={(e) => onChange({ sellOrderPrice: e.target.value })}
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

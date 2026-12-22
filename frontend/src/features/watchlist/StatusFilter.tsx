import type { Bands, StatusNames, WatchlistRow } from '@/shared';
import { filterSide, hasOrder, type Side } from './side.ts';

export type Filter = 'all' | 'reached' | 'veryNear' | 'near' | 'far' | 'veryFar' | 'sell' | 'order';

/** Mirando solo las ventas, el estado es el de tus precios de venta. */
export const filterRow = (f: Filter, side: Side = 'all') => (r: WatchlistRow) =>
  f === 'all' ? true
    : f === 'order' ? hasOrder(r, side)
      : f === 'sell' ? r.metrics.sellStatus === 'reached' || r.metrics.sellStatus === 'veryNear'
        : (side === 'sell' ? r.metrics.sellStatus : r.metrics.status) === f;

const fmt = (v: number) => v.toLocaleString('es-ES', { maximumFractionDigits: 1 });

/** Explicación de cada tramo con los umbrales actuales (para títulos y ayudas). */
export function bandText(id: Exclude<Filter, 'all' | 'order' | 'sell'>, b: Bands, side: Side = 'all') {
  const move = side === 'sell' ? 'subir' : 'caer';
  switch (id) {
    case 'reached':
      return side === 'sell' ? 'El precio ya ha llegado a alguno de tus precios de venta' : 'El precio ya está por debajo de alguno de tus niveles de compra';
    case 'veryNear':
      return `Le falta ${move} como mucho un ${fmt(b.veryNear)} % hasta un nivel`;
    case 'near':
      return `Le falta ${move} entre un ${fmt(b.veryNear)} % y un ${fmt(b.near)} %`;
    case 'far':
      return `Le falta ${move} entre un ${fmt(b.near)} % y un ${fmt(b.far)} %`;
    case 'veryFar':
      return `Le falta ${move} más de un ${fmt(b.far)} %`;
  }
}

const STATES = ['reached', 'veryNear', 'near', 'far', 'veryFar'] as const;

const SIDES: { id: Side; label: string; title: string }[] = [
  { id: 'all', label: 'Todos', title: 'Todos los valores, por cercanía a cualquiera de tus precios' },
  { id: 'buy', label: 'Compra', title: 'Solo los valores con precio de compra, ordenados por lo que les falta para llegar a él' },
  { id: 'sell', label: 'Venta', title: 'Solo los valores con precio de venta, ordenados por lo que les falta para llegar a él' },
];

/** Todos, los que esperas comprar o los que esperas vender: son decisiones distintas y mezcladas estorban. */
export function SideFilter({ rows, value, onChange }: { rows: WatchlistRow[]; value: Side; onChange: (s: Side) => void }) {
  return (
    <div className="segmented side-filter" role="group" aria-label="Precios de compra o de venta">
      {SIDES.map((s) => (
        <button key={s.id} type="button" className={value === s.id ? 'on' : ''} aria-pressed={value === s.id} title={s.title} onClick={() => onChange(s.id)}>
          {s.label}
          {s.id !== 'all' && <span className="count">{rows.filter(filterSide(s.id)).length}</span>}
        </button>
      ))}
    </div>
  );
}

interface Props {
  rows: WatchlistRow[];
  bands: Bands;
  names: StatusNames;
  value: Filter;
  /** Lado que se mira: cambia lo que cuenta cada estado. */
  side?: Side;
  onChange: (f: Filter) => void;
}

/** Filtro por estado con el recuento de cada uno (sustituye a las tarjetas de resumen). */
export function StatusFilter({ rows, bands, names, value, side = 'all', onChange }: Props) {
  const options: { id: Filter; label: string; title: string }[] = [
    { id: 'all', label: 'Todos', title: 'Todos los valores de la lista' },
    ...STATES.map((id) => ({ id, label: names[id], title: bandText(id, bands, side) })),
    // Con «Compra» o «Venta» elegido fuera, este estado sobra.
    ...(side === 'all'
      ? [{ id: 'sell' as const, label: 'En venta o cerca', title: `El precio ya ha llegado a alguno de tus precios de venta o le falta subir como mucho un ${fmt(bands.veryNear)} %` }]
      : []),
    { id: 'order', label: 'Con orden', title: 'Tienes una orden de compra o de venta puesta en el banco' },
  ];
  return (
    <div className={`segmented status-filter${side === 'sell' ? ' status-filter--sell' : ''}`} role="group" aria-label="Filtrar por estado">
      <span className="watchlist-filter-label" aria-hidden>Estado</span>
      {options.map((o) => {
        const n = rows.filter(filterRow(o.id, side)).length;
        return (
          <button
            key={o.id}
            type="button"
            className={`${value === o.id ? 'on' : ''} seg--${o.id}`}
            aria-pressed={value === o.id}
            title={o.title}
            onClick={() => onChange(value === o.id && o.id !== 'all' ? 'all' : o.id)}
          >
            {o.id !== 'all' && <i className={`swatch swatch--${o.id}`} aria-hidden />}
            {o.label}
            <span className="count">{n}</span>
          </button>
        );
      })}
    </div>
  );
}

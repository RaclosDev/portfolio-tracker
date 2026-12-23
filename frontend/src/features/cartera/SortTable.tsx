import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAccountPref } from '../../lib/accountPrefs.ts';
import { useStableColumns } from '../../lib/useStableColumns.ts';

type SortDir = 'asc' | 'desc';

export interface Column<T> {
  id: string;
  label: string;
  title?: string;
  align?: 'right';
  sort?: (r: T) => number | string | null;
  /** `open`: si su detalle está desplegado (sin definir si la tabla no despliega nada). */
  cell: (r: T, open?: boolean) => ReactNode;
  /** Celda de la fila de totales. */
  total?: ReactNode;
}

function compare(a: number | string | null, b: number | string | null, dir: SortDir) {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  const r = typeof a === 'string' ? a.localeCompare(String(b), 'es') : a - (b as number);
  return dir === 'asc' ? r : -r;
}

const NO_SORT: { id?: string; dir?: SortDir } = {};
const isSavedSort = (v: unknown) => typeof v === 'object' && v != null && !Array.isArray(v);

/** Tabla con columnas ordenables (el orden se recuerda) y fila de totales opcional. */
export function SortTable<T>({
  rows,
  columns,
  rowKey,
  storageKey,
  defaultSort,
  openingSort,
  onRowClick,
  rowClass,
  className = '',
  totalLabel,
  expanded,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (r: T) => string | number;
  storageKey: string;
  defaultSort: { id: string; dir: SortDir };
  /** Con qué orden se abre esta vez, por encima del guardado y sin cambiarlo, hasta que se toque una cabecera. */
  openingSort?: { id: string; dir: SortDir };
  onRowClick?: (r: T) => void;
  rowClass?: (r: T) => string;
  className?: string;
  totalLabel?: string;
  /** Detalle desplegado bajo una fila (o null si está cerrada). */
  expanded?: (r: T, sorted: T[]) => ReactNode | null;
}) {
  // El orden se recuerda en la cuenta (igual en todos los dispositivos).
  const [saved, setSort] = useAccountPref(storageKey, NO_SORT, isSavedSort);
  const [opening, setOpening] = useState(openingSort);
  const sort = useMemo(() => (opening ?? { ...defaultSort, ...saved }) as { id: string; dir: SortDir }, [defaultSort, saved, opening]);
  const toggle = (id: string, numeric: boolean) => {
    const dir: SortDir = sort.id === id ? (sort.dir === 'asc' ? 'desc' : 'asc') : numeric ? 'desc' : 'asc';
    setOpening(undefined);
    setSort({ id, dir });
  };
  const sorted = useMemo(() => {
    const col = columns.find((c) => c.id === sort.id);
    return col?.sort ? [...rows].sort((a, b) => compare(col.sort!(a), col.sort!(b), sort.dir)) : rows;
  }, [rows, columns, sort]);
  const hasTotal = columns.some((c) => c.total !== undefined);
  const table = useRef<HTMLTableElement>(null);
  useStableColumns(table, `${columns.map((c) => c.id).join()}|${[...rows.map(rowKey)].sort().join()}|${className}`);
  // En móvil la tabla oculta columnas: el detalle desplegado abarca solo las que se ven, o la tabla
  // crearía columnas vacías para él y estrecharía las demás.
  const [span, setSpan] = useState(columns.length);
  const anyOpen = !!expanded && sorted.some((r) => expanded(r, sorted) != null);
  useLayoutEffect(() => {
    if (!anyOpen) return;
    const count = () => {
      // Solo la cabecera de esta tabla: las del desplegable (Lotes, Operaciones) también tienen <th>.
      const ths = table.current?.querySelectorAll<HTMLElement>(':scope > thead > tr > th') ?? [];
      setSpan([...ths].filter((th) => getComputedStyle(th).display !== 'none').length || columns.length);
    };
    count();
    window.addEventListener('resize', count);
    return () => window.removeEventListener('resize', count);
  }, [anyOpen, columns.length]);

  // La ficha abierta sigue a su fila: si al guardar algo la tabla se reordena, la página se desplaza lo mismo que
  // se ha movido la fila, y la ficha se queda donde estaba en la pantalla.
  const openRow = expanded ? sorted.find((r) => expanded(r, sorted) != null) : undefined;
  const openId = openRow ? String(rowKey(openRow)) : null;
  const order = sorted.map(rowKey).join('|');
  const anchor = useRef<{ id: string; top: number } | null>(null);
  const openTop = (id: string) =>
    table.current?.querySelector<HTMLElement>(`:scope > tbody > tr[data-row-key="${CSS.escape(id)}"]`)?.getBoundingClientRect().top;
  useLayoutEffect(() => {
    if (!openId) {
      anchor.current = null;
      return;
    }
    const top = openTop(openId);
    if (top == null) return;
    const prev = anchor.current;
    if (prev?.id === openId && Math.abs(top - prev.top) > 2) window.scrollBy({ top: top - prev.top, behavior: 'instant' as ScrollBehavior });
    anchor.current = { id: openId, top: openTop(openId) ?? top };
  }, [order, openId]);
  useLayoutEffect(() => {
    if (!openId) return;
    const onScroll = () => {
      const top = openTop(openId);
      if (top != null) anchor.current = { id: openId, top };
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [openId]);

  return (
    <div className="table-wrap">
      <table ref={table} className={`wl-table cartera-table ${className}`}>
        <colgroup data-stable />
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.id}
                className={`${c.align ? `al-${c.align}` : ''} col-${c.id}`}
                aria-sort={sort.id === c.id ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
              >
                {c.sort ? (
                  <button type="button" className="th-btn" onClick={() => toggle(c.id, c.align === 'right')} title={c.title}>
                    {c.label}
                    <span className="sort-ind" aria-hidden>
                      {sort.id === c.id ? (sort.dir === 'asc' ? '▲' : '▼') : ''}
                    </span>
                  </button>
                ) : (
                  <span title={c.title}>{c.label}</span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => {
            const open = expanded?.(r, sorted) ?? null;
            return (
              <Fragment key={rowKey(r)}>
                <tr
                  data-row-key={rowKey(r)}
                  className={`row${onRowClick ? ' row--click' : ''}${open ? ' row--open' : ''} ${rowClass?.(r) ?? ''}`}
                  onClick={onRowClick ? () => onRowClick(r) : undefined}
                >
                  {columns.map((c) => (
                    <td key={c.id} className={`${c.align ? `al-${c.align}` : ''} col-${c.id}`} data-label={c.label}>
                      {c.cell(r, expanded ? !!open : undefined)}
                    </td>
                  ))}
                </tr>
                {open && (
                  <tr className="row-expand">
                    <td colSpan={span}>{open}</td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
        {hasTotal && (
          <tfoot>
            <tr className="pf-total">
              {columns.map((c, i) => (
                <td key={c.id} className={`${c.align ? `al-${c.align}` : ''} col-${c.id}`}>
                  {i === 0 ? (c.total ?? totalLabel ?? 'Total') : c.total}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** Barra horizontal proporcional dentro de una celda (como las barras de datos de Excel). */
export function DataBar({ value, max, children }: { value: number | null | undefined; max: number; children: ReactNode }) {
  const w = value != null && max > 0 ? Math.min(100, (Math.abs(value) / max) * 100) : 0;
  return (
    <span className="databar">
      <span className={`databar__fill${value != null && value < 0 ? ' databar__fill--neg' : ''}`} style={{ width: `${w}%` }} aria-hidden />
      <span className="databar__text">{children}</span>
    </span>
  );
}

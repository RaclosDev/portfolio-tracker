import { useLayoutEffect, useRef, type RefObject } from 'react';

/** Celdas de la tabla (no las de lo desplegado dentro) a las que no les cabe su contenido, por columna. */
function overflowing(table: HTMLTableElement): Set<number> {
  const out = new Set<number>();
  for (const row of table.querySelectorAll<HTMLTableRowElement>(':scope > tbody > tr:not(.row-expand), :scope > tfoot > tr')) {
    let col = 0;
    for (const cell of row.cells) {
      if (cell.clientWidth && cell.scrollWidth > cell.clientWidth + 1) out.add(col);
      col += cell.colSpan;
    }
  }
  return out;
}

/**
 * Las columnas no se mueven al cambiar los precios. El navegador reparte el ancho según el texto más largo de cada una:
 * con «+9,87 €» que pasa a «+10,02 €» se movían todas. Se mide el reparto natural una vez y se deja fijo; solo se vuelve
 * a medir si cambian las columnas o las filas (`shape`), el ancho o la letra, o si un dato nuevo ya no cabe.
 * La tabla lleva un `<colgroup data-stable>` vacío que se rellena aquí.
 */
export function useStableColumns(ref: RefObject<HTMLTableElement | null>, shape: string) {
  const known = useRef(new Set<number>());
  const measure = useRef(() => {
    const table = ref.current;
    const group = table?.querySelector<HTMLElement>(':scope > colgroup[data-stable]');
    const head = table?.tHead?.rows[table.tHead.rows.length - 1];
    if (!table || !group || !head) return;
    group.replaceChildren();
    table.style.tableLayout = '';
    table.style.minWidth = '';
    known.current = new Set();
    const style = getComputedStyle(table);
    // En el móvil ya van fijas por estilo.
    if (style.display !== 'table' || style.tableLayout === 'fixed') return;
    const widths = [...head.cells].filter((c) => c.offsetWidth).map((c) => c.getBoundingClientRect().width);
    if (!widths.length) return;
    group.append(...widths.map((w) => {
      const col = document.createElement('col');
      col.style.width = `${w}px`;
      return col;
    }));
    // Si la tabla era más ancha que su hueco (se desliza), que lo siga siendo.
    table.style.minWidth = `${widths.reduce((s, w) => s + w, 0)}px`;
    table.style.tableLayout = 'fixed';
    // Lo que ya se recorta a propósito no cuenta como que no cabe.
    known.current = overflowing(table);
  });

  useLayoutEffect(() => measure.current(), [shape]);
  useLayoutEffect(() => {
    const table = ref.current;
    if (table?.style.tableLayout === 'fixed' && [...overflowing(table)].some((c) => !known.current.has(c))) measure.current();
  });
  useLayoutEffect(() => {
    const wrap = ref.current?.parentElement;
    if (!wrap) return;
    let width = wrap.clientWidth;
    const size = new ResizeObserver(() => {
      if (wrap.clientWidth === width) return;
      width = wrap.clientWidth;
      measure.current();
    });
    size.observe(wrap);
    // Tamaño de letra y densidad van en <html>; la letra de la app puede llegar después de pintar la tabla.
    const look = new MutationObserver(() => measure.current());
    look.observe(document.documentElement, { attributes: true, attributeFilter: ['data-font', 'data-density'] });
    let alive = true;
    void document.fonts?.ready.then(() => { if (alive) measure.current(); });
    // En el PDF la tabla se reparte sola: el papel tiene otro ancho.
    const free = () => {
      const t = ref.current;
      if (!t) return;
      t.querySelector(':scope > colgroup[data-stable]')?.replaceChildren();
      t.style.tableLayout = t.style.minWidth = '';
    };
    const back = () => measure.current();
    window.addEventListener('beforeprint', free);
    window.addEventListener('afterprint', back);
    return () => {
      alive = false;
      size.disconnect();
      look.disconnect();
      window.removeEventListener('beforeprint', free);
      window.removeEventListener('afterprint', back);
    };
  }, [ref]);
}

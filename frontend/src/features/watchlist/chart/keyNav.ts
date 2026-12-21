import type { KeyboardEvent } from 'react';

/**
 * Posición a la que llevan las flechas, Inicio y Fin en una fila de pestañas o de botones (`null`: otra tecla).
 * Valen las dos parejas de flechas: la columna de pestañas de los ajustes pasa a ser una fila en el móvil.
 */
export function arrowTarget(key: string, index: number, count: number): number | null {
  if (count === 0) return null;
  if (key === 'ArrowRight' || key === 'ArrowDown') return (index + 1) % count;
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/**
 * Teclado de una lista de pestañas (`role="tablist"`), como pide ARIA: las flechas cambian de pestaña y le llevan el
 * foco; Tab sale de la lista (cada pestaña lleva `tabIndex` 0 si está elegida y -1 si no).
 */
export function tabKeys<T>(ids: readonly T[], current: T, select: (id: T) => void) {
  return (e: KeyboardEvent<HTMLElement>) => {
    const to = arrowTarget(e.key, ids.indexOf(current), ids.length);
    if (to == null) return;
    e.preventDefault();
    // Que no llegue al gráfico (las ventanas van en un portal, pero los eventos de React suben igual hasta él).
    e.stopPropagation();
    select(ids[to]!);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };
}

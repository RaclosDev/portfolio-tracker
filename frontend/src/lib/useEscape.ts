import { useEffect } from 'react';

/** Escape cierra la ficha, salvo que lo use antes un campo, un menú, un diálogo o una herramienta del gráfico. */
export function useEscape(close: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open], [popover]:popover-open')) return;
      if ((e.target as HTMLElement | null)?.closest('input, textarea, select')) return;
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, enabled]);
}

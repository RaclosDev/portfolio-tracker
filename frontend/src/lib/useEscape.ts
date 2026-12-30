import { useEffect } from 'react';
import { OPEN_POPOVER } from './ownCancel.ts';

/** Escape cierra la ficha, salvo que lo use antes un campo, un menú, un diálogo o una herramienta del gráfico. */
export function useEscape(close: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector(`dialog[open], ${OPEN_POPOVER}`)) return;
      if ((e.target as HTMLElement | null)?.closest('input, textarea, select')) return;
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, enabled]);
}

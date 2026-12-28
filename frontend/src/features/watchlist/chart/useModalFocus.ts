import { useEffect, useState, type RefObject } from 'react';
import { useBackClose } from '../../../components/backClose.ts';
import { modalHost } from '../../../lib/modalHost.ts';
import { trapTarget } from './focusTrap.ts';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * Dónde montar una ventana del gráfico: con el gráfico a pantalla completa (la del navegador), dentro de él, porque
 * lo que está fuera del elemento a pantalla completa no se ve (la ventana de indicadores se abría detrás); si no,
 * donde las demás ventanas (dentro de la ficha, si está abierta).
 */
function chartModalHost(): HTMLElement {
  const full = document.fullscreenElement;
  return full instanceof HTMLElement ? full : modalHost();
}

/**
 * Foco de las ventanas propias del gráfico (indicadores, ajustes, ajustes de un indicador, búsqueda de símbolos).
 * No usan `Dialog` (un `<dialog>` con su cabecera): son copia de las de TradingView, con su propia cabecera,
 * pestañas y pie, y se montan dentro de la ficha (que ya es un `<dialog>`) para no quedar tapadas. Así que hacen a
 * mano lo que `Dialog` da hecho: el foco entra en la ventana (en el campo marcado con autoFocus o en la propia
 * ventana, para que Escape llegue), Tab no sale de ella, al cerrar vuelve a donde estaba, y «Atrás» del móvil la
 * cierra a ella y no a la ficha de debajo.
 *
 * Devuelve dónde montarla, decidido una sola vez al abrirse: con otro diálogo encima (editar un aviso), al repintarse se
 * mudaba dentro de él y se cerraban los dos.
 */
export function useModalFocus(ref: RefObject<HTMLElement | null>, onClose: () => void): HTMLElement {
  const [host] = useState(chartModalHost);
  useBackClose(onClose);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.getClientRects().length > 0);
      const to = trapTarget(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey);
      if (to == null) return;
      e.preventDefault();
      items[to]!.focus();
    };
    el.addEventListener('keydown', onKey);
    return () => {
      el.removeEventListener('keydown', onKey);
      // Al control que la abrió (si sigue en pantalla; el menú contextual, por ejemplo, ya se ha cerrado).
      if (before?.isConnected && !el.contains(before)) before.focus({ preventScroll: true });
    };
    // Una vez por ventana abierta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return host;
}

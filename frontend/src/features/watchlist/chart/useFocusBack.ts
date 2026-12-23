import { useEffect, useRef, type RefObject } from 'react';

/**
 * Devuelve el foco al gráfico cuando desaparece (o se desactiva) lo que se ha pulsado en él: una herramienta de un
 * submenú, un valor de «Comparar», la papelera de un dibujo… El navegador lo deja en la página, y desde ahí Escape
 * cierra la ficha y Ctrl+Z no llega al gráfico. Lo recibe el propio gráfico (o su ventana abierta), que no es un campo: en
 * el móvil no sale el teclado. No se toca si lo tiene otra cosa, ni con un menú o un diálogo de la app abiertos.
 */
export function useFocusBack(root: RefObject<HTMLElement | null>): void {
  /** Lo último que tuvo el foco, o se pulsó, era del gráfico (o de una ventana que abrió él). */
  const mine = useRef(false);
  const restore = useRef(() => {
    const el = root.current;
    const now = document.activeElement;
    if (!mine.current || !el || (now && now !== document.body && !now.matches(':disabled'))) return;
    if (document.querySelector('[popover="auto"]:popover-open')) return;
    if ([...document.querySelectorAll('dialog[open]')].some((m) => !m.contains(el))) return;
    // Con una ventana del gráfico abierta («Comparar», los indicadores), a la ventana: Escape es para cerrarla a ella.
    const own = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].findLast((m) => !m.contains(el));
    (own ?? el).focus({ preventScroll: true });
  });
  useEffect(() => {
    let timer = 0;
    const track = (e: Event) => {
      const el = root.current;
      const t = e.target;
      if (!el || !(t instanceof Element)) return;
      if (el.contains(t)) mine.current = true;
      else {
        const over = t.closest('dialog, [role="dialog"], [popover]');
        if (!over || over.contains(el)) mine.current = false;
      }
    };
    // Al perderlo, un momento después: así se sabe si ha pasado a otro sitio.
    const later = () => {
      if (!mine.current) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => restore.current());
    };
    document.addEventListener('focusin', track);
    document.addEventListener('pointerdown', track, true);
    document.addEventListener('focusout', later);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('focusin', track);
      document.removeEventListener('pointerdown', track, true);
      document.removeEventListener('focusout', later);
    };
  }, [root]);
  // Al quitar del documento lo que tenía el foco no todos los navegadores avisan: se mira tras cada pintado (con el foco
  // en su sitio, que es lo normal, es una comparación).
  useEffect(() => restore.current());
}

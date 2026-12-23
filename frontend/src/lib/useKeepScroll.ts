import { useLayoutEffect } from 'react';

let holders = 0;

/** Mientras `on`, guarda por dónde iba la página y la deja ahí al cerrar, también si se cierra con «Atrás». */
export function useKeepScroll(on: boolean) {
  useLayoutEffect(() => {
    if (!on) return;
    holders++;
    const y = window.scrollY;
    const path = location.pathname;
    return () => {
      holders--;
      // Si otra ficha ha tomado el relevo, la página ya la coloca ella al cerrarse.
      const back = () => { if (!holders && location.pathname === path) window.scrollTo({ top: y, behavior: 'instant' }); };
      // El navegador coloca la página por su cuenta al ir atrás: se corrige cuando ya lo ha hecho.
      requestAnimationFrame(() => { back(); requestAnimationFrame(back); });
    };
  }, [on]);
}

import { useLayoutEffect } from 'react';

/** Mientras `on`, guarda por dónde iba la página y la deja ahí al cerrar, también si se cierra con «Atrás». */
export function useKeepScroll(on: boolean) {
  useLayoutEffect(() => {
    if (!on) return;
    const y = window.scrollY;
    const path = location.pathname;
    return () => {
      const back = () => { if (location.pathname === path) window.scrollTo({ top: y, behavior: 'instant' }); };
      // El navegador coloca la página por su cuenta al ir atrás: se corrige cuando ya lo ha hecho.
      requestAnimationFrame(() => { back(); requestAnimationFrame(back); });
    };
  }, [on]);
}

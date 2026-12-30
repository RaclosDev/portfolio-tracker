import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import { backSettled } from '../components/backClose.ts';
import { confirmLeave, mustAsk } from '../components/unsaved.ts';

/** `first`: lo que va justo antes de cambiar de pantalla, solo si se cambia. */
export type Go = (to: string, options?: { first?: () => void; state?: unknown }) => void;

/** ¿Es la pantalla abierta? (La demo vive bajo /demo.) */
export const isHere = (path: string) => window.location.pathname.endsWith(path);

/**
 * Ir a otra pantalla de la app. Todo lo que pulsa la persona (otra lista, otra sección, otra pestaña de Cartera, un
 * aviso) pasa por aquí: con algo escrito en la ficha abierta se pregunta antes y, si se sigue editando, no se mueve nada.
 * Lo que la app cambia sola (`navigate` con `replace`) no pregunta.
 */
export function useGo(): Go {
  const navigate = useNavigate();
  return useCallback((to, { first, state } = {}) => {
    const leave = () => {
      first?.();
      void navigate(to, { state });
    };
    if (isHere(to) || !mustAsk()) return leave();
    void confirmLeave().then(async (ok) => {
      if (!ok) return;
      await backSettled();
      leave();
    });
  }, [navigate]);
}

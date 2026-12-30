import { useEffect, useRef } from 'react';
import { confirmAction } from './feedback.tsx';

/**
 * Cambios sin guardar de lo que se edita fuera de un diálogo (la ficha de Vigilar, los precios de venta y los datos
 * del valor en Cartera). Quien los tiene los anuncia con `useUnsaved`, y quien va a cerrar la ficha pregunta antes con
 * `confirmLeave`: así «Atrás» y ✕ no se llevan lo escrito sin avisar.
 */
type Leave = () => Promise<boolean>;

const pending = new Set<Leave>();

/** La pregunta de siempre antes de perder lo escrito. Con `action`, dice también qué se hace al aceptar. */
export const askDiscard = (action?: { message: string; confirmLabel: string }) =>
  confirmAction({
    title: '¿Descartar los cambios?',
    message: '',
    confirmLabel: 'Descartar',
    ...action,
    cancelLabel: 'Seguir editando',
    danger: true,
  });

/** ¿Hay algo por lo que preguntar antes de cerrar la ficha? */
export const mustAsk = () => pending.size > 0;

/** ¿Se puede cerrar? Verdadero si no hay nada a medias o se acepta perderlo (o se ha guardado). */
export async function confirmLeave(): Promise<boolean> {
  for (const leave of [...pending]) if (!(await leave())) return false;
  return true;
}

/** Apunta `leave` (por defecto, preguntar) mientras haya cambios. Devuelve cómo quitarlo. */
export function trackUnsaved(leave: Leave = () => askDiscard()): () => void {
  pending.add(leave);
  return () => { pending.delete(leave); };
}

let guarded = 0;
/** ¿Hay algo escrito sin guardar, en un diálogo o en una ficha? */
export const hasUnsaved = () => guarded > 0;

let leaving = false;
/** La sesión ya está cerrada: no queda nada que guardar, y si el navegador preguntara se podría cancelar la salida. */
export function stopUnloadGuard(): void {
  leaving = true;
}

/** Recargar o cerrar la pestaña con algo a medias: que lo pregunte el navegador. */
export function useUnloadGuard(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    const ask = (e: BeforeUnloadEvent) => { if (!leaving) e.preventDefault(); };
    guarded++;
    window.addEventListener('beforeunload', ask);
    return () => { guarded--; window.removeEventListener('beforeunload', ask); };
  }, [dirty]);
}

/** Mientras `dirty`, cerrar la ficha pasa antes por `leave`. */
export function useUnsaved(dirty: boolean, leave: Leave = () => askDiscard()): void {
  const latest = useRef(leave);
  useEffect(() => { latest.current = leave; });
  useUnloadGuard(dirty);
  useEffect(() => (dirty ? trackUnsaved(() => latest.current()) : undefined), [dirty]);
}

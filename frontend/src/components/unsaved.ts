import { useEffect, useRef } from 'react';
import { confirmAction } from './feedback.tsx';

/**
 * Cambios sin guardar de lo que se edita fuera de un diálogo (la ficha de Vigilar, los precios de venta y los datos
 * del valor en Cartera). Quien los tiene los anuncia con `useUnsaved`, y quien va a cerrar la ficha pregunta antes con
 * `confirmLeave`: así «Atrás» y ✕ no se llevan lo escrito sin avisar.
 */
type Leave = () => Promise<boolean>;

const pending = new Set<Leave>();

/** La pregunta de siempre antes de perder lo escrito. */
export const askDiscard = () =>
  confirmAction({
    title: '¿Descartar los cambios?',
    message: 'Has hecho cambios que todavía no se han guardado.',
    confirmLabel: 'Descartar',
    danger: true,
  });

/** ¿Se puede cerrar? Verdadero si no hay nada a medias o se acepta perderlo (o se ha guardado). */
export async function confirmLeave(): Promise<boolean> {
  for (const leave of [...pending]) if (!(await leave())) return false;
  return true;
}

/** Apunta `leave` (por defecto, preguntar) mientras haya cambios. Devuelve cómo quitarlo. */
export function trackUnsaved(leave: Leave = askDiscard): () => void {
  pending.add(leave);
  return () => { pending.delete(leave); };
}

/** Mientras `dirty`, cerrar la ficha pasa antes por `leave`. */
export function useUnsaved(dirty: boolean, leave: Leave = askDiscard): void {
  const latest = useRef(leave);
  useEffect(() => { latest.current = leave; });
  useEffect(() => (dirty ? trackUnsaved(() => latest.current()) : undefined), [dirty]);
}

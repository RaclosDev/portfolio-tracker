import { createContext, useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import { isLosing } from '../api/userData.ts';
import { isWorking } from '../lib/saving.ts';
import { confirmAction } from './feedback.tsx';

/**
 * Cambios sin guardar de lo que se edita fuera de un diálogo (la ficha de Vigilar, los precios de venta y los datos
 * del valor en Cartera). Quien los tiene los anuncia con `useUnsaved`, y quien va a cerrar la ficha pregunta antes con
 * `confirmLeave`: así «Atrás» y ✕ no se llevan lo escrito sin avisar.
 */
type Leave = () => Promise<boolean>;

/** Dónde está lo que se edita: en la página o en la ficha del buscador, que se abre encima y se cierra sin tocar la página. */
type Layer = 'page' | 'preview';
export const LeaveLayer = createContext<Layer>('page');

const pending = new Map<Leave, Layer>();
const watching = new Set<() => void>();
const changed = () => watching.forEach((f) => f());
const watch = (f: () => void) => { watching.add(f); return () => { watching.delete(f); }; };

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
/** Lo mismo, y vuelve a pintar cuando cambia. */
export const useMustAsk = () => useSyncExternalStore(watch, mustAsk);

/** ¿Se puede cerrar? Verdadero si no hay nada a medias o se acepta perderlo (o se ha guardado). Con `layer`, solo lo de ahí. */
export async function confirmLeave(layer?: Layer): Promise<boolean> {
  for (const [leave, at] of [...pending]) if ((!layer || at === layer) && !(await leave())) return false;
  return true;
}

/** Ya se ha aceptado perder lo que hay a medias: cerrarlo enseguida no lo vuelve a preguntar. */
export const letGo = () => { pending.clear(); changed(); };

/** Apunta `leave` (por defecto, preguntar) mientras haya cambios. Devuelve cómo quitarlo. */
export function trackUnsaved(leave: Leave = () => askDiscard(), layer: Layer = 'page'): () => void {
  pending.set(leave, layer);
  changed();
  return () => { pending.delete(leave); changed(); };
}

let guarded = 0;
/** ¿Hay algo escrito sin guardar, en un diálogo o en una ficha? */
export const hasUnsaved = () => guarded > 0;

let leaving = false;
/** La sesión ya está cerrada: no queda nada que guardar, y si el navegador preguntara se podría cancelar la salida. */
export function stopUnloadGuard(): void {
  leaving = true;
}

/** Recargar o cerrar la pestaña con algo a medias o guardándose: que lo pregunte el navegador. */
globalThis.addEventListener?.('beforeunload', (e) => { if (!leaving && (guarded || isWorking() || isLosing())) e.preventDefault(); });

export function useUnloadGuard(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    guarded++;
    return () => { guarded--; };
  }, [dirty]);
}

/** Mientras `dirty`, cerrar la ficha pasa antes por `leave`. */
export function useUnsaved(dirty: boolean, leave: Leave = () => askDiscard()): void {
  const latest = useRef(leave);
  useEffect(() => { latest.current = leave; });
  useUnloadGuard(dirty);
  const layer = useContext(LeaveLayer);
  useEffect(() => (dirty ? trackUnsaved(() => latest.current(), layer) : undefined), [dirty, layer]);
}

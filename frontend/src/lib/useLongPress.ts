import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';

const HOLD_MS = 500;
/** Lo que se puede mover el dedo sin que deje de ser una pulsación. */
const SLOP = 10;

/**
 * Pulsación larga con el dedo sobre un elemento de una lista. Mover el dedo (bajar la página) la anula. Al soltar, el
 * navegador manda además un clic: `consumed()` dice, una sola vez, que ese clic ya está atendido.
 */
export function useLongPress<T>(onPress: (item: T) => void, enabled = true) {
  const state = useRef<{ timer: number; x: number; y: number; done: boolean }>({ timer: 0, x: 0, y: 0, done: false });
  const cancel = () => window.clearTimeout(state.current.timer);
  useEffect(() => cancel, []);
  const handlers = (item: T) => (enabled ? {
    onPointerDown: (e: PointerEvent) => {
      cancel();
      state.current.done = false;
      if (e.pointerType === 'mouse' || !e.isPrimary) return;
      state.current.x = e.clientX;
      state.current.y = e.clientY;
      state.current.timer = window.setTimeout(() => {
        state.current.done = true;
        navigator.vibrate?.(10);
        onPress(item);
      }, HOLD_MS);
    },
    onPointerMove: (e: PointerEvent) => {
      if (Math.hypot(e.clientX - state.current.x, e.clientY - state.current.y) > SLOP) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    // Android abre su menú con el mismo gesto.
    onContextMenu: (e: MouseEvent) => { if (state.current.done) e.preventDefault(); },
  } : {});
  const consumed = () => {
    const { done } = state.current;
    state.current.done = false;
    return done;
  };
  return { handlers, consumed };
}

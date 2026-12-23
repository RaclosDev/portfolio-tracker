import { useLayoutEffect } from 'react';

/**
 * Clases que la app pone en `<html>` para que unas partes de la página se adapten a otras (la barra de abajo se esconde
 * al escribir, la página no se desliza detrás de la ficha…).
 *
 * Antes eran reglas `html:has(…)`: con `:has()` en la raíz, cada cambio del documento obligaba al navegador a repasar el
 * estilo de la página entera. Con una lista de 300 valores en un móvil, medio segundo por toque. No las traigas de
 * vuelta (`rootClass.test.ts` lo vigila).
 */
type RootClass = 'has-ficha' | 'has-bulkbar' | 'has-toasts' | 'is-typing' | 'is-writing';

const holders = new Map<RootClass, number>();

/** Pone la clase y devuelve cómo quitarla; mientras quede alguien que la use, sigue puesta. */
export function holdRootClass(name: RootClass): () => void {
  holders.set(name, (holders.get(name) ?? 0) + 1);
  document.documentElement.classList.add(name);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const left = holders.get(name)! - 1;
    holders.set(name, left);
    if (!left) document.documentElement.classList.remove(name);
  };
}

export function useRootClass(name: RootClass, on: boolean) {
  useLayoutEffect(() => (on ? holdRootClass(name) : undefined), [name, on]);
}

const NOT_TEXT = /^(checkbox|radio|button|submit)$/;

/** `is-writing`: el foco está en un campo cualquiera; `is-typing`: en uno que abre el teclado. */
export function trackTyping() {
  const root = document.documentElement.classList;
  const update = () => {
    const el = document.activeElement;
    const writing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
    root.toggle('is-writing', writing);
    root.toggle('is-typing', writing && !NOT_TEXT.test(el.type));
  };
  document.addEventListener('focusin', update);
  // Al salir de un campo hacia otro, `focusin` llega justo después: se mira cuando el foco ya está en su sitio.
  document.addEventListener('focusout', () => queueMicrotask(update));
  // Un campo que se quita del documento con el foco puesto no avisa: se mira al siguiente toque o tecla.
  for (const type of ['pointerdown', 'keyup']) document.addEventListener(type, () => { if (root.contains('is-writing')) setTimeout(update); }, { passive: true });
}

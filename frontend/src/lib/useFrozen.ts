import { useLayoutEffect, type RefObject } from 'react';

const EVENTS = ['mousedown', 'click', 'keydown'] as const;

/**
 * Mientras `on` (se está guardando), lo de dentro se ve igual y conserva el foco, pero no se deja cambiar: el formulario se
 * cierra al responder y lo corregido entre medias se perdía sin decirlo. Con `disabled` o `inert` se iría el foco. Lo marcado
 * con `data-cancel` sigue funcionando.
 */
export function useFrozen(ref: RefObject<HTMLElement | null>, on: boolean) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    const fields = [...el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')].filter((f) => !f.readOnly);
    fields.forEach((f) => { f.readOnly = true; });
    // Listas, casillas y botones no tienen «solo lectura».
    const stop = (e: Event) => {
      if ((e.target as Element).closest('[data-cancel]') || ['Tab', 'Escape'].includes((e as KeyboardEvent).key)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    EVENTS.forEach((type) => el.addEventListener(type, stop, true));
    return () => {
      fields.forEach((f) => { f.readOnly = false; });
      EVENTS.forEach((type) => el.removeEventListener(type, stop, true));
    };
  }, [ref, on]);
}

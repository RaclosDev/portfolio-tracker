import type { KeyboardEvent } from 'react';

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]';

/** En una pantalla que tapa el resto sin ser un `<dialog>`: con el tabulador se da la vuelta, sin salir a lo de debajo. */
export function keepTabInside(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'Tab' || e.defaultPrevented || !e.currentTarget.contains(e.target as Node)) return;
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.tabIndex >= 0 && x.checkVisibility({ visibilityProperty: true }));
  const edge = e.shiftKey ? all[0] : all.at(-1);
  if (!edge || (document.activeElement !== edge && !(e.shiftKey && document.activeElement === e.currentTarget))) return;
  e.preventDefault();
  (e.shiftKey ? all.at(-1)! : all[0]!).focus();
}

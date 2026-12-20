/**
 * Dónde montar una ventana modal propia (con `createPortal`): dentro del `<dialog>` modal abierto más alto si lo hay
 * (la ficha de un valor), porque un `<dialog>` abierto con `showModal()` va en la capa superior y taparía cualquier
 * cosa montada en `body`; si no hay ninguno, en `body`.
 */
export function modalHost(): HTMLElement {
  const open = [...document.querySelectorAll('dialog')].filter((d) => d.matches(':modal'));
  return open.at(-1) ?? document.body;
}

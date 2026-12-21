/**
 * Adónde va el foco al pulsar Tab dentro de una ventana modal: del último control al primero y, con Mayúsculas, del
 * primero (o de la propia ventana) al último. `null`: el navegador lo mueve solo, sin salir de la ventana.
 */
export function trapTarget(count: number, index: number, shift: boolean): number | null {
  if (count === 0) return null;
  if (shift) return index <= 0 ? count - 1 : null;
  return index < 0 || index >= count - 1 ? 0 : null;
}

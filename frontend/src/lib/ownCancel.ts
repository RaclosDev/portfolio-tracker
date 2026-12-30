import type { SyntheticEvent } from 'react';

/** Algo abierto que se queda con Escape. La zona de avisos flotantes también es un popover, pero no lo atiende. */
export const OPEN_POPOVER = '[popover]:not(.toasts):popover-open';

/**
 * Escape en una ventana `<dialog>`: `close` decide si se cierra. React hace subir el `cancel` de una ventana abierta
 * encima (la pinta la de debajo) y se cerraban las dos: cada una atiende solo el suyo.
 */
export const onOwnCancel = (close: () => void) => (e: SyntheticEvent<HTMLDialogElement>): void => {
  if (e.target !== e.currentTarget) return;
  e.preventDefault();
  close();
};

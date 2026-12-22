import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Icon } from './Icon.tsx';
import { useBackClose } from './backClose.ts';
import { askDiscard, useUnloadGuard } from './unsaved.ts';

interface Props {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  className?: string;
  /** Hay cambios sin guardar: pulsar fuera no cierra, y Escape o ✕ piden confirmación antes de descartarlos. */
  dirty?: boolean;
}

/** Modal accesible basado en <dialog> nativo (foco, Escape y fondo gestionados por el navegador). */
export function Dialog({ title, onClose, children, footer, wide, className, dirty }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useUnloadGuard(!!dirty);
  const titleId = useId(); // único: puede haber dos abiertos a la vez (la confirmación sobre un formulario)

  const requestClose = async () => {
    if (dirty && !(await askDiscard())) return;
    onClose();
  };
  // «Atrás» (gesto del móvil incluido) cierra el diálogo como el botón ✕.
  useBackClose(() => void requestClose());

  useEffect(() => {
    const el = ref.current!;
    // Al cerrarse, el foco vuelve al botón que lo abrió (el navegador no lo hace si el diálogo sale antes de la página).
    const opener = document.activeElement as HTMLElement | null;
    if (!el.open) el.showModal();
    // showModal() enfoca el primer control (el botón cerrar, con su marco de foco): preferimos el campo marcado y, si
    // no hay, el título, que además es lo primero que debe leer un lector de pantalla.
    const field = el.querySelector<HTMLElement>('[data-autofocus]');
    if (field) field.focus();
    else if (document.activeElement?.matches('.dialog__header > .icon-btn')) el.querySelector<HTMLElement>('.dialog__header > h2')?.focus();
    return () => {
      el.close();
      requestAnimationFrame(() => { if (document.activeElement === document.body && opener?.isConnected) opener.focus({ preventScroll: true }); });
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={`dialog${wide ? ' dialog--wide' : ''}${className ? ` ${className}` : ''}`}
      onCancel={(e) => {
        e.preventDefault();
        void requestClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current && !dirty) onClose();
      }}
      aria-labelledby={titleId}
    >
      <header className="dialog__header">
        <h2 id={titleId} tabIndex={-1}>{title}</h2>
        <button type="button" className="icon-btn" onClick={() => void requestClose()} aria-label="Cerrar">
          <Icon name="close" size={18} />
        </button>
      </header>
      <div className="dialog__body">{children}</div>
      {footer && (
        <footer
          className="dialog__footer"
          // «Cancelar» (marcado con data-cancel) con cambios sin guardar también pregunta: en el móvil un toque cerca
          // del botón cae en él y se perdía lo escrito sin aviso.
          onClickCapture={(e) => {
            if (!dirty || !(e.target instanceof Element) || !e.target.closest('[data-cancel]')) return;
            e.stopPropagation();
            e.preventDefault();
            void requestClose();
          }}
        >
          {footer}
        </footer>
      )}
    </dialog>
  );
}

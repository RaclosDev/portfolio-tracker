import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Icon } from './Icon.tsx';
import { useBackClose } from './backClose.ts';
import { askDiscard, useUnloadGuard } from './unsaved.ts';
import { onOwnCancel, OPEN_POPOVER } from '../lib/ownCancel.ts';
import { useFrozen } from '../lib/useFrozen.ts';

/** Pantallas donde los diálogos son hojas pegadas abajo (la misma condición que en styles.css). */
const SHEET = '(max-width: 500px), (max-width: 700px) and (min-height: 501px)';

interface Props {
  title: string;
  /** Con una pantalla dentro de otra: la flecha de volver, a la izquierda del título. */
  onBack?: () => void;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  className?: string;
  /** Hay cambios sin guardar: pulsar fuera no cierra, y Escape o ✕ piden confirmación antes de descartarlos. */
  dirty?: boolean;
  /** Guardando: no se cierra hasta saber cómo ha ido. */
  busy?: boolean;
  /** Lo de dentro no se deja cambiar. Por defecto, mientras `busy`. */
  frozen?: boolean;
}

/** Botón que abrió el diálogo que se acaba de quitar: si otro ocupa su sitio en el mismo cambio, lo hereda. */
let handedOver: HTMLElement | null = null;

/** Modal accesible basado en <dialog> nativo (foco, Escape y fondo gestionados por el navegador). */
export function Dialog({ title, onBack, onClose, children, footer, wide, className, dirty, busy, frozen = busy }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useFrozen(body, !!frozen);
  useUnloadGuard(!!dirty);
  const titleId = useId(); // único: puede haber dos abiertos a la vez (la confirmación sobre un formulario)

  const saving = useRef(busy);
  useEffect(() => { saving.current = busy; });
  const requestClose = async () => {
    // «Guardar» y Escape casi a la vez: que se guarda se sabe un instante después, y entonces no se pregunta.
    if (dirty && !busy) await new Promise((done) => window.setTimeout(done, 0));
    if (busy || saving.current || (dirty && !(await askDiscard()))) return;
    onClose();
  };
  // «Atrás» (gesto del móvil incluido) cierra el diálogo como el botón ✕.
  useBackClose(() => void requestClose());

  useEffect(() => {
    const el = ref.current!;
    // Al cerrarse, el foco vuelve al botón que lo abrió (el navegador no lo hace si el diálogo sale antes de la página).
    const active = document.activeElement as HTMLElement | null;
    const opener = active === document.body ? handedOver ?? active : active;
    if (!el.open) el.showModal();
    openedAt.current = performance.now();
    // showModal() enfoca el primer control (el botón cerrar, con su marco de foco): preferimos el campo marcado y, si
    // no hay, el título, que además es lo primero que debe leer un lector de pantalla.
    const field = el.querySelector<HTMLElement>('[data-autofocus]');
    if (field) field.focus();
    else if (document.activeElement?.matches('.dialog__header > .icon-btn')) el.querySelector<HTMLElement>('.dialog__header > h2')?.focus();
    return () => {
      el.close();
      handedOver = opener;
      queueMicrotask(() => { handedOver = null; });
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return;
        opener?.focus({ preventScroll: true });
        // El botón que se pulsó pudo quedar desactivado (guardando): el foco sigue en el diálogo de debajo.
        if (document.activeElement === document.body) [...document.querySelectorAll('dialog[open]')].pop()?.querySelector<HTMLElement>('.btn--primary')?.focus({ preventScroll: true });
      });
    };
  }, []);

  // En el móvil es una hoja que sale de abajo: se baja arrastrando su cabecera, como en cualquier app.
  const openedAt = useRef(0);
  const drag = useRef<{ y: number; t: number } | null>(null);
  const move = (dy: number, settle = false) => {
    const el = ref.current!;
    el.style.transition = settle ? 'translate 180ms ease-out' : 'none';
    el.style.translate = dy > 0 ? `0 ${dy}px` : '';
  };
  const dragEnd = (y: number, t: number, cancelled = false) => {
    const from = drag.current;
    drag.current = null;
    if (!from) return;
    const dy = y - from.y;
    const go = !cancelled && dy > 24 && (dy > 120 || dy / Math.max(1, t - from.t) > 0.6);
    move(0, true);
    if (go) void requestClose();
  };

  return (
    <dialog
      ref={ref}
      className={`dialog${wide ? ' dialog--wide' : ''}${className ? ` ${className}` : ''}`}
      // Escape se atiende aquí: a la segunda seguida, Chrome cierra el diálogo sin dejar impedirlo y el formulario se
      // quedaba escondido, con el aviso de error dentro. Con una lista desplegada, el primer Escape es suyo.
      onKeyDown={(e) => {
        const el = e.target as Element;
        if (e.key !== 'Escape' || e.defaultPrevented || el.closest('dialog') !== ref.current || ref.current?.querySelector(OPEN_POPOVER)) return;
        e.preventDefault();
        void requestClose();
      }}
      onCancel={onOwnCancel(() => void requestClose())}
      onClose={(e) => { if (e.target === ref.current && ref.current.isConnected && !ref.current.open && !document.querySelector('dialog[open]')) ref.current.showModal(); }}
      onMouseDown={(e) => {
        // Recién abierto no: el segundo de dos toques seguidos en «Añadir» caía en el fondo y lo cerraba.
        if (e.target === ref.current && !dirty && e.timeStamp - openedAt.current > 400) onClose();
      }}
      aria-labelledby={titleId}
    >
      <header
        className="dialog__header"
        onPointerDown={(e) => {
          if (e.pointerType !== 'touch' || !matchMedia(SHEET).matches || (e.target as Element).closest('button')) return;
          drag.current = { y: e.clientY, t: e.timeStamp };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => { if (drag.current) move(e.clientY - drag.current.y); }}
        onPointerUp={(e) => dragEnd(e.clientY, e.timeStamp)}
        onPointerCancel={(e) => dragEnd(e.clientY, e.timeStamp, true)}
      >
        {onBack && (
          <button type="button" className="icon-btn dialog__back" onClick={onBack} aria-label="Volver">
            <Icon name="chevron" size={20} />
          </button>
        )}
        <h2 id={titleId} tabIndex={-1}>{title}</h2>
        <button type="button" className="icon-btn" onClick={() => void requestClose()} aria-label="Cerrar">
          <Icon name="close" size={18} />
        </button>
      </header>
      <div ref={body} className="dialog__body">{children}</div>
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

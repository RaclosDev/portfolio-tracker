import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useRootClass } from '../lib/rootClass.ts';
import { offlineHint, readableError } from '../lib/errorMessage.ts';
import { privateText } from '../lib/privacy.ts';
import { Dialog } from './Dialog.tsx';

/*
 * Avisos breves (toasts) y confirmación con el estilo de la app, sin tener que pasar nada por props:
 *  - toast('Guardado') / toast('No se pudo guardar', { kind: 'error' }) / toast('Valor quitado', { action: { label: 'Deshacer', onClick } })
 *  - if (await confirmAction({ title, message, confirmLabel, danger: true })) …
 * <FeedbackHost /> se monta una sola vez en main.tsx y pinta ambos.
 */

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
  /** Varios seguidos de la misma clase se juntan en un aviso, y su botón los deshace todos, del último al primero. */
  group?: { key: string; text: (n: number) => string; /** Al revés: del primero al último (repetir, en vez de deshacer). */ forward?: boolean };
  /** Lo que se deshace («operation:7»): un aviso posterior sobre lo mismo lo retira, que ya no se podría deshacer. */
  about?: string;
  /** Lo demás que ha cambiado a la vez, con el mismo efecto: retira sus avisos y, si este lleva `about` y cambia después, se retira él. */
  over?: string[];
}
interface Step { run: ToastAction['onClick']; message: string; about?: string; over?: string[] }
interface Toast {
  id: number;
  message: string;
  kind: 'ok' | 'error';
  action?: ToastAction;
  /** Lo que queda por hacer al pulsar el botón: se vacía de atrás adelante. */
  steps: Step[];
  running?: boolean;
  duration: number;
}
interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  resolve: (ok: boolean) => void;
}

let toasts: Toast[] = [];
let confirmReq: ConfirmRequest | null = null;
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Quita de los avisos lo que ya no se puede deshacer; el que junta varios se queda con los demás. */
function retire(list: Toast[], stale: (string | undefined)[]): Toast[] {
  return list.flatMap((t) => {
    if (t.running) return [t];
    const steps = t.steps.filter((s) => ![s.about, ...(s.over ?? [])].some((x) => x && stale.includes(x)));
    if (steps.length === t.steps.length) return [t];
    return steps.length ? [{ ...t, steps, message: steps.length > 1 && t.action?.group ? t.action.group.text(steps.length) : steps[0]!.message }] : [];
  });
}

export function toast(message: string, opts: { kind?: 'ok' | 'error'; action?: ToastAction; duration?: number; /** Lo que acaba de cambiar sin ofrecer deshacerlo. */ changed?: string[] } = {}) {
  const kind = opts.kind ?? 'ok';
  // Con acción (Deshacer) o error se deja más tiempo para leerlo y reaccionar: en el móvil, 8 s no daban.
  const duration = opts.duration ?? (opts.action ? 15000 : kind === 'error' ? 7000 : 3500);
  const group = opts.action?.group;
  toasts = retire(toasts, [opts.action?.about, ...(opts.action?.over ?? []), ...(opts.changed ?? [])]);
  const joined = group && toasts.find((x) => x.action?.group?.key === group.key && !x.running);
  const steps = [...(joined?.steps ?? []), ...(opts.action ? [{ run: opts.action.onClick, message, about: opts.action.about, over: opts.action.about ? opts.action.over : undefined }] : [])];
  const t: Toast = { id: nextId++, message: joined && steps.length > 1 ? group.text(steps.length) : message, kind, action: opts.action, steps, duration };
  // El mismo aviso otra vez sustituye al anterior, salvo que lleve su propio «Deshacer»: se perdería.
  const rest = toasts.filter((x) => x !== joined && (x.message !== message || (x.action && x.kind === 'ok')));
  // Como mucho 3 a la vez; se van antes los que no ofrecen nada.
  while (rest.length > 2) rest.splice(Math.max(0, rest.findIndex((x) => !x.action)), 1);
  toasts = [...rest, t];
  emit();
  return t.id;
}

/** Ha vuelto a cambiar: se van los avisos cuyo `about` empieza así. */
export function retireToasts(about: string) {
  toasts = retire(toasts, toasts.flatMap((t) => t.steps.map((s) => s.about)).filter((x) => x?.startsWith(about)));
  emit();
}

export function dismissToast(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

/**
 * Mensaje legible de un error de la API o de la app; si es técnico (sin red, tiempo agotado, fallo del servidor),
 * el genérico de quien llama. Sin red el usuario leía «Failed to fetch» o «Error 502» (ver `lib/errorMessage.ts`).
 */
export const errorText = (e: unknown, fallback = 'No se pudo completar la acción.') =>
  privateText(readableError(e) ?? offlineHint(fallback));

/**
 * Error de un formulario: los fallos de validación que trae la API (`issues` de `ApiError`) o, sin ellos, el mensaje.
 * Con `fields`, cada uno con su campo delante.
 */
export function formError(e: unknown, fallback?: string, fields = false): string {
  // Se vuelve a entrar encima del formulario: el aviso viejo no pinta nada al volver.
  if ((e as { status?: number } | null)?.status === 401) return '';
  const issues = (e as { issues?: { path: string; message: string }[] } | null)?.issues;
  const text = issues?.map((i) => (fields && i.path ? `${i.path}: ${i.message}` : i.message)).filter(Boolean).join(' · ');
  return text ? privateText(text) : errorText(e, fallback);
}

/** Aviso de error estándar, para usar en onError o en un catch. */
export const toastError = (fallback: string) => (e: unknown): void => {
  // Sin devolver nada: el número del aviso pasaba por un «ha ido bien» en `const ok = await x.catch(toastError(…))`.
  toast(errorText(e, fallback), { kind: 'error' });
};

/** Sustituto de window.confirm() con el estilo de la app. */
export function confirmAction(req: Omit<ConfirmRequest, 'resolve'>) {
  return new Promise<boolean>((resolve) => {
    confirmReq?.resolve(false);
    confirmReq = { ...req, resolve };
    emit();
  });
}

const finishConfirm = (ok: boolean) => {
  confirmReq?.resolve(ok);
  confirmReq = null;
  emit();
};

export function FeedbackHost() {
  const list = useSyncExternalStore(subscribe, () => toasts);
  const req = useSyncExternalStore(subscribe, () => confirmReq);
  const region = useRef<HTMLDivElement>(null);
  useRootClass('has-toasts', list.length > 0);
  // Con un diálogo modal abierto, todo lo que está fuera es inerte: el aviso se veía encima pero «Deshacer» no
  // se podía tocar. Mientras haya avisos, la zona va dentro del diálogo abierto de más arriba.
  const [host, setHost] = useState<Element | null>(null);
  // En una confirmación no entra: «Compra guardada. Deshacer» bajo «¿Descartar los cambios?» parecía lo que se descarta.
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!list.length) {
      setHeld(false);
      return setHost(null);
    }
    // Con el gráfico a pantalla completa pasa igual con todo lo que queda fuera de él, también el diálogo que lo contiene.
    const update = () => {
      const full = document.fullscreenElement;
      setHeld(!!document.querySelector('.dialog--confirm[open]'));
      setHost([...document.querySelectorAll('dialog[open]:not(.dialog--confirm)')].filter((d) => !full || !d.contains(full)).pop() ?? full);
    };
    update();
    document.addEventListener('fullscreenchange', update);
    const mo = new MutationObserver(update);
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    return () => { mo.disconnect(); document.removeEventListener('fullscreenchange', update); };
  }, [list.length]);
  // Los diálogos abiertos con showModal() van en la "capa superior", por encima de cualquier z-index.
  // La zona de avisos es un popover manual que se vuelve a mostrar con cada aviso para quedar encima de ellos.
  useLayoutEffect(() => {
    const el = region.current;
    // El diálogo que la contenía puede haberse cerrado ya: mostrarla suelta tumbaba la app entera.
    if (!el?.showPopover || !el.isConnected) return;
    // En un formulario no flota: tiene su hueco, con el último a la vista.
    if (el.closest('.dialog:not(.dialog--preview)')) return void (el.scrollTop = el.scrollHeight);
    // Con una confirmación abierta se queda debajo: encima le taparía los botones.
    if (held || document.querySelector('.dialog--confirm[open]')) return;
    if (el.matches(':popover-open')) el.hidePopover();
    if (list.length) el.showPopover();
  }, [list, req, host, held]);
  return (
    <>
      {createPortal(
        <div ref={region} className="toasts" popover="manual" aria-live="polite">
          {list.map((t) => (
            <ToastView key={t.id} t={t} held={held} />
          ))}
        </div>,
        host?.isConnected ? host : document.body,
      )}
      {req && (
        <Dialog
          title={req.title}
          onClose={() => finishConfirm(false)}
          className="dialog--confirm"
          footer={
            <>
              <span className="spacer" />
              {/* Si se pierde algo, el foco va a la opción segura: Escape e Intro seguidos borraban lo escrito. */}
              <button type="button" className="btn" data-autofocus={req.danger || undefined} onClick={() => finishConfirm(false)}>
                {req.cancelLabel ?? 'Cancelar'}
              </button>
              <button
                type="button"
                data-autofocus={!req.danger || undefined}
                className={`btn ${req.danger ? 'btn--danger' : 'btn--primary'}`}
                onClick={() => finishConfirm(true)}
              >
                {req.confirmLabel ?? 'Aceptar'}
              </button>
            </>
          }
        >
          {req.message && <p className="confirm__msg">{req.message}</p>}
        </Dialog>
      )}
    </>
  );
}

function ToastView({ t, held }: { t: Toast; held: boolean }) {
  const [paused, setPaused] = useState(false);
  /** Bajo una confirmación no se puede pulsar: su tiempo se para y sigue al cerrarla. */
  const left = useRef(t.duration);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (paused) left.current = t.duration;
    if (paused || held) return;
    const from = performance.now();
    const timer = setTimeout(() => dismissToast(t.id), left.current);
    return () => { clearTimeout(timer); left.current -= performance.now() - from; };
  }, [paused, held, t.id, t.duration]);

  const run = async () => {
    if (!t.action || busy) return;
    setBusy(true);
    t.running = true;
    const next = t.action.group?.forward ? 0 : -1;
    const all = async () => { while (t.steps.length) { await t.steps.at(next)!.run(); t.steps.splice(next, 1); } };
    try {
      await all();
      dismissToast(t.id);
    } catch (e) {
      dismissToast(t.id);
      // Sin el botón, lo borrado ya no se podía recuperar.
      toast((e as { status?: number } | null)?.status ? errorText(e, 'No se pudo deshacer.') : 'No se pudo deshacer.', { kind: 'error', action: { label: 'Reintentar', onClick: all } });
    }
  };

  return (
    <div
      className={`toast toast--${t.kind}`}
      role={t.kind === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className="toast__icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2"
          strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          {t.kind === 'error' ? <path d="M12 8v4M12 16h.01" /> : <path d="m9 12 2 2 4-4" />}
        </svg>
      </span>
      <span className="toast__msg">{t.message}</span>
      {t.action && (
        <button type="button" className="toast__action" onClick={run} disabled={busy}>
          {t.action.label}
        </button>
      )}
      <button type="button" className="toast__close" onClick={() => dismissToast(t.id)} aria-label="Cerrar aviso">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2"
          strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
      </button>
    </div>
  );
}

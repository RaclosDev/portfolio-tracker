import { useEffect, useRef } from 'react';
import { EMBED } from '../demo/embed.ts';

/**
 * «Atrás» cierra el diálogo de arriba (el gesto de volver del móvil, el botón del navegador, Alt+←).
 *
 * Cada diálogo abierto tiene una entrada en el historial con la misma URL y `dlg` = su profundidad. Al pulsar
 * Atrás el navegador sale de esa entrada y se cierran los diálogos que quedan por encima de la profundidad nueva.
 * Al cerrar un diálogo con su botón, se quita su entrada (history.go hacia atrás) para que Atrás no se gaste en
 * una entrada vacía. El estado del router (idx, key…) se copia tal cual: para react-router es la misma pantalla.
 *
 * El ajuste se hace en una microtarea: si en el mismo render se cierra un diálogo y se abre otro (de la ficha
 * al formulario), el nuevo hereda la entrada sin ir atrás y adelante.
 */
interface Entry { id: number; onBack: () => void }

const stack: Entry[] = [];
let nextId = 1;
/** Pasos atrás que ha pedido la propia app: sus popstate no son el usuario pulsando Atrás. */
let ownPops = 0;
let lostPop: number | undefined;
let scheduled = false;
let listening = false;

const depth = (): number => {
  const d = (window.history.state as { dlg?: unknown } | null)?.dlg;
  return typeof d === 'number' ? d : 0;
};

/** Cambia la entrada actual del historial (`navigate(…, { replace: true })`) con ventanas abiertas: conserva su profundidad. */
export function keepingDepth(replace: () => void): void {
  const dlg = depth();
  replace();
  if (dlg && !depth()) window.history.replaceState({ ...(window.history.state as object | null), dlg }, '');
}

function sync() {
  scheduled = false;
  // Con una vuelta atrás propia en marcha, el historial aún no dice dónde se está: pedir otra se sumaba y sacaba de la
  // app (aceptar «Descartar» cierra la pregunta y, enseguida, lo que preguntaba). Se rehace la cuenta al llegar.
  if (ownPops > 0) return;
  const want = stack.length;
  const have = depth();
  if (want > have) {
    for (let d = have + 1; d <= want; d++) window.history.pushState({ ...(window.history.state as object | null), dlg: d }, '');
  } else if (want < have) {
    ownPops++;
    window.history.go(want - have);
    // Si el navegador la anula (otra navegación a la vez), no se espera para siempre.
    lostPop = window.setTimeout(() => { ownPops = 0; schedule(); }, 2000);
  }
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(sync);
}

function onPopState() {
  if (ownPops > 0) {
    window.clearTimeout(lostPop);
    ownPops--;
    schedule(); // lo que se haya abierto o cerrado mientras tanto
    return;
  }
  const d = depth();
  // De arriba abajo: cada diálogo por encima de la entrada a la que se ha vuelto se cierra.
  for (const e of stack.slice(d).reverse()) e.onBack();
  // Si alguno no se ha cerrado (p. ej. pide confirmar antes de descartar cambios), se repone su entrada.
  schedule();
}

/** Espera a que acabe la vuelta atrás que lanza un diálogo al cerrarse: navegar antes (Safari) la dejaba sin efecto. */
export async function backSettled(): Promise<void> {
  do await new Promise((r) => window.setTimeout(r, 30)); while (ownPops > 0);
}

/**
 * Cierra todo lo que haya abierto, como si se pulsara Atrás hasta el final (al tocar una notificación). Falso si algo
 * se queda abierto porque se ha preferido seguir editando.
 */
export async function closeAll(): Promise<boolean> {
  const wait = () => new Promise((r) => window.setTimeout(r, 50));
  // Con la app bloqueada nada se cierra ni se pregunta: se espera a que se desbloquee.
  while (document.documentElement.hasAttribute('data-locked')) await wait();
  const until = Date.now() + 15_000;
  while (stack.length) {
    const before = new Set(stack);
    const top = stack.at(-1)!;
    // Algo nuevo encima es la pregunta de descartar: se espera a que se conteste.
    const asking = () => stack.some((e) => !before.has(e));
    top.onBack();
    for (let i = 0; i < 6 && stack.includes(top) && !asking(); i++) await wait();
    const asked = asking();
    while (asking()) await wait();
    await backSettled();
    // Sin pregunta y sin cerrarse, está guardando: se vuelve a probar cuando acabe.
    if (stack.includes(top) && (asked || Date.now() > until)) return false;
  }
  return true;
}

/** Lo mismo como componente, para montarlo solo cuando hace falta (la ficha en el móvil, la pantalla completa). */
export function BackClose({ onBack }: { onBack: () => void }): null {
  useBackClose(onBack);
  return null;
}

/** Registra un diálogo abierto mientras el componente está montado; `onBack` se llama al pulsar Atrás. */
export function useBackClose(onBack: () => void): void {
  const ref = useRef(onBack);
  useEffect(() => {
    ref.current = onBack;
  });
  useEffect(() => {
    if (EMBED) return; // dentro del marco de la portada, el historial es el de la página que lo contiene
    if (!listening) {
      window.addEventListener('popstate', onPopState);
      listening = true;
    }
    const entry: Entry = { id: nextId++, onBack: () => ref.current() };
    stack.push(entry);
    schedule();
    return () => {
      const i = stack.findIndex((e) => e.id === entry.id);
      if (i >= 0) stack.splice(i, 1);
      schedule();
    };
  }, []);
}

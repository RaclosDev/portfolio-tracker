import type { Go } from './useGo.ts';

/**
 * Lista y Cartera comparten la posición de la página: al pasar de una a otra con los botones de navegación, cada una
 * se abre por donde se dejó (la primera vez, arriba). Solo con esos botones y solo mientras la app está abierta: en
 * «Atrás» lo hace el navegador, y los avisos y «Ver en Vigilar» van a su fila.
 */
const left = new Map<string, number>();
/** Lo que se espera a que la pantalla tenga altura si sus datos aún están llegando. */
const WAIT_MS = 1000;
/** Dónde se ha dejado la página: ese desplazamiento no es de la persona y no esconde la cabecera. */
let placed: number | null = null;
let stop = () => {};

/** El desplazamiento de ahora es el de colocar la página, no de la persona. */
export function justPlaced(y: number): boolean {
  if (placed != null && Math.abs(placed - y) < 2) return true;
  placed = null;
  return false;
}

function scrollTo(top: number) {
  window.scrollTo({ top, behavior: 'instant' });
  placed = window.scrollY;
  // Si ya estaba justo ahí, el navegador no avisa y la cabecera seguiría escondida.
  window.dispatchEvent(new Event('scroll'));
}

/** Va de la pantalla `from` a la `to` y la deja por donde iba. `to` es la ruta que lleva `<main data-path>` al pintarse. */
export function switchSection(from: string, to: string, go: Go) {
  go(to, { first: () => follow(from, to) });
}

function follow(from: string, to: string) {
  stop();
  left.set(from, window.scrollY);
  const y = left.get(to) ?? 0;

  const until = performance.now() + WAIT_MS;
  const touched = ['pointerdown', 'touchstart', 'wheel', 'keydown', 'popstate'];
  let on = true;
  let arrived = false;
  const done = () => {
    on = false;
    touched.forEach((type) => window.removeEventListener(type, done, true));
  };
  stop = done;
  touched.forEach((type) => window.addEventListener(type, done, { capture: true, passive: true }));

  const step = () => {
    if (!on) return;
    const late = performance.now() > until;
    const main = document.getElementById('contenido');
    if (main?.dataset.path !== to) {
      // Aún no se ha pintado, o ya se ha ido a otra pantalla.
      if (arrived || late) done();
      else requestAnimationFrame(step);
      return;
    }
    // Algo la ha movido mientras se esperaba (un aviso que lleva a su fila): manda eso.
    if (arrived && window.scrollY > 2) return done();
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const loading = !!main.querySelector('.skel');
    // Sin nada por llegar, si la página es ahora más corta se queda al final.
    if (max >= y || (arrived && !loading) || (late && max + window.innerHeight / 2 >= y)) {
      done();
      return scrollTo(y);
    }
    if (late) return done();
    if (!arrived) scrollTo(0);
    arrived = true;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

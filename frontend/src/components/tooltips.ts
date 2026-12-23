/*
 * Tooltips de toda la app con el mismo aspecto que el popover de las notas. Se engancha una vez al
 * documento: al pasar el ratón por algo con `title`, lo pasa a `data-tip` (para que no salga el del
 * navegador, sin formato) y enseña el texto en una caja propia. `data-tip` también se puede poner a
 * mano, p. ej. en SVG, donde `<title>` saca el tooltip nativo.
 * Con el teclado (foco visible) sale igual que con el ratón, y mientras tanto el control lo lleva como descripción
 * (`aria-describedby`): al quitar el `title` el lector de pantalla dejaba de leerlo. Lo que no se puede perder va
 * además en un `InfoTip` o en el propio texto, porque en el móvil no hay ratón ni foco de teclado.
 */

const DELAY = 350;

/** Popover nativo (Chrome 114+, Safari 17+): sin él, `:popover-open` no es un selector válido y `matches` lanza. */
export const HAS_POPOVER = typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype;

/** Con su menú abierto, el globo taparía la primera opción. */
function menuOpen(el: Element): boolean {
  const id = el.getAttribute('popovertarget');
  if (id && document.getElementById(id)?.matches(':popover-open')) return true;
  return el.hasAttribute('aria-haspopup') && el.getAttribute('aria-expanded') === 'true';
}

export function installTooltips(): void {
  // Sin popover se queda el `title` nativo del navegador.
  if (!HAS_POPOVER) return;
  const tip = document.createElement('div');
  tip.className = 'app-tip';
  tip.setAttribute('role', 'tooltip');
  tip.setAttribute('popover', 'manual');
  tip.id = 'app-tip';
  document.body.append(tip);

  let target: Element | null = null;
  /** Dónde se pulsó: lo que aparece justo ahí con el ratón quieto (el ✓ al pulsar el lápiz) no lo ha buscado nadie. */
  let pressed: { x: number; y: number } | null = null;
  let timer: number | undefined;
  /** Control al que se le ha puesto la caja como descripción al enfocarlo; se le quita al cerrarla. */
  let described: Element | null = null;

  const hide = () => {
    window.clearTimeout(timer);
    target = null;
    described?.removeAttribute('aria-describedby');
    described = null;
    if (tip.matches(':popover-open')) tip.hidePopover();
  };

  const place = (el: Element) => {
    const r = el.getBoundingClientRect();
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    const below = r.bottom + 6;
    const top = below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 6) : below;
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  };

  /** El elemento con tooltip más cercano; quita su `title` para que no salga también el nativo. */
  const owner = (from: EventTarget | null): Element | null => {
    const el = from instanceof Element ? from.closest('[title], [data-tip]') : null;
    if (!el || el === tip) return null;
    const title = el.getAttribute('title');
    if (title != null) {
      el.removeAttribute('title');
      if (title.trim()) {
        el.setAttribute('data-tip', title);
        // El title también daba nombre accesible a los botones solo de icono.
        if (!el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby') && !el.textContent?.trim()) {
          el.setAttribute('aria-label', title);
        }
      }
    }
    return el.getAttribute('data-tip')?.trim() ? el : null;
  };

  document.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse' || (pressed?.x === e.clientX && pressed.y === e.clientY)) return;
    const el = owner(e.target);
    if (el === target) return;
    hide();
    if (!el) return;
    target = el;
    timer = window.setTimeout(() => {
      if (target !== el || !el.isConnected || menuOpen(el)) return;
      tip.textContent = el.getAttribute('data-tip');
      tip.showPopover();
      place(el);
    }, DELAY);
  });
  document.addEventListener('pointermove', (e) => { if (pressed && (pressed.x !== e.clientX || pressed.y !== e.clientY)) pressed = null; }, { passive: true });
  // Foco con el teclado: la descripción se pone ya (el lector la lee al enfocar) y la caja sale con el mismo retardo.
  let touch = false;
  document.addEventListener('focusin', (e) => {
    // Con el dedo no hay ratón que la quite: al volver el foco a un botón se quedaba tapando la pantalla.
    if (touch) return;
    const focused = e.target;
    if (!(focused instanceof Element) || !focused.matches(':focus-visible')) return;
    const el = owner(focused);
    if (!el || el === target) return;
    hide();
    target = el;
    const text = el.getAttribute('data-tip')?.trim() ?? '';
    tip.textContent = text;
    // Si la ayuda repite el nombre del botón («Avisos»), no se añade: el lector lo diría dos veces.
    const name = (focused.getAttribute('aria-label') ?? focused.textContent ?? '').trim();
    if (text !== name && !focused.hasAttribute('aria-describedby')) {
      focused.setAttribute('aria-describedby', tip.id);
      described = focused;
    }
    timer = window.setTimeout(() => {
      if (target !== el || !el.isConnected || menuOpen(el)) return;
      tip.showPopover();
      place(el);
    }, DELAY);
  });
  document.addEventListener('focusout', (e) => {
    if (target && !(e.relatedTarget instanceof Node && target.contains(e.relatedTarget))) hide();
  });
  document.addEventListener('pointerout', (e) => {
    if (target && !(e.relatedTarget instanceof Node && target.contains(e.relatedTarget))) hide();
  });
  document.addEventListener('pointerdown', (e) => {
    hide();
    pressed = { x: e.clientX, y: e.clientY };
    touch = e.pointerType !== 'mouse';
    // Al tocar (no con ratón), el «title» se pasa a «data-tip» antes de que el navegador saque su ayuda nativa,
    // que en Android se quedaba pegada tras una pulsación larga sobre las etiquetas.
    if (e.pointerType !== 'mouse') owner(e.target);
  }, true);
  document.addEventListener('keydown', hide, true);
  window.addEventListener('scroll', hide, true);
  window.addEventListener('blur', hide);
}

import { useAccountPref } from '../lib/accountPrefs.ts';
import { LANDSCAPE_PHONE } from '../lib/useMedia.ts';

/** Qué enseña la ficha en el móvil: los datos o el gráfico (se recuerda entre fichas y visitas). */
export type FichaView = 'datos' | 'grafico';
const KEY = 'watchlist.ficha.movil';

const isView = (v: unknown) => v === 'datos' || v === 'grafico';

/** Se guarda en la cuenta: igual en todos los dispositivos. */
export function useFichaView() {
  return useAccountPref<FichaView>(KEY, 'datos', isView);
}

/**
 * Lo elegido empieza justo debajo del selector, sin tener que subir o bajar. La ficha del móvil es una pantalla propia
 * que se desliza por dentro.
 */
export function startUnder(bar: HTMLElement | null) {
  // Dos cuadros: la vista nueva tiene que estar pintada para medirla.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const body = bar?.nextElementSibling;
    const screen = bar?.closest('.xp');
    if (!bar || !body || !screen) return;
    const head = screen.querySelector<HTMLElement>('.xp__head')?.offsetHeight ?? 0;
    const top = body.getBoundingClientRect().top - screen.getBoundingClientRect().top - head - bar.offsetHeight - 4;
    // Solo sube: con el principio ya a la vista, bajar escondía los botones de encima.
    if (top < 0) screen.scrollBy({ top, behavior: 'instant' });
  }));
}

/**
 * Selector grande «Datos · Gráfico» de la ficha en el móvil, a la altura del precio y fijo al bajar: el gráfico
 * queda a un toque en vez de al final de la ficha.
 */
export function FichaSwitch({ view, onChange }: { view: FichaView; onChange: (v: FichaView) => void }) {
  return (
    <div className="segmented xp__switch" role="group" aria-label="Qué ver">
      {(['datos', 'grafico'] as const).map((v) => (
        <button
          key={v}
          type="button"
          className={view === v ? 'on' : undefined}
          aria-pressed={view === v}
          onClick={(e) => {
            onChange(v);
            // Con el móvil ya en horizontal, «Gráfico» lo abre a pantalla completa (girarlo después ya lo hacía).
            if (v === 'grafico' && matchMedia(LANDSCAPE_PHONE).matches) {
              requestAnimationFrame(() => window.dispatchEvent(new CustomEvent('ficha:chart-full')));
              return;
            }
            startUnder(e.currentTarget.parentElement);
          }}
        >
          {v === 'datos' ? 'Datos' : 'Gráfico'}
        </button>
      ))}
    </div>
  );
}

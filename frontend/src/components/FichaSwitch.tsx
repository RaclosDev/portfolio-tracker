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
            // Lo elegido empieza justo debajo del selector, sin tener que subir o bajar.
            const bar = e.currentTarget.parentElement;
            // Sin animación: al cambiar de vista cambia el alto de la página y Safari dejaba el recorrido a medias.
            requestAnimationFrame(() => requestAnimationFrame(() => {
              if (!bar) return;
              // Se mide lo elegido, no el selector: ya pegado arriba, decía que no había que moverse y el gráfico
              // quedaba fuera de la pantalla. Al bajar la cabecera se esconde; al subir vuelve y ocupa su sitio.
              const body = bar.nextElementSibling;
              if (!body) return;
              const by = body.getBoundingClientRect().top - bar.offsetHeight - 4;
              const header = by < 0 ? document.querySelector<HTMLElement>('.topbar')?.offsetHeight ?? 0 : 0;
              window.scrollBy({ top: by - header, behavior: 'instant' });
            }));
          }}
        >
          {v === 'datos' ? 'Datos' : 'Gráfico'}
        </button>
      ))}
    </div>
  );
}

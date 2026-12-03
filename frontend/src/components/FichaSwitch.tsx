import { useState } from 'react';
import { LANDSCAPE_PHONE } from '../lib/useMedia.ts';

/** Qué enseña la ficha en el móvil: los datos o el gráfico (se recuerda entre fichas y visitas). */
export type FichaView = 'datos' | 'grafico';
const KEY = 'watchlist.ficha.movil';

function stored(): FichaView {
  try {
    return localStorage.getItem(KEY) === 'grafico' ? 'grafico' : 'datos';
  } catch {
    return 'datos';
  }
}

export function useFichaView(): [FichaView, (v: FichaView) => void] {
  const [view, setView] = useState<FichaView>(stored);
  return [view, (v) => {
    setView(v);
    try { localStorage.setItem(KEY, v); } catch { /* sin almacenamiento: solo esta vez */ }
  }];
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
            requestAnimationFrame(() => bar?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
          }}
        >
          {v === 'datos' ? 'Datos' : 'Gráfico'}
        </button>
      ))}
    </div>
  );
}

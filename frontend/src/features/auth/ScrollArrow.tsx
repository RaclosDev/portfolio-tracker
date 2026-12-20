import { useCallback, useEffect, useState } from 'react';

/**
 * Flecha de la portada, la misma que en Ascension y PorrApp: siempre en la esquina de abajo a la
 * derecha. Baja una sección por toque; al final, o si se baja a mano, se da la vuelta y sube arriba.
 */
export function ScrollArrow({ sections }: { sections: string }) {
  const [stepping, setStepping] = useState(false);
  const [atEnd, setAtEnd] = useState(false);
  const [pastHero, setPastHero] = useState(false);
  const goesDown = !pastHero || (stepping && !atEnd);

  const onClick = useCallback(() => {
    const behavior = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      ? 'auto'
      : 'smooth';
    if (!goesDown) {
      setStepping(false);
      window.scrollTo({ top: 0, behavior });
      return;
    }
    const by = nextStop(sections);
    if (by === null) return;
    setAtEnd(false);
    setStepping(true);
    window.scrollBy({ top: by, behavior });
  }, [goesDown, sections]);

  useEffect(() => {
    const byHand = () => setStepping(false);
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as Element | null)?.classList?.contains('fam-down')) return;
      if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(e.key))
        byHand();
    };
    // Solo al volver arriba desde abajo se deja de ir sección a sección. Al tocar la flecha en el héroe, los primeros
    // pasos del desplazamiento suave aún quedan arriba y no deben cortarlo (si no, la flecha se daba la vuelta).
    let wasPast = window.scrollY > window.innerHeight * 0.6;
    const onScroll = () => {
      const past = window.scrollY > window.innerHeight * 0.6;
      setPastHero(past);
      if (wasPast && !past) setStepping(false);
      wasPast = past;
      setAtEnd(nextStop(sections) === null);
    };
    onScroll();
    window.addEventListener('wheel', byHand, { passive: true });
    window.addEventListener('touchmove', byHand, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('wheel', byHand);
      window.removeEventListener('touchmove', byHand);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('keydown', onKey);
    };
  }, [sections]);

  return (
    <button
      type="button"
      className={`fam-down${goesDown ? '' : ' is-up'}`}
      aria-label={goesDown ? (pastHero ? 'Siguiente sección' : 'Ver más') : 'Volver arriba'}
      onClick={onClick}
    >
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <path d="M3 6l5 5 5-5" />
      </svg>
    </button>
  );
}

/** Cuánto falta hasta la siguiente sección (justo bajo la cabecera), o null al final. */
function nextStop(sections: string): number | null {
  const head = document.querySelector('.fam-header')?.getBoundingClientRect().bottom ?? 0;
  const gap = 40;
  const next = [...document.querySelectorAll<HTMLElement>(sections)]
    .map((sec) => sec.getBoundingClientRect().top + parseFloat(getComputedStyle(sec).paddingTop))
    .find((top) => top > head + gap + 8);
  const room = document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
  if (next === undefined || room <= 2) return null;
  return Math.min(next - head - gap, room);
}

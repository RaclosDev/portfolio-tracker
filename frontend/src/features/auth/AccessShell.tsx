import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Brand } from './brand.tsx';
import { TickerWall } from './TickerWall.tsx';
import './family.css';
import './landing.css';
import './landing-fam.css';

/** Pone el título de la pestaña mientras la página está abierta y la abre desde arriba. */
export function usePageTitle(title: string) {
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    window.scrollTo(0, 0);
    return () => { document.title = previous; };
  }, [title]);
}

/**
 * Fondo de las páginas de acceso sueltas (/login, /registro, /recuperar y /reset-password): la cabecera de la
 * portada con solo «← Volver» y, detrás de la tarjeta, el mismo muro de valores.
 */
export function AccessShell({ leaving = false, overlay, children }: {
  leaving?: boolean; overlay?: ReactNode; children: ReactNode;
}) {
  return (
    <div className={`lp pt-page pt-acceso-page fam${leaving ? ' lp--leaving' : ''}`}>
      <header className="fam-container fam-header">
        <Brand />
        <div className="fam-header__end">
          <Link className="fam-navlink" to="/">← Volver</Link>
        </div>
      </header>
      <main className="pt-acceso" inert={leaving}>
        <TickerWall />
        <div className="pt-acceso__card">{children}</div>
      </main>
      {overlay}
    </div>
  );
}

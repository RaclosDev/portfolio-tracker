import type { MouseEvent } from 'react';
import { Link } from 'react-router';
import { APP_ICON } from '../../components/appIcon.ts';

/** Nombre de la cabecera pública, como en las otras apps de la familia (sin icono, con el punto en el acento). Lleva
 *  siempre a la portada (en la portada, arriba del todo). */
export const Brand = ({ onClick }: { onClick?: (event: MouseEvent) => void }) => (
  <Link className="fam-brand" to="/" onClick={onClick} aria-label="Portfolio Tracker, inicio">
    <span>Portfolio Tracker</span>
  </Link>
);

/** Pantalla de paso al entrar: el logo se queda solo y la app aparece detrás tras recargar (ver Gate). */
export const EnterSplash = ({ label = 'Abriendo tu cartera…', instant = false }: { label?: string; instant?: boolean }) => (
  <div className={`enter-splash${instant ? ' enter-splash--instant' : ''}`} role="status">
    <img src={APP_ICON} alt="" width={44} height={44} />
    <span className="enter-splash__bar" aria-hidden="true" />
    <span className="sr-only">{label}</span>
  </div>
);

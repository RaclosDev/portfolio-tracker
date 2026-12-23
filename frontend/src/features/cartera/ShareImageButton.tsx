import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../components/Icon.tsx';
import { canShareFiles } from '../../lib/shareImage.ts';

/** Imagen de la gráfica: un icono en la cabecera de la tarjeta, que lo pinta la gráfica abierta. */
export function ShareImageButton({ slot, onClick }: { slot: HTMLElement | null; onClick: () => void }) {
  const [shareable] = useState(canShareFiles);
  const label = shareable ? 'Compartir imagen' : 'Descargar imagen';
  return slot && createPortal(
    <button type="button" className="icon-btn portfolio-history__share" aria-label={label} title={label} onClick={onClick}>
      <Icon name={shareable ? 'sell' : 'buy'} size={18} />
    </button>, slot);
}

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Un bloque que cambia de contenedor sin volver a montarse (al girar la tableta, la gráfica conserva lo elegido).
 * `slot` marca dónde va; `content` se pinta una sola vez, después de todos los huecos.
 */
export function useMovable(node: ReactNode): { slot: ReactNode; content: ReactNode } {
  const [host] = useState(() => {
    const el = document.createElement('div');
    el.style.display = 'contents';
    return el;
  });
  return { slot: <Slot host={host} />, content: createPortal(node, host) };
}

function Slot({ host }: { host: HTMLElement }) {
  const at = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { at.current?.append(host); }, [host]);
  return <div ref={at} style={{ display: 'contents' }} />;
}

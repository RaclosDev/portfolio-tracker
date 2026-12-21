import { useSize } from './useSize.ts';

/** Ancho real (px) de un elemento, actualizado al cambiar de tamaño. Es `useSize` sin el alto (antes, otra copia). */
export function useWidth<T extends HTMLElement>() {
  const [ref, size] = useSize<T>();
  return [ref, size.w] as const;
}

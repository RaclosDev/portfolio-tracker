import { useEffect, useRef } from 'react';

/**
 * Mientras se envía, los campos se desactivan y el que tenía el foco lo pierde. Con un fallo se le devuelve en cuanto
 * vuelve a estar activo: se guarda su `id` en lo que da y, al acabar `busy`, el foco va a él.
 */
export function useRefocus(busy: boolean) {
  const field = useRef<string | null>(null);
  useEffect(() => {
    if (busy || !field.current) return;
    document.getElementById(field.current)?.focus();
    field.current = null;
  }, [busy]);
  return field;
}

import { useEffect, useState } from 'react';

/** El valor, pero solo cuando lleva `ms` sin cambiar: para no pedir al servidor en cada tecla. */
export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

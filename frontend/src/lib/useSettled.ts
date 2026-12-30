import { useEffect, useState } from 'react';

/** Verdadero cuando `on` lleva `ms` siéndolo con la app a la vista: al volver a ella se empieza a contar otra vez. */
export function useSettled(on: boolean, ms: number): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    let timer: number | undefined;
    const start = () => {
      window.clearTimeout(timer);
      setSettled(false);
      if (on && document.visibilityState === 'visible') timer = window.setTimeout(() => setSettled(true), ms);
    };
    start();
    document.addEventListener('visibilitychange', start);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', start);
    };
  }, [on, ms]);
  return on && settled;
}

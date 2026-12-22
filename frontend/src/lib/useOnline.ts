import { useSyncExternalStore } from 'react';

const subscribe = (cb: () => void) => {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
};

/** Si el dispositivo tiene red, según el navegador. */
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine !== false, () => true);

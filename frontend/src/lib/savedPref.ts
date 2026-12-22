import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type Prefs } from '../api/client.ts';
import { keys } from '../api/hooks.ts';
import { usePrefs } from './accountPrefs.ts';

/**
 * Datos que escribe el usuario (efectivo, pesos objetivo) guardados con las preferencias de la cuenta. A diferencia de
 * `useAccountPref`, no se dan por guardados hasta que responde el servidor: si falla, el formulario lo dice y sigue
 * abierto. Tampoco dejan copia en el navegador, así que lo de la demo no llega nunca a una cuenta.
 */
export function useSavedPref(key: string) {
  const qc = useQueryClient();
  const prefs = usePrefs();
  const save = useMutation({
    mutationFn: (value: unknown) => api.updatePrefs({ [key]: value }),
    onSuccess: async (_saved, value) => {
      await qc.cancelQueries({ queryKey: keys.prefs });
      qc.setQueryData<Prefs>(keys.prefs, (prev) => ({ ...(prev ?? {}), [key]: value }));
    },
  });
  return { value: prefs.data?.[key], ready: prefs.data !== undefined, save };
}

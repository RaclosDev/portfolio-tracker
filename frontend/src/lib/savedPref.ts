import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, type Prefs } from '../api/client.ts';
import { keys } from '../api/hooks.ts';
import { beforeAsking } from '../api/userData.ts';
import { unsentAll, usePrefs } from './accountPrefs.ts';

/** Guarda una preferencia y deja en la caché la respuesta entera: el arranque que llegue después ya no la pisa, y lo cambiado en otro dispositivo se quedaba sin ver. */
export async function savePref(qc: QueryClient, key: string, value: unknown) {
  const put = beforeAsking(qc, { own: 1 });
  const saved = await api.updatePrefs({ [key]: value }).catch((error: unknown) => {
    // Puede haberse guardado y perderse la respuesta: si se cancela, no se sigue viendo lo de antes.
    void qc.invalidateQueries({ queryKey: keys.prefs });
    throw error;
  });
  await qc.cancelQueries({ queryKey: keys.prefs });
  // Con otro guardado cruzado, lo demás de la respuesta puede ser de antes: solo lo de aquí.
  if (!put(keys.prefs, { ...saved, ...unsentAll() }).put) qc.setQueryData<Prefs>(keys.prefs, (prev) => ({ ...prev, [key]: value }));
}

/**
 * Datos que escribe el usuario (efectivo, pesos objetivo) guardados con las preferencias de la cuenta. A diferencia de
 * `useAccountPref`, no se dan por guardados hasta que responde el servidor: si falla, el formulario lo dice y sigue
 * abierto. Tampoco dejan copia en el navegador, así que lo de la demo no llega nunca a una cuenta.
 */
export function useSavedPref(key: string) {
  const qc = useQueryClient();
  const prefs = usePrefs();
  /** `change`: lo que se guarda sobre lo que tenga ahora la cuenta, que otro dispositivo puede haber cambiado o restaurado. Sin resultado, no se guarda nada. */
  const save = useMutation({
    mutationFn: async (change: (now: unknown) => unknown) => {
      const value = change((await api.prefs())[key]);
      if (value === undefined) return false;
      await savePref(qc, key, value);
      return true;
    },
  });
  return { value: prefs.data?.[key], ready: prefs.data !== undefined, save };
}

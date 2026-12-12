/**
 * «Iniciar sesión» en un dispositivo que ya entró con llave: pide la llave en ese mismo toque. Se carga aparte
 * (import dinámico) solo en esos dispositivos, para no pesar en la portada.
 */
import { api, type PasskeyCeremony } from '../../api/client.ts';

export { signInWithPasskey } from './passkeys.ts';

/** Un reto vale 5 minutos en el servidor: se renueva antes. */
export const FRESH_MS = 4 * 60_000;
let ready: { ceremony: PasskeyCeremony; at: number } | null = null;

function prefetch(): void {
  api.passkeyLoginOptions()
    .then((ceremony) => { ready = ceremony?.requestId ? { ceremony, at: Date.now() } : null; })
    .catch(() => { ready = null; });
}

/** Tiene un reto listo mientras se ve el botón. Devuelve cómo dejar de renovarlo. */
export function preparePasskeyTap(): () => void {
  prefetch();
  const timer = setInterval(prefetch, FRESH_MS);
  return () => {
    clearInterval(timer);
    ready = null;
  };
}

/** Gasta el reto listo (si sigue vigente) y pide otro para el siguiente intento. */
export function takePasskeyTap(): PasskeyCeremony | undefined {
  const fresh = ready && Date.now() - ready.at < FRESH_MS ? ready.ceremony : undefined;
  ready = null;
  if (fresh) prefetch();
  return fresh;
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type PasskeyCeremony } from '../../api/client.ts';
import { shouldOpenPasskeyAutomatically } from './passkeyDevice.ts';
import { signInWithPasskey, type PasskeySignInResult } from './passkeys.ts';
import { conditionalPasskeysAvailable, passkeysNeedTap, passkeysSupported } from './webauthn.ts';

/**
 * La llave se abre sola al mostrar el acceso: el dispositivo ya entró con una y el navegador lo permite sin un toque
 * (Safari no: allí se ofrece en el teclado y con el botón, que la abre en el mismo toque).
 */
export function opensAutomatically(userAgent?: string): boolean {
  return shouldOpenPasskeyAutomatically() && !passkeysNeedTap(userAgent);
}

/**
 * Si este dispositivo ya entró con una llave, la pide en cuanto aparece el acceso, sin pulsar nada. Una vez cada vez
 * que se muestra: si la cierran, quedan los botones de siempre.
 */
export function usePasskeyAutoSignIn(active: boolean, onSignedIn: () => void) {
  const tried = useRef(false);
  const latest = useRef(onSignedIn);
  useEffect(() => { latest.current = onSignedIn; });

  useEffect(() => {
    if (!active) {
      // Al volver a abrirse el acceso se puede ofrecer otra vez.
      tried.current = false;
      return;
    }
    if (tried.current || !passkeysSupported() || !opensAutomatically()) return;
    tried.current = true;
    const controller = new AbortController();
    void signInWithPasskey({ automatic: true, signal: controller.signal }).then((result) => {
      if (result.ok) latest.current();
    });
    return () => controller.abort();
  }, [active]);
}

/**
 * Ofrece las llaves en el autocompletado del campo de correo (mediación condicional) donde no se abren solas: por
 * ejemplo, una llave sincronizada desde otro dispositivo. Devuelve cómo cancelarla antes de enviar el formulario o de
 * pedir la llave con el botón (el navegador solo admite una petición a la vez).
 */
export function useConditionalPasskey(active: boolean, onSignedIn: () => void): () => void {
  const controller = useRef<AbortController | null>(null);
  const latest = useRef(onSignedIn);
  useEffect(() => { latest.current = onSignedIn; });

  useEffect(() => {
    if (!active || opensAutomatically()) return;
    const current = new AbortController();
    controller.current = current;
    void conditionalPasskeysAvailable().then(async (available) => {
      if (!available || current.signal.aborted) return;
      const result = await signInWithPasskey({ conditional: true, automatic: true, signal: current.signal });
      if (result.ok) latest.current();
    });
    return () => current.abort();
  }, [active]);

  return useCallback(() => controller.current?.abort(), []);
}

/** Un reto vale 5 minutos en el servidor: se renueva antes. */
const CEREMONY_FRESH_MS = 4 * 60_000;

/**
 * Tiene un reto del servidor listo mientras `active`, para pedir la llave sin esperar a la red: Safari solo abre
 * Face ID si se pide en el mismo toque. `take` lo gasta (uno por intento) y pide otro.
 */
function usePrefetchedCeremony(active: boolean) {
  const ready = useRef<{ ceremony: PasskeyCeremony; at: number } | null>(null);
  const activeRef = useRef(active);
  useEffect(() => { activeRef.current = active; });

  const prefetch = useCallback(() => {
    api.passkeyLoginOptions()
      .then((ceremony) => { ready.current = ceremony?.requestId ? { ceremony, at: Date.now() } : null; })
      .catch(() => { ready.current = null; });
  }, []);

  useEffect(() => {
    if (!active) return;
    prefetch();
    const timer = setInterval(prefetch, CEREMONY_FRESH_MS);
    return () => clearInterval(timer);
  }, [active, prefetch]);

  return useCallback((): PasskeyCeremony | undefined => {
    const fresh = ready.current && Date.now() - ready.current.at < CEREMONY_FRESH_MS ? ready.current.ceremony : undefined;
    ready.current = null;
    if (activeRef.current) prefetch();
    return fresh;
  }, [prefetch]);
}

/**
 * El botón de la llave: pide el reto en cuanto se ve, para que al tocarlo Face ID o la huella se abran en ese mismo
 * toque. Mientras espera, tocarlo otra vez la cancela.
 */
export function usePasskeyButton(active: boolean) {
  const takeCeremony = usePrefetchedCeremony(active);
  const running = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);

  const signIn = async (): Promise<PasskeySignInResult> => {
    if (running.current) {
      running.current.abort(new DOMException('Cancelada', 'AbortError'));
      return { ok: false };
    }
    const ceremony = takeCeremony();
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    try {
      return await signInWithPasskey({ ceremony, signal: controller.signal });
    } finally {
      running.current = null;
      setBusy(false);
    }
  };

  return { busy, signIn };
}

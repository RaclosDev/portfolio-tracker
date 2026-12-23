import { focusManager, type QueryClient } from '@tanstack/react-query';
import { fetchFirstScreen } from './bootstrap.ts';
import { DEMO, type Session, writesSeen } from './client.ts';

/** Fuera menos de esto, se refresca como siempre: casi todo sigue valiendo. */
const AWAY_MS = 60_000;
/** Lo más que se espera a la petición conjunta antes de pedir cada cosa por su cuenta. */
const LIMIT_MS = 8_000;

/**
 * Al volver a la app después de un rato, primero llega todo lo de la pantalla en una sola petición y luego se avisa a
 * TanStack Query, que solo pide lo que siga viejo. Antes salían unas catorce a la vez y el servidor las atendía en fila:
 * la lista y la cartera llegaban a los 6,7 s. Mientras se espera, los precios de cada dos segundos también esperan.
 */
export function watchComeBack(qc: QueryClient): void {
  if (DEMO) return;
  focusManager.setEventListener((setFocused) => {
    let leftAt = 0;
    let turn = 0;
    let waiting = false;
    let held = false;
    const release = () => {
      waiting = false;
      // Sin haberse marcado fuera no hay cambio que avisar: se avisa directamente, como hace la librería.
      if (!held) return setFocused();
      held = false;
      focusManager.setFocused(undefined);
    };
    const onChange = () => {
      const mine = ++turn;
      if (document.visibilityState === 'hidden') {
        // Si se va otra vez sin que haya llegado nada, sigue contando desde la primera.
        if (!waiting) leftAt = Date.now();
        held = true;
        return setFocused(false);
      }
      const account = qc.getQueryData<Session>(['session']);
      if (!leftAt || Date.now() - leftAt < AWAY_MS || !account?.authenticated) return release();
      waiting = true;
      const limit = window.setTimeout(() => { if (mine === turn) { turn++; release(); } }, LIMIT_MS);
      void freshen(qc, account.user?.id, () => mine === turn).catch(() => undefined).finally(() => {
        window.clearTimeout(limit);
        if (mine === turn) release();
      });
    };
    window.addEventListener('visibilitychange', onChange);
    return () => window.removeEventListener('visibilitychange', onChange);
  });
}

async function freshen(qc: QueryClient, account: string | undefined, current: () => boolean): Promise<void> {
  const before = writesSeen();
  const since = Date.now();
  const [put] = await Promise.all([
    fetchFirstScreen(),
    // La sesión, a la vez: puede haber caducado, o ser ya la de otra cuenta que ha entrado en otra pestaña.
    qc.refetchQueries({ queryKey: ['session'], exact: true }),
  ]);
  const now = qc.getQueryData<Session>(['session']);
  if (!current() || !now?.authenticated || now.user?.id !== account) return;
  // Con algo guardado por el camino, esta respuesta puede ser de antes: no pisa nada y se pide como siempre.
  if (before.active > 0 || writesSeen().total !== before.total) return;
  put(qc, since);
}

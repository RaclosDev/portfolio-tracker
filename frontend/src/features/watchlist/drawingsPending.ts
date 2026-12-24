import { AUTH_CHANGED, DEMO, LS_PENDING_DRAWINGS, sessionHinted } from '../../api/client.ts';
import type { DrawingsChange } from './drawingsChange.ts';

/** Un cambio aún sin guardar. `id`: el mismo en todas las pestañas, para que solo lo envíe una. */
export interface PendingChange extends DrawingsChange { id: string }
/** `record`: si se borra (sesión caducada) y se empieza otro, que falte un cambio no quiere decir que se haya enviado. */
interface Stored { account: string; record?: string; symbols: Record<string, PendingChange[]> }

const isChange = (c: PendingChange | null) =>
  typeof c?.id === 'string' && [c.before, c.after].every((list) => Array.isArray(list) && list.every((d) => typeof d?.id === 'string'));

function read(account: string | undefined): Stored | null {
  try {
    const stored = JSON.parse(localStorage.getItem(LS_PENDING_DRAWINGS) ?? 'null') as Stored | null;
    return !DEMO && account && stored?.account === account && stored.symbols && typeof stored.symbols === 'object' ? stored : null;
  } catch {
    return null;
  }
}

const changes = (stored: Stored, symbol: string) => {
  const list = stored.symbols[symbol];
  return Array.isArray(list) ? list.filter(isChange) : [];
};

/** Lo pendiente de un valor en este navegador, de cualquier pestaña. `null`: no hay nada apuntado de esa cuenta. */
export function storedChanges(account: string | undefined, symbol: string): PendingChange[] | null {
  const stored = read(account);
  return stored && changes(stored, symbol);
}

/** De qué apunte es lo que hay ahora en el navegador. */
export const storedRecord = (account: string | undefined) => read(account)?.record;

/** Valores con algo pendiente de esta cuenta. Lo que dejó otra se borra, como sus demás copias. */
export function storedSymbols(account: string): string[] {
  if (DEMO) return [];
  const stored = read(account);
  if (!stored) localStorage.removeItem(LS_PENDING_DRAWINGS);
  return stored ? Object.keys(stored.symbols).filter((symbol) => changes(stored, symbol).length) : [];
}

/**
 * Cambia lo apuntado de un valor; devuelve si seguirá ahí al cerrar la app. En la demo, o con la sesión cerrada (que lo
 * borra), no se guarda nada. Aunque quede vacío se deja: así las demás pestañas saben que ya se ha enviado.
 */
export function editStored(account: string | undefined, symbol: string, edit: (list: PendingChange[]) => PendingChange[]): boolean {
  try {
    if (DEMO || !account || localStorage.getItem(AUTH_CHANGED) !== account || !sessionHinted()) return false;
    const stored = read(account) ?? { account, record: crypto.randomUUID(), symbols: {} };
    const list = edit(changes(stored, symbol));
    if (list.length) stored.symbols[symbol] = list;
    else delete stored.symbols[symbol];
    localStorage.setItem(LS_PENDING_DRAWINGS, JSON.stringify(stored));
    // Con el almacenamiento bloqueado solo dura lo que la página (ver `lib/browserStorage.ts`).
    return typeof Storage === 'undefined' || localStorage instanceof Storage;
  } catch {
    return false; // sin hueco: queda pendiente mientras la página siga abierta
  }
}

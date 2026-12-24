import { LS_HISTORY, LS_HISTORY_FILTERED, LS_PENDING_DRAWINGS, LS_PENDING_PREFS, LS_SEEN, LS_SNAPSHOT } from '../api/client.ts';

/**
 * El almacenamiento del navegador bloqueado (cookies prohibidas) o lleno no puede dejar la app en blanco. Va antes que nada:
 * se lee y se escribe en muchos sitios, también al cargar.
 */
export class MemoryStorage implements Storage {
  private data = new Map<string, string>();
  constructor(seed?: Storage) {
    for (let i = 0; seed && i < seed.length; i++) {
      const key = seed.key(i);
      if (key !== null) this.data.set(key, seed.getItem(key) ?? '');
    }
  }
  get length() { return this.data.size; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  getItem(key: string) { return this.data.get(key) ?? null; }
  setItem(key: string, value: string) { this.data.set(key, String(value)); }
  removeItem(key: string) { this.data.delete(key); }
  clear() { this.data.clear(); }
}

/** Lo que solo sirve para pintar antes: se vuelve a llenar solo. */
const COPIES = [LS_HISTORY_FILTERED, LS_HISTORY, LS_SEEN, LS_SNAPSHOT];

export function protectStorage(target: Window & typeof globalThis = window) {
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    try {
      target[name].getItem('x');
    } catch {
      // Bloqueado: dura lo que la página abierta.
      Object.defineProperty(target, name, { configurable: true, value: new MemoryStorage() });
    }
  }
  if (!target.Storage) return;
  const set = target.Storage.prototype.setItem;
  target.Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
    try {
      set.call(this, key, value);
    } catch (error) {
      // Quien guarda una copia ya sabe prescindir de ella.
      if (COPIES.includes(key)) throw error;
      if (this === target.localStorage) COPIES.forEach((copy) => this.removeItem(copy));
      try {
        set.call(this, key, value);
      } catch {
        // Sin sitio ni así: se sigue sin recordarlo. Lo pendiente de enviar sí tiene que saber que no se ha guardado.
        if (key === LS_PENDING_PREFS || key === LS_PENDING_DRAWINGS) throw error;
      }
    }
  };
}

if (typeof window !== 'undefined') protectStorage();

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/client.ts', () => ({
  LS_HISTORY: 'evolucion', LS_HISTORY_FILTERED: 'filtrada', LS_PENDING_DRAWINGS: 'dibujos', LS_PENDING_PREFS: 'pendientes', LS_SEEN: 'visto', LS_SNAPSHOT: 'copia',
}));
const { protectStorage } = await import('./browserStorage.ts');

/** Un navegador con sitio para `room` letras. */
function browser(room: number) {
  class Storage {
    data = new Map<string, string>();
    getItem(k: string) { return this.data.get(k) ?? null; }
    removeItem(k: string) { this.data.delete(k); }
    setItem(k: string, v: string) {
      const used = [...this.data].reduce((n, [key, value]) => n + (key === k ? 0 : value.length), 0);
      if (used + v.length > room) throw new Error('lleno');
      this.data.set(k, v);
    }
  }
  const target = { Storage, localStorage: new Storage(), sessionStorage: new Storage() };
  protectStorage(target as never);
  return target;
}
afterEach(() => vi.unstubAllGlobals());

describe('almacenamiento del navegador', () => {
  it('bloqueado: la app sigue y lo recuerda mientras está abierta', () => {
    const target = {};
    for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(target, name, { configurable: true, get: () => { throw new Error('SecurityError'); } });
    protectStorage(target as never);
    const { localStorage: local, sessionStorage: session } = target as Window;
    local.setItem('a', '1');
    expect([local.getItem('a'), session.getItem('a'), local.length, local.key(0)]).toEqual(['1', null, 1, 'a']);
  });

  it('lleno: para la sesión se hace sitio quitando las copias, que se rehacen solas', () => {
    const { localStorage: local } = browser(10);
    local.setItem('copia', '12345678');
    local.setItem('pendientes', '12');
    local.setItem('cartera.session', '1');
    expect([local.getItem('cartera.session'), local.getItem('copia'), local.getItem('pendientes')]).toEqual(['1', null, '12']);
  });

  it('lleno de otras cosas: escribir no rompe la app, y lo pendiente de enviar sabe que no se ha guardado', () => {
    const { localStorage: local, sessionStorage: session } = browser(4);
    local.setItem('otra', '1234');
    expect(() => local.setItem('watchlist.pagina', 'cartera')).not.toThrow();
    expect(() => session.setItem('x', '12345')).not.toThrow();
    expect(() => local.setItem('pendientes', '12')).toThrow();
    expect(() => local.setItem('dibujos', '12')).toThrow();
    expect(() => local.setItem('copia', '12')).toThrow();
    expect(local.getItem('otra')).toBe('1234');
  });
});

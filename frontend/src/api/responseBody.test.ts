import { describe, expect, it } from 'vitest';
import { NOT_JSON, parseBody, shapes, UNEXPECTED_SHAPE } from './responseBody.ts';

describe('cuerpo de las respuestas de la API', () => {
  it('un 200 con la página de acceso de una wifi (HTML) es un error, no `{}`', () => {
    expect(parseBody('<!doctype html><title>Wifi del hotel</title>', true)).toEqual({ ok: false, message: NOT_JSON });
  });

  it('un error con HTML (la página de un proxy) deja que el mensaje salga del código', () => {
    expect(parseBody('<html>502 Bad Gateway</html>', false)).toEqual({ ok: true, data: {} });
  });

  it('el JSON pasa tal cual y el cuerpo vacío sigue valiendo `{}`', () => {
    expect(parseBody('{"a":1}', true)).toEqual({ ok: true, data: { a: 1 } });
    expect(parseBody('', true)).toEqual({ ok: true, data: {} });
  });

  it('la lista, la cartera y los dibujos sin su forma son un error', () => {
    expect(parseBody('{}', true, shapes.watchlist)).toEqual({ ok: false, message: UNEXPECTED_SHAPE });
    expect(parseBody('', true, shapes.portfolio)).toEqual({ ok: false, message: UNEXPECTED_SHAPE });
    expect(parseBody('{"x":[]}', true, shapes.drawings)).toEqual({ ok: false, message: UNEXPECTED_SHAPE });
    expect(parseBody('[]', true, shapes.drawings)).toEqual({ ok: true, data: [] });
    const portfolio = { operations: [], instruments: [], quotes: {}, fx: {}, generatedAt: '' };
    expect(parseBody(JSON.stringify(portfolio), true, shapes.portfolio)).toEqual({ ok: true, data: portfolio });
    const bootstrap = { settings: {}, lists: [], portfolio, visited: [], touchedOrders: [], listId: null, watchlist: null };
    expect(parseBody(JSON.stringify(bootstrap), true, shapes.bootstrap).ok).toBe(true);
    expect(parseBody(JSON.stringify({ list: { id: 1 }, rows: [] }), true, shapes.watchlist).ok).toBe(true);
  });
});

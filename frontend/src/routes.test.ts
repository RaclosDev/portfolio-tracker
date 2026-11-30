import { describe, expect, it } from 'vitest';
import { VISITED_LIST_ID } from '@/shared';
import { CARTERA_TABS, carteraPath, listPath, parseRoute } from './routes.ts';

describe('parseRoute', () => {
  it('reconoce las listas, «Visitados» y /lista sin número', () => {
    expect(parseRoute('/lista/12')).toEqual({ page: 'lista', listId: 12 });
    expect(parseRoute('/lista/visitados')).toEqual({ page: 'lista', listId: VISITED_LIST_ID });
    expect(parseRoute('/lista')).toEqual({ page: 'lista', listId: null });
    expect(parseRoute('/lista/12/')).toEqual({ page: 'lista', listId: 12 });
  });

  it('reconoce la cartera y sus pestañas', () => {
    expect(parseRoute('/cartera')).toEqual({ page: 'cartera', tab: 'resumen' });
    expect(parseRoute('/cartera/registro')).toEqual({ page: 'cartera', tab: 'registro' });
  });

  it('descarta lo que no es una pantalla de la app', () => {
    for (const path of ['/', '/lista/0', '/lista/-1', '/lista/abc', '/lista/1/2', '/cartera/resumen', '/cartera/otra', '/cartera/registro/x', '/login', '/valor/SAN.MC']) {
      expect(parseRoute(path), path).toBeNull();
    }
  });

  it('las rutas que genera la app se leen igual', () => {
    for (const id of [1, 42, VISITED_LIST_ID]) expect(parseRoute(listPath(id))).toEqual({ page: 'lista', listId: id });
    for (const tab of CARTERA_TABS) expect(parseRoute(carteraPath(tab))).toEqual({ page: 'cartera', tab });
  });
});

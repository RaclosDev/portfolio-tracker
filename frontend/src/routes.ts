import { VISITED_LIST_ID } from '@/shared';

/** Lista abierta y pantalla visible que recuerda el navegador (para volver a ellas al entrar en /). */
export const LS_LIST = 'watchlist.listId';
export const LS_PAGE = 'watchlist.pagina';

/**
 * Rutas de la app con la sesión abierta. La URL manda: se puede enlazar, recargar y usar «Atrás».
 * - /lista/:id (o /lista/visitados): una lista de vigilancia; /lista, la primera (cuando aún no hay ninguna elegida).
 * - /cartera: la cartera (Resumen); /cartera/:pestana, el resto de pestañas.
 * Cualquier otra ruta (incluida /) lleva a la última pantalla que se vio en este navegador.
 */

export const CARTERA_TABS = ['resumen', 'abiertas', 'exposicion', 'dividendos', 'cerradas', 'registro', 'renta'] as const;
export type CarteraTab = (typeof CARTERA_TABS)[number];
export const LS_CARTERA_TAB = 'watchlist.cartera.pestana';
/** Nombre de cada pestaña de la cartera, tal como se ve en la pantalla (y en el título de la pestaña del navegador). */
export const CARTERA_TAB_LABELS: Record<CarteraTab, string> = {
  resumen: 'Resumen',
  abiertas: 'En cartera',
  exposicion: 'Exposición',
  dividendos: 'Dividendos',
  cerradas: 'Cerradas',
  registro: 'Registro',
  renta: 'Renta',
};

export const APP_NAME = 'Portfolio Tracker';

/** Título del documento: la pantalla primero, para que se lea en pestañas estrechas y en el historial. */
export function routeTitle(route: AppRoute, listName?: string | null): string {
  if (route.page === 'cartera') return `${CARTERA_TAB_LABELS[route.tab]} · Cartera — ${APP_NAME}`;
  return listName ? `${listName} — ${APP_NAME}` : APP_NAME;
}

const VISITED_SLUG = 'visitados';

export type AppRoute = { page: 'lista'; listId: number | null } | { page: 'cartera'; tab: CarteraTab };

export function parseRoute(pathname: string): AppRoute | null {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] === 'lista' && parts.length === 1) return { page: 'lista', listId: null };
  if (parts[0] === 'lista' && parts.length === 2) {
    if (parts[1] === VISITED_SLUG) return { page: 'lista', listId: VISITED_LIST_ID };
    const id = /^\d+$/.test(parts[1]!) ? Number(parts[1]) : NaN;
    return id > 0 ? { page: 'lista', listId: id } : null;
  }
  if (parts[0] === 'cartera') {
    if (parts.length === 1) return { page: 'cartera', tab: 'resumen' };
    const tab = CARTERA_TABS.find((t) => t === parts[1]);
    return parts.length === 2 && tab && tab !== 'resumen' ? { page: 'cartera', tab } : null;
  }
  return null;
}

export function listPath(id: number): string {
  return `/lista/${id === VISITED_LIST_ID ? VISITED_SLUG : id}`;
}

export function carteraPath(tab: CarteraTab = 'resumen'): string {
  return tab === 'resumen' ? '/cartera' : `/cartera/${tab}`;
}

function storedTab(): CarteraTab {
  return CARTERA_TABS.find((t) => t === localStorage.getItem(LS_CARTERA_TAB)) ?? 'resumen';
}

/** La cartera en la última pestaña que se abrió. */
export function lastCarteraPath(): string {
  return carteraPath(storedTab());
}

/** La última pantalla vista; sin nada guardado, la lista (la app elige la primera). */
export function lastPath(): string {
  if (localStorage.getItem(LS_PAGE) === 'cartera') return lastCarteraPath();
  const list = Number(localStorage.getItem(LS_LIST));
  return list ? listPath(list) : '/lista';
}

/**
 * Guarda la pantalla de la URL como «la última vista». Se llama antes del arranque para que la primera
 * petición y la copia guardada traigan los datos de la pantalla que se abre, no los de la anterior.
 */
export function rememberRoute(route: AppRoute | null): void {
  if (!route) return;
  localStorage.setItem(LS_PAGE, route.page);
  if (route.page === 'lista') { if (route.listId != null) localStorage.setItem(LS_LIST, String(route.listId)); }
  else localStorage.setItem(LS_CARTERA_TAB, route.tab);
}

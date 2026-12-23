import type { Page, Route } from '@playwright/test';

/** La API simulada para probar la app de verdad (no la demo), con la sesión ya abierta. */
export const USER = { id: 'u-1', email: 'ana@example.com', googleLinked: false, hasPassword: true };
export const SETTINGS = {
  baseCurrency: 'EUR', defaultInvest: 2500, bands: { veryNear: 5, near: 10, far: 20 },
  statusNames: { reached: 'En zona', veryNear: 'Muy cerca', near: 'Cerca', far: 'Lejos', veryFar: 'Muy lejos' },
  tagNames: { equity: 'ACC', etf: 'ETF', muted: 'Sin avisos' }, blinkReached: true, refreshSeconds: 60, colors: {},
  skin: 'classic', theme: 'system', appIcon: 'ink', density: 'normal', fontSize: 'normal', hiddenColumns: [], extraColumns: [], priceAlerts: [],
  notifications: {
    enabled: true, reached: true, near: true, orders: true, skipWeekends: true, quietHours: true, quietFrom: '22:00', quietTo: '08:00',
    dailySummary: true, dailySummaryAt: '09:15', sellReached: null, sellNear: null, sellOrders: null,
  },
};
export const TODAY = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });

export interface Op { id: number; version: number; ticker: string; [k: string]: unknown }
export interface Server {
  ops: Op[];
  byClient: Map<string, Op>;
  calls: { method: string; path: string; body: Record<string, unknown> | null; ifMatch?: string }[];
  /** Respuesta especial para una petición; si devuelve falso, sigue la normal. */
  intercept?: (route: Route, path: string, method: string) => Promise<boolean>;
}

export const portfolio = (s: Server) => ({
  operations: s.ops, quotes: {}, fx: { EUR: 1 }, fxStale: [], generatedAt: new Date().toISOString(),
  instruments: [...new Set(s.ops.map((o) => o.ticker))].map((ticker) => ({ ticker, symbol: null, name: ticker, sector: null, currency: 'EUR', isin: null, notes: null, kind: null })),
});

export async function mockServer(page: Page): Promise<Server> {
  const s: Server = { ops: [], byClient: new Map(), calls: [] };
  const list = { id: 1, name: 'Mi lista', itemCount: 0 };
  const watchlist = { list, rows: [], fx: {}, settings: SETTINGS, generatedAt: new Date().toISOString() };
  await page.addInitScript(() => {
    localStorage.setItem('cartera.session', '1');
    localStorage.setItem('watchlist.auth-changed', 'u-1');
    localStorage.setItem('watchlist.cartera.tourSeen', '1');
    localStorage.setItem('watchlist.tourSeen', '1');
  });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const body = request.postData() ? request.postDataJSON() as Record<string, unknown> : null;
    s.calls.push({ method, path, body, ifMatch: request.headers()['if-match'] });
    if (await s.intercept?.(route, path, method)) return;
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data });
    if (path === '/api/auth/config') return json({ googleClientId: null, registrationEnabled: true });
    if (path === '/api/auth/session/refresh' || path === '/api/auth/password/login') return json({ accessToken: 't', user: USER });
    if (path === '/api/auth/session/logout') return route.fulfill({ status: 204 });
    if (path === '/api/users/me') return json(USER);
    if (path === '/api/users/me/password') {
      return body?.currentPassword === 'la-de-siempre-larga' ? json({ accessToken: 't2', user: USER }) : json({ error: 'La contraseña no es correcta.' }, 403);
    }
    if (path === '/api/users/me/sessions') return route.fulfill({ status: 204 });
    if (path === '/api/bootstrap') return json({ settings: SETTINGS, lists: [list], visited: [], touchedOrders: [], listId: 1, watchlist, portfolio: portfolio(s), prefs: {} });
    if (path === '/api/settings') return json(SETTINGS);
    if (path === '/api/lists') return json([list]);
    if (path === '/api/portfolio') return json(portfolio(s));
    if (path === '/api/portfolio/quotes') return json({ quotes: {}, fx: { EUR: 1 }, generatedAt: new Date().toISOString() });
    if (path.endsWith('/watchlist')) return json(watchlist);
    if (path === '/api/market/quotes') return json([{ symbol: 'SAN.MC', name: 'Banco Santander', price: 11.15, currency: 'EUR', quoteType: 'EQUITY' }]);
    if (path === '/api/market/fx') return json({});
    if (path === '/api/health') return json({ ok: true, version: 'x' });
    if (path === '/api/operations' && method === 'POST') {
      const clientId = body!.clientId as string;
      const saved = s.byClient.get(clientId) ?? { ...(body!.operation as object), id: s.ops.length + 1, version: 0 } as Op;
      if (!s.byClient.has(clientId)) { s.byClient.set(clientId, saved); s.ops.push(saved); }
      return json(saved, 201);
    }
    const id = Number(/^\/api\/operations\/(\d+)$/.exec(path)?.[1]);
    if (id && method === 'PUT') {
      const op = s.ops.find((o) => o.id === id)!;
      Object.assign(op, body!.operation, { version: op.version + 1 });
      return json(op);
    }
    if (id && method === 'DELETE') {
      s.ops.splice(s.ops.findIndex((o) => o.id === id), 1);
      return route.fulfill({ status: 204 });
    }
    return json(method === 'GET' ? [] : {});
  });
  return s;
}

import { expect, test, type Page, type Route } from '@playwright/test';
import { addOperation } from './helpers.ts';

/*
 * Guardar con mala red, con la app de verdad (no la demo) y la API simulada: reintentos que no duplican, sin conexión,
 * volver a la app con el servidor caído, sesión caducada con un formulario abierto y sesiones en Ajustes → Cuenta.
 */
const USER = { id: 'u-1', email: 'ana@example.com', googleLinked: false, hasPassword: true };
const SETTINGS = {
  baseCurrency: 'EUR', defaultInvest: 2500, bands: { veryNear: 5, near: 10, far: 20 },
  statusNames: { reached: 'En zona', veryNear: 'Muy cerca', near: 'Cerca', far: 'Lejos', veryFar: 'Muy lejos' },
  tagNames: { equity: 'ACC', etf: 'ETF', muted: 'Sin avisos' }, blinkReached: true, refreshSeconds: 60, colors: {},
  skin: 'classic', theme: 'system', appIcon: 'ink', density: 'normal', fontSize: 'normal', hiddenColumns: [], extraColumns: [], priceAlerts: [],
  notifications: {
    enabled: true, reached: true, near: true, orders: true, skipWeekends: true, quietHours: true, quietFrom: '22:00', quietTo: '08:00',
    dailySummary: true, dailySummaryAt: '09:15', sellReached: null, sellNear: null, sellOrders: null,
  },
};
const TODAY = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });

interface Op { id: number; version: number; ticker: string; [k: string]: unknown }
interface Server {
  ops: Op[];
  byClient: Map<string, Op>;
  calls: { method: string; path: string; body: Record<string, unknown> | null; ifMatch?: string }[];
  /** Respuesta especial para una petición; si devuelve falso, sigue la normal. */
  intercept?: (route: Route, path: string, method: string) => Promise<boolean>;
}

const portfolio = (s: Server) => ({
  operations: s.ops, quotes: {}, fx: { EUR: 1 }, fxStale: [], generatedAt: new Date().toISOString(),
  instruments: [...new Set(s.ops.map((o) => o.ticker))].map((ticker) => ({ ticker, symbol: null, name: ticker, sector: null, currency: 'EUR', isin: null, notes: null, kind: null })),
});

async function mockServer(page: Page): Promise<Server> {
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

const dialogOf = (page: Page) => page.getByRole('dialog', { name: 'Nueva operación' });

/** Abre el alta con los campos de una compra sin cotización puestos. */
async function fillBuy(page: Page, price = '5') {
  await page.goto('/cartera/registro');
  await page.getByRole('button', { name: 'Añadir operación' }).first().click();
  const dialog = dialogOf(page);
  await dialog.locator('summary').filter({ hasText: 'Ticker' }).click();
  await dialog.getByLabel('Ticker en tu cartera').fill('SAN');
  await dialog.getByLabel(/Guardar sin precio actualizado/).check();
  await dialog.getByLabel('Acciones / participaciones').fill('100');
  await dialog.getByLabel('Precio por unidad (EUR)').fill(price);
  return dialog;
}

const posts = (s: Server) => s.calls.filter((c) => c.method === 'POST' && c.path === '/api/operations');

test('repetir «Guardar» tras perder la respuesta no duplica, y lo corregido entre medias queda', async ({ page }) => {
  const s = await mockServer(page);
  const dialog = await fillBuy(page);
  // El servidor guarda y la respuesta no llega.
  s.intercept = async (route, path, method) => {
    if (path !== '/api/operations' || method !== 'POST') return false;
    const body = route.request().postDataJSON() as { clientId: string; operation: object };
    const op = { ...body.operation, id: 1, version: 0 } as Op;
    s.byClient.set(body.clientId, op);
    s.ops.push(op);
    s.intercept = undefined;
    await route.abort('connectionreset');
    return true;
  };
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('no se duplicará');
  await dialog.getByLabel('Precio por unidad (EUR)').fill('6');
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog).toBeHidden();

  expect(new Set(posts(s).map((c) => c.body!.clientId)).size).toBe(1);
  expect(s.ops).toHaveLength(1);
  expect(s.ops[0]).toMatchObject({ price: 6, amountEur: 600 });
});

test('sin conexión, «Guardar» falla al momento y lo descartado no se envía al volver', async ({ page, context }) => {
  const s = await mockServer(page);
  const dialog = await fillBuy(page);
  await context.setOffline(true);
  let refused = 0;
  s.intercept = async (route) => { refused++; await route.abort('internetdisconnected'); return true; };
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('No hay conexión a internet');
  expect(refused).toBeGreaterThan(0);
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await page.getByRole('button', { name: 'Descartar' }).click();
  s.intercept = undefined;
  await context.setOffline(false);
  await page.waitForTimeout(1_000);
  expect(s.ops).toHaveLength(0);
  expect(posts(s)).toHaveLength(1);
});

test('volver a la app con el servidor caído no quita el formulario', async ({ page }) => {
  const s = await mockServer(page);
  const dialog = await fillBuy(page);
  s.intercept = async (route, path) => {
    if (path !== '/api/auth/config') return false;
    await route.fulfill({ status: 503, json: {} });
    return true;
  };
  await page.evaluate("window.dispatchEvent(new Event('visibilitychange'))");
  // El primer intento y los dos reintentos (1 s y 2 s).
  await expect.poll(() => s.calls.filter((c) => c.path === '/api/auth/config').length, { timeout: 10_000 }).toBeGreaterThanOrEqual(4);
  await page.waitForTimeout(300);
  await expect(dialog.getByLabel('Acciones / participaciones')).toHaveValue('100');
});

test('la pantalla de error del arranque se quita sola cuando el servidor vuelve', async ({ page }) => {
  test.slow();
  const s = await mockServer(page);
  s.intercept = async (route, path) => {
    if (path !== '/api/auth/config') return false;
    await route.fulfill({ status: 503, json: {} });
    return true;
  };
  await page.goto('/cartera/registro');
  await expect(page.getByText('No se puede conectar con el servidor')).toBeVisible({ timeout: 10_000 });
  s.intercept = undefined;
  await expect(page.getByRole('button', { name: 'Añadir operación' }).first()).toBeVisible({ timeout: 20_000 });
});

test('si la sesión caduca al guardar, se vuelve a entrar sin perder lo escrito', async ({ page }) => {
  const s = await mockServer(page);
  const dialog = await fillBuy(page);
  let open = false;
  s.intercept = async (route, path) => {
    if (path === '/api/auth/password/login') open = true;
    if (open || path === '/api/auth/config') return false;
    await route.fulfill({ status: 401, json: { error: 'Tienes que iniciar sesión' } });
    return true;
  };
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  const expired = page.getByRole('dialog', { name: 'Tu sesión ha caducado' });
  await expect(expired).toBeVisible();
  await expired.getByLabel('Email', { exact: true }).fill(USER.email);
  await expired.getByLabel('Contraseña', { exact: true }).fill('la-de-siempre-larga');
  await expired.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(expired).toBeHidden();

  await expect(dialog.getByLabel('Acciones / participaciones')).toHaveValue('100');
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(s.ops).toHaveLength(1);
});

test('el precio de hoy se quita al poner una fecha pasada; el escrito a mano, no', async ({ page, isMobile }) => {
  const s = await mockServer(page);
  s.ops.push({ id: 1, version: 0, date: '2025-01-10', ticker: 'SAN', type: 'buy', shares: 10, price: 4, fees: 0, fxRate: 1, amountEur: 40, needsReview: false, source: 'manual', broker: null, notes: null });
  s.intercept = async (route, path) => {
    if (path !== '/api/portfolio' && path !== '/api/bootstrap') return false;
    const p = portfolio(s);
    const view = { ...p, instruments: p.instruments.map((i) => ({ ...i, symbol: 'SAN.MC' })) };
    if (path === '/api/portfolio') await route.fulfill({ json: view });
    else await route.fulfill({ status: 500, json: {} });
    return true;
  };
  await page.goto('/cartera/registro');
  await addOperation(page, isMobile);
  const dialog = dialogOf(page);
  await dialog.getByRole('button', { name: 'SAN', exact: true }).click();
  const price = dialog.getByLabel('Precio por unidad (EUR)');
  await expect(price).toHaveValue('11,15');
  const pickPast = async () => {
    await dialog.locator('#op-date').click();
    await page.getByRole('button', { name: /mes anterior/i }).click();
    await page.getByRole('button', { name: /^15 de / }).click();
  };
  await pickPast();
  await expect(price).toHaveValue('');
  await price.fill('9');
  await pickPast();
  await expect(price).toHaveValue('9');
});

test('borrar una operación envía la versión que se abrió', async ({ page }) => {
  const s = await mockServer(page);
  s.ops.push({ id: 1, version: 4, date: TODAY, ticker: 'SAN', type: 'buy', shares: 10, price: 4, fees: 0, fxRate: 1, amountEur: 40, needsReview: false, source: 'manual', broker: null, notes: null });
  await page.goto('/cartera/registro');
  await page.getByRole('button', { name: /^Editar SAN del/ }).first().click();
  await page.getByRole('dialog', { name: 'Editar operación' }).getByRole('button', { name: 'Borrar' }).click();
  await expect.poll(() => s.calls.find((c) => c.method === 'DELETE')?.ifMatch).toBe('"4"');
});

test('Ajustes: «Atrás» pregunta antes de perder los cambios', async ({ page }) => {
  await mockServer(page);
  await page.goto('/lista/1');
  await page.getByRole('button', { name: 'Ajustes' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ajustes' });
  await dialog.getByLabel('Importe por defecto').fill('1234');
  await page.goBack();
  await page.getByRole('dialog', { name: '¿Descartar los cambios?' }).getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialog.getByLabel('Importe por defecto')).toHaveValue('1234');
});

test('Ajustes → Cuenta: cambiar la contraseña y cerrar todas las sesiones', async ({ page }) => {
  const s = await mockServer(page);
  await page.goto('/lista/1');
  await page.getByRole('button', { name: 'Ajustes' }).click();
  const settings = page.getByRole('dialog', { name: 'Ajustes' });
  await settings.getByRole('button', { name: 'Cuenta', exact: true }).click();

  await settings.getByRole('button', { name: 'Cambiar contraseña…' }).click();
  const change = page.getByRole('dialog', { name: 'Cambiar la contraseña' });
  await change.getByLabel('Contraseña actual').fill('mal');
  await change.getByLabel('Contraseña nueva').fill('otra-bastante-larga');
  await change.getByRole('button', { name: 'Cambiar contraseña' }).click();
  await expect(change.getByRole('alert')).toHaveText('La contraseña actual no es correcta.');
  await change.getByLabel('Contraseña actual').fill('la-de-siempre-larga');
  await change.getByRole('button', { name: 'Cambiar contraseña' }).click();
  await expect(change).toBeHidden();
  await expect(page.getByText('Contraseña cambiada.')).toBeVisible();

  await settings.getByRole('button', { name: 'Cerrar sesión en todos los dispositivos' }).click();
  await page.getByRole('button', { name: 'Cerrar todas' }).click();
  await expect.poll(() => s.calls.some((c) => c.method === 'DELETE' && c.path === '/api/users/me/sessions')).toBe(true);
  await expect.poll(() => s.calls.some((c) => c.path === '/api/auth/session/logout')).toBe(true);
});

test('Ajustes: al importar una copia se dice qué falla', async ({ page }) => {
  const s = await mockServer(page);
  await page.goto('/lista/1');
  await page.getByRole('button', { name: 'Ajustes' }).click();
  const settings = page.getByRole('dialog', { name: 'Ajustes' });
  await settings.getByRole('button', { name: 'Copias y Excel' }).click();
  const load = async (content: string) => {
    await settings.locator('input[accept*="json"]').setInputFiles({ name: 'copia.json', mimeType: 'application/json', buffer: Buffer.from(content) });
    await page.getByRole('button', { name: 'Importar y reemplazar' }).click();
  };
  await load('esto no es json');
  await expect(settings.getByRole('status').filter({ hasText: 'no es una copia válida' })).toBeVisible();
  s.intercept = async (route, path) => {
    if (path !== '/api/backup') return false;
    await route.fulfill({ status: 400, json: { error: 'version: la copia debe ser de la versión 1 o 2' } });
    return true;
  };
  await load('{"version":9}');
  await expect(settings.getByRole('status').filter({ hasText: 'la copia debe ser de la versión 1 o 2' })).toBeVisible();
});

test('un valor de Londres propone el cambio en peniques', async ({ page }) => {
  const s = await mockServer(page);
  s.intercept = async (route, path) => {
    if (path === '/api/market/fx') await route.fulfill({ json: { GBP: 0.86, GBp: 86 } });
    else if (path === '/api/market/quotes') await route.fulfill({ json: [{ symbol: 'VOD.L', name: 'Vodafone', price: 520, currency: 'GBp', quoteType: 'EQUITY' }] });
    else if (path === '/api/market/search') await route.fulfill({ json: [{ symbol: 'VOD.L', name: 'Vodafone', exchange: 'LSE', type: 'EQUITY' }] });
    else return false;
    return true;
  };
  await page.goto('/cartera/registro');
  await page.getByRole('button', { name: 'Añadir operación' }).first().click();
  const dialog = dialogOf(page);
  await dialog.getByLabel('Valor', { exact: true }).fill('vodafone');
  await page.getByRole('option', { name: /Vodafone/ }).first().click();
  await expect(dialog.getByLabel('Precio por unidad (GBp)')).toHaveValue('520');
  await dialog.getByLabel('Acciones / participaciones').fill('100');
  await expect(dialog.getByLabel('Cambio (GBp por 1 €)')).toHaveValue('86');
  await expect(dialog.getByLabel('Total pagado (€)')).toHaveValue('604,65');
});

test('los precios de venta a medio escribir no se pierden con «Atrás» ni con ✕', async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo/cartera/abiertas');
  await page.locator('tr.row--click').first().click();
  await page.getByRole('tab', { name: 'Resumen' }).last().click();
  await page.getByRole('button', { name: 'Editar los precios y la orden de venta' }).click();
  const field = page.locator('.sell-plan input').first();
  await field.fill('999');
  const ask = page.getByRole('dialog', { name: '¿Descartar los cambios?' });
  await page.goBack();
  await ask.getByRole('button', { name: 'Cancelar' }).click();
  await expect(field).toHaveValue('999');
  await page.getByRole('button', { name: 'Cerrar el detalle' }).click();
  await ask.getByRole('button', { name: 'Descartar' }).click();
  await expect(page.locator('.sell-plan')).toHaveCount(0);
});

test('la ficha de Vigilar: con el lápiz pregunta antes de perder lo escrito; editando un campo, «Atrás» guarda', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'misma lógica; en el móvil el gráfico empuja la ficha');
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo/lista/1');
  await page.locator('table button[aria-expanded]').first().click();
  await page.getByRole('button', { name: 'Editar precios, orden, objetivos y notas' }).click();
  const notes = page.locator('.sheet [data-field="notes"]');
  await notes.fill('a medias');
  await page.getByRole('button', { name: 'Cerrar el detalle' }).click();
  await page.getByRole('dialog', { name: '¿Descartar los cambios?' }).getByRole('button', { name: 'Cancelar' }).click();
  await expect(notes).toHaveValue('a medias');
  await page.goBack();
  await page.getByRole('dialog', { name: '¿Descartar los cambios?' }).getByRole('button', { name: 'Descartar' }).click();
  await expect(notes).toHaveCount(0);

  await page.locator('.sheet [data-edit="notes"]').click();
  await notes.fill('nota guardada al volver');
  await page.goBack();
  await expect(page.locator('.sheet [data-edit="notes"]')).toHaveText('nota guardada al volver');
  await expect(page).toHaveURL(/\/demo\/lista\/1$/);
});

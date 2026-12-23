/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS, type Server, USER } from './mockServer';

/** Se va de la app y vuelve al cabo de `ms`. */
async function leaveFor(page: Page, ms: number) {
  await page.evaluate((away) => {
    const w = window as unknown as { __hidden: boolean; __skew: number };
    const set = (hidden: boolean) => { w.__hidden = hidden; document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); };
    set(true);
    w.__skew += away;
    set(false);
  }, ms);
}

async function open(page: Page): Promise<Server> {
  await page.addInitScript(() => {
    const w = window as unknown as { __hidden: boolean; __skew: number };
    w.__hidden = false;
    w.__skew = 0;
    const now = Date.now.bind(Date);
    Date.now = () => now() + w.__skew;
    Object.defineProperty(document, 'visibilityState', { get: () => (w.__hidden ? 'hidden' : 'visible') });
    Object.defineProperty(document, 'hidden', { get: () => w.__hidden });
  });
  const s = await mockServer(page);
  await page.goto('/lista/1');
  await expect(page.getByText('Apunta a qué precio quieres comprar o vender')).toBeVisible();
  await page.waitForTimeout(1500);
  s.calls.length = 0;
  return s;
}
const first = (s: Server, name: string) => {
  const list = { id: 1, name, itemCount: 0 };
  return { settings: SETTINGS, lists: [list], visited: [], touchedOrders: [], listId: 1, watchlist: { list, rows: [], fx: {}, settings: SETTINGS, generatedAt: new Date().toISOString() }, portfolio: portfolio(s), prefs: {} };
};
const APART = ['/api/settings', '/api/lists', '/api/prefs', '/api/visited', '/api/portfolio', '/api/lists/1/watchlist'];
const count = (s: Server, path: string) => s.calls.filter((c) => c.method === 'GET' && c.path === path).length;

test('volver tras un rato pide la pantalla de una vez y enseña lo nuevo', async ({ page }) => {
  const s = await open(page);
  s.intercept = async (route, path) => {
    if (path !== '/api/bootstrap') return false;
    await new Promise((r) => setTimeout(r, 700));
    await route.fulfill({ json: first(s, 'Cambiada en el móvil') });
    return true;
  };
  await leaveFor(page, 3600_000);
  await page.waitForTimeout(600);
  // Mientras llega, nada más pide lo mismo.
  expect(APART.filter((p) => count(s, p))).toEqual([]);
  await expect(page.getByText('Cambiada en el móvil').first()).toBeVisible();
  expect(count(s, '/api/bootstrap')).toBe(1);
  expect(['/api/settings', '/api/lists', '/api/prefs', '/api/visited', '/api/portfolio'].filter((p) => count(s, p))).toEqual([]);
});

test('volver enseguida no repite los ajustes ni las listas', async ({ page }) => {
  const s = await open(page);
  await leaveFor(page, 10_000);
  await expect.poll(() => count(s, '/api/lists/1/watchlist')).toBeGreaterThan(0);
  expect(count(s, '/api/bootstrap') + count(s, '/api/settings') + count(s, '/api/lists')).toBe(0);
});

test('si la petición conjunta falla, cada cosa se pide por su cuenta', async ({ page }) => {
  const s = await open(page);
  s.intercept = async (route, path) => {
    if (path !== '/api/bootstrap') return false;
    await route.fulfill({ status: 503, json: {} });
    return true;
  };
  await leaveFor(page, 3600_000);
  await expect.poll(() => count(s, '/api/lists')).toBe(1);
  await expect.poll(() => count(s, '/api/portfolio')).toBeGreaterThan(0);
});

test('un guardado hecho mientras tanto no lo pisa la respuesta anterior', async ({ page }) => {
  const s = await open(page);
  let answer = () => {};
  s.intercept = async (route, path) => {
    if (path !== '/api/bootstrap') return false;
    await new Promise<void>((go) => { answer = go; });
    await route.fulfill({ json: first(s, 'De antes de guardar') });
    return true;
  };
  await leaveFor(page, 3600_000);
  await expect.poll(() => count(s, '/api/bootstrap')).toBe(1);
  // Una preferencia de la cuenta, como cualquier otro guardado.
  await page.getByRole('button', { name: 'Ajustes' }).first().click();
  const dialog = page.locator('dialog.dialog--settings');
  await dialog.locator('[data-section="general"]').click();
  await dialog.getByRole('switch', { name: 'Patrimonio' }).dispatchEvent('click');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect.poll(() => s.calls.some((c) => c.method !== 'GET' && c.path === '/api/settings')).toBe(true);
  answer();
  await page.waitForTimeout(700);
  await expect(page.getByText('De antes de guardar')).toHaveCount(0);
});

test('si al volver la sesión ya es de otra cuenta, no se enseña lo suyo con la de antes', async ({ page }) => {
  const s = await open(page);
  s.intercept = async (route, path) => {
    if (path === '/api/users/me') { await route.fulfill({ json: { ...USER, id: 'u-2', email: 'otra@example.com' } }); return true; }
    if (path === '/api/bootstrap') { await route.fulfill({ json: first(s, 'Lista de otra cuenta') }); return true; }
    return false;
  };
  const reloaded = page.waitForEvent('framenavigated');
  const seen = page.evaluate(() => localStorage.getItem('watchlist.primeraPantalla') ?? '');
  expect(await seen).not.toContain('Lista de otra cuenta');
  await leaveFor(page, 3600_000).catch(() => undefined);
  await reloaded;
  expect(await page.evaluate(() => localStorage.getItem('watchlist.auth-changed'))).toBeTruthy();
});

test('el gráfico sale con las velas guardadas en el servidor y pide después las de ahora', async ({ page, isMobile }) => {
  const s = await mockServer(page);
  const asked: string[] = [];
  const day = (n: number, c: number) => ({ t: new Date(Date.UTC(2026, 10, 1 + n)).toISOString().slice(0, 10), o: c, h: c + 1, l: c - 1, c, v: 1000 });
  s.intercept = async (route, path) => {
    if (!path.startsWith('/api/market/candles/')) return false;
    const saved = route.request().url().includes('saved=1');
    if (!route.request().url().includes('range=max')) asked.push(saved ? 'guardadas' : 'ahora');
    if (!saved) await new Promise((r) => setTimeout(r, 2500));
    await route.fulfill({ json: { candles: Array.from({ length: 40 }, (_, i) => day(i, 10 + (i % 5))), stale: false, ...(saved ? { renew: true } : {}) } });
    return true;
  };
  await page.goto('/?valor=SAN.MC');
  await expect(page.locator('dialog[open]')).toBeVisible();
  const chartTab = page.locator('dialog[open]').getByText('Gráfico', { exact: true });
  if (isMobile) await chartTab.first().click();
  await expect(page.locator('dialog[open] canvas').first()).toBeVisible({ timeout: 2000 });
  await expect.poll(() => asked).toEqual(['guardadas', 'ahora']);
});

test('con el precio moviéndose cada dos segundos, las velas se siguen pidiendo cada minuto', async ({ page, isMobile }) => {
  test.skip(isMobile, 'mismo código: con el reloj simulado, en el móvil la pestaña del gráfico no llega a abrirse');
  await page.clock.install();
  const s = await mockServer(page);
  let exact = 0;
  let price = 10;
  s.intercept = async (route, path) => {
    if (path.startsWith('/api/market/live/')) {
      price += 0.01;
      await route.fulfill({ json: { symbol: 'SAN.MC', price, currency: 'EUR', marketState: 'REGULAR', priceTime: new Date().toISOString() } });
      return true;
    }
    if (!path.startsWith('/api/market/candles/')) return false;
    if (!/range=max|saved=1/.test(route.request().url())) exact++;
    const candles = Array.from({ length: 40 }, (_, i) => ({ t: new Date(Date.now() - (40 - i) * 864e5).toISOString().slice(0, 10), o: 10, h: 11, l: 9, c: 10 + (i % 3) / 10, v: 1000 }));
    await route.fulfill({ json: { candles, stale: false } });
    return true;
  };
  await page.goto('/?valor=SAN.MC');
  await page.clock.runFor(3000);
  await expect(page.locator('dialog[open]')).toBeVisible();
  await page.clock.runFor(3000);
  await expect(page.locator('dialog[open] canvas').first()).toBeVisible();
  const before = exact;
  for (let i = 0; i < 35; i++) { await page.clock.runFor(2000); await page.waitForTimeout(30); }
  expect(price).toBeGreaterThan(10.1);
  expect(exact).toBeGreaterThan(before);
});

test('unas velas con el precio atrasado no quitan el precio en directo ya visto', async ({ page, isMobile }) => {
  const s = await mockServer(page);
  let exact = false;
  s.intercept = async (route, path) => {
    if (path.startsWith('/api/market/live/')) {
      await route.fulfill({ json: { symbol: 'SAN.MC', price: 12.5, currency: 'EUR', marketState: 'REGULAR', priceTime: new Date().toISOString() } });
      return true;
    }
    if (!path.startsWith('/api/market/candles/')) return false;
    const saved = route.request().url().includes('saved=1');
    if (!saved) await new Promise((r) => setTimeout(r, 4000));
    const candles = Array.from({ length: 40 }, (_, i) => ({ t: new Date(Date.now() - (39 - i) * 864e5).toISOString().slice(0, 10), o: 11, h: 12, l: 10, c: i === 39 ? 12 : 11, v: 1000 }));
    await route.fulfill({ json: { candles, stale: false, ...(saved ? { renew: true } : {}) } });
    if (!saved) exact = true;
    return true;
  };
  await page.goto('/?valor=SAN.MC');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  if (isMobile) await dialog.getByText('Gráfico', { exact: true }).first().click();
  const close = dialog.locator('[class*=legend]').first();
  await expect(close).toContainText('12,50');
  await expect.poll(() => exact, { timeout: 12_000 }).toBe(true);
  await page.waitForTimeout(800);
  await expect(close).toContainText('12,50');
});

test('abierta sin conexión con la app de antes, al volver la red ofrece la nueva', async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true }); });
  const s = await mockServer(page);
  let pages = 0;
  await page.route('**/', async (route) => {
    pages++;
    await route.fulfill({ contentType: 'text/html', body: '<script type="module" src="/assets/index-NUEVA.js"></script>' });
  });
  await page.goto('/lista/1');
  await expect(page.getByText('Hay una versión nueva')).toBeVisible();
  expect(pages).toBe(1);
  expect(s.calls.some((c) => c.path === '/api/health')).toBe(true);
});

test('los precios que el servidor está renovando se vuelven a pedir enseguida, sin aviso de «sin actualizar»', async ({ page }) => {
  const s = await mockServer(page);
  const asked: string[] = [];
  const b = first(s, 'Uno');
  const at = new Date().toISOString();
  const row = (price: number) => ({
    item: { id: 1, listId: 1, symbol: 'SAN.MC', isin: null, name: 'Banco Santander', buyPrices: [9], sellPrices: [], investAmount: null, notes: null, position: 0, orderActive: false, orderPrice: null, orderUntil: null, sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null, brokerTarget: null, brokerName: null },
    quote: { symbol: 'SAN.MC', name: 'Banco Santander', currency: 'EUR', price, changePct: 0, previousClose: price, low52: null, high52: null, quoteType: 'EQUITY', exchange: null, marketState: 'CLOSED', fetchedAt: at, stale: false },
    targets: null,
    metrics: { levels: [{ price: 9, distancePct: -0.1, status: 'near' }], sellLevels: [], status: 'near', sellStatus: 'unknown', nearestDistancePct: -0.1, fxRate: 1, shares: null, netBase: null, diffBase: null },
  });
  const view = (price: number, renew: boolean) => ({ ...b.watchlist, rows: [row(price)], ...(renew ? { renew } : {}) });
  s.intercept = async (route, path) => {
    if (path === '/api/bootstrap') { await route.fulfill({ json: { ...b, watchlist: view(10, true) } }); return true; }
    if (path !== '/api/lists/1/watchlist') return false;
    asked.push(new URL(route.request().url()).search);
    await route.fulfill({ json: view(12, false) });
    return true;
  };
  await page.goto('/lista/1');
  await expect(page.getByText('Banco Santander').filter({ visible: true }).first()).toBeVisible();
  // Con la bolsa cerrada el ritmo normal es de un minuto.
  await expect.poll(() => asked.length, { timeout: 4000 }).toBe(1);
  expect(asked[0]).not.toContain('saved');
  await expect(page.getByText(/12,00/).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('sin actualizar')).toHaveCount(0);
  await page.waitForTimeout(2500);
  expect(asked).toHaveLength(1);
});

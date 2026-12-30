/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS, type Op, type Server } from './mockServer';

/* El navegador dice que hay red, pero no llega nada (o llega tarde): el metro, una wifi sin salida, un servidor lento. */
const buy = (id: number, ticker: string): Op => ({
  id, date: '2026-01-02', ticker, type: 'buy', shares: 10, price: 5, fees: 0, fxRate: 1, amountEur: 50, withholdingEs: null, withholdingForeign: null,
  splitRatio: null, broker: 'ING', notes: null, needsReview: false, source: 'manual', sourceRef: null, lotRef: null, dayOrder: null, version: 0,
});
const alive = (page: Page) => page.evaluate(() => 'viva' in window);
const market = (path: string) => !path.startsWith('/api/auth');

async function open(page: Page, path: string): Promise<Server> {
  const s = await mockServer(page);
  s.ops.push(buy(1, 'AAA'));
  await page.goto(path);
  await expect(page.getByRole('button', { name: 'Ajustes' }).first()).toBeVisible();
  await page.evaluate(() => Object.assign(window, { viva: true }));
  return s;
}

test('tocar algo sin descargar avisa y no recarga la app; al volver la red, se abre', async ({ page }) => {
  const s = await open(page, '/cartera/registro');
  const dead = (url: URL) => url.pathname === '/' || url.pathname.startsWith('/assets/');
  await page.route(dead, (route) => route.abort('connectionfailed'));
  s.intercept = async (route) => { await route.abort('connectionfailed'); return true; };
  const settings = page.getByRole('button', { name: 'Ajustes' }).first();
  for (let i = 0; i < 2; i++) {
    await settings.click();
    await expect(page.getByText('No se pudo abrir esta ventana. Vuelve a intentarlo.').first()).toBeVisible();
    await page.waitForTimeout(500);
    expect(await alive(page)).toBe(true);
  }
  await page.unroute(dead);
  s.intercept = undefined;
  await settings.click();
  await expect(page.locator('.dialog--settings')).toBeVisible();
});

for (const from of ['Cartera', 'Vigilar']) test(`una compra guardada sin respuesta sale en cuanto vuelve la red, sin ráfagas (desde ${from})`, async ({ page }) => {
  const s = await open(page, from === 'Cartera' ? '/cartera/registro' : '/lista/1');
  // Que lo del arranque ya cuente como viejo.
  await page.waitForTimeout(5_500);
  let down = true;
  s.intercept = async (route, path) => {
    if (!down || !market(path)) return false;
    await route.abort('connectionfailed');
    return true;
  };
  // Lo que deja una respuesta perdida: está guardada y volver a pedirla ha fallado.
  s.ops.push(buy(2, 'BBB'));
  const failed = page.waitForEvent('requestfailed', (r) => new URL(r.url()).pathname === '/api/portfolio');
  await page.evaluate(() => {
    for (const value of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { value, configurable: true });
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    }
  });
  await failed;
  await page.waitForTimeout(3_000);
  down = false;
  const from0 = s.calls.length;
  if (from === 'Vigilar') await page.waitForTimeout(3_000);
  else await expect(page.getByText('BBB', { exact: true }).first()).toBeVisible({ timeout: 6_000 });
  await page.waitForTimeout(4_000);
  expect(s.calls.slice(from0).filter((c) => c.path === '/api/portfolio')).toHaveLength(1);
});

test('con la copia de ayer y el servidor lento se dice de cuándo es; en un arranque normal, no', async ({ page }) => {
  const s = await open(page, '/cartera');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('watchlist.primeraPantalla') !== null)).toBe(true);
  const age = () => page.evaluate(() => {
    const key = 'watchlist.primeraPantalla';
    const copy = JSON.parse(localStorage.getItem(key)!) as { savedAt: number; data: { portfolio: { generatedAt: string } } };
    copy.savedAt = Date.now() - 14 * 3600_000;
    copy.data.portfolio.generatedAt = new Date(copy.savedAt).toISOString();
    localStorage.setItem(key, JSON.stringify(copy));
  });
  let wait = 1_500;
  s.intercept = async (route, path) => {
    if (!/^\/api\/(bootstrap|portfolio|portfolio\/quotes)$/.test(path)) return false;
    await new Promise((done) => { setTimeout(done, wait); });
    await route.fulfill({ json: path.includes('/portfolio') ? portfolio(s) : {
      settings: SETTINGS, lists: [{ id: 1, name: 'Mi lista', itemCount: 0 }], visited: [], touchedOrders: [], listId: null, watchlist: null, portfolio: portfolio(s), prefs: {},
    } }).catch(() => undefined);
    return true;
  };
  await page.addInitScript(() => {
    new MutationObserver(() => { if (document.querySelector('.updated')) Object.assign(window, { dicho: true }); }).observe(document, { subtree: true, childList: true });
  });
  await age();
  await page.reload();
  await page.waitForTimeout(4_000);
  expect(await page.evaluate(() => 'dicho' in window)).toBe(false);
  wait = 9_000;
  await age();
  await page.reload();
  await expect(page.locator('.updated')).toHaveText('Actualizado hace 14 h');
  await expect(page.locator('.updated')).toHaveCount(0, { timeout: 10_000 });
});

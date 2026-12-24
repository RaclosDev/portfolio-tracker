/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS } from './mockServer';

/* Lo cambiado sin red (orden, filtros) no se deshace ni se pierde, y la app no se actualiza sola mientras falte por guardar. */
const KEY = 'watchlist.cartera.orden.abiertas';
const buy = (id: number, ticker: string, price: number) => ({
  id, date: '2026-01-02', ticker, type: 'buy', shares: 10, price, fees: 0, fxRate: 1, amountEur: -10 * price, withholdingEs: null, withholdingForeign: null,
  splitRatio: null, broker: 'ING', notes: null, needsReview: false, source: 'manual', sourceRef: null, lotRef: null, dayOrder: null, version: 0,
});

async function start(page: Page) {
  const account = { prefs: { [KEY]: { id: 'latente', dir: 'desc' } } as Record<string, unknown>, down: false, version: 'x' };
  const s = await mockServer(page);
  s.ops.push(buy(1, 'AAA', 5) as never, buy(2, 'BBB', 9) as never);
  s.intercept = async (route, path, method) => {
    if (account.down) { await route.abort('internetdisconnected'); return true; }
    if (path === '/api/health') { await route.fulfill({ json: { ok: true, version: account.version } }); return true; }
    if (path === '/api/bootstrap') {
      const list = { id: 1, name: 'Mi lista', itemCount: 0 };
      await route.fulfill({ json: { settings: SETTINGS, lists: [list], visited: [], touchedOrders: [], listId: 1,
        watchlist: { list, rows: [], fx: {}, settings: SETTINGS, generatedAt: new Date().toISOString() }, portfolio: portfolio(s), prefs: account.prefs } });
      return true;
    }
    if (path !== '/api/prefs') return false;
    if (method === 'PATCH') Object.assign(account.prefs, route.request().postDataJSON());
    await route.fulfill({ json: account.prefs });
    return true;
  };
  await page.goto('/privacidad.html');
  await page.clock.install();
  await page.goto('/cartera/abiertas');
  await expect(page.locator('th button').first()).toBeVisible();
  await page.evaluate(() => Object.assign(window, { viva: true }));
  return account;
}
const sorted = (page: Page) => page.locator('th[aria-sort]:not([aria-sort=none])');
const see = (page: Page, state: 'hidden' | 'visible') => page.evaluate((value) => {
  Object.defineProperty(document, 'visibilityState', { value, configurable: true });
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
}, state);
const alive = (page: Page) => page.evaluate(() => 'viva' in window).catch(() => true);
async function network(page: Page, account: { down: boolean }, on: boolean) {
  account.down = !on;
  await page.context().setOffline(!on);
}

test('volver a la app sin cobertura no deshace el orden recién elegido', async ({ page }) => {
  const account = await start(page);
  await page.locator('th button').first().click();
  await expect(sorted(page)).toContainText('Valor');
  const chosen = await sorted(page).innerText();
  await page.clock.runFor(2_000);
  await expect.poll(() => JSON.stringify(account.prefs[KEY])).not.toContain('latente');
  await see(page, 'hidden');
  await network(page, account, false);
  await page.clock.fastForward(40_000);
  const failed = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/api/prefs'));
  await see(page, 'visible');
  await failed;
  await page.clock.runFor(4_000);
  await expect(page.getByText(/Sin conexión/).first()).toBeAttached();
  expect(await sorted(page).innerText()).toBe(chosen);
});

test('lo cambiado en un corte largo se guarda al volver la red, sin pisar lo de otro dispositivo', async ({ page }) => {
  const account = await start(page);
  await network(page, account, false);
  await page.locator('th button').first().click();
  const chosen = await sorted(page).innerText();
  await page.clock.runFor(600_000);
  await expect(page.locator('.toast')).toHaveCount(0);
  expect(await sorted(page).innerText()).toBe(chosen);
  account.prefs['watchlist.cartera.etiquetas'] = 'otro';
  await network(page, account, true);
  await expect.poll(() => JSON.stringify(account.prefs[KEY])).not.toContain('latente');
  expect(account.prefs['watchlist.cartera.etiquetas']).toBe('otro');
  expect(await sorted(page).innerText()).toBe(chosen);
});

test('con algo por guardar no se actualiza sola; guardado ya, sí', async ({ page }) => {
  const account = await start(page);
  account.version = 'y';
  await page.clock.runFor(301_000);
  await expect(page.getByText('Hay una versión nueva de Portfolio Tracker.')).toBeVisible();
  account.down = true; // el navegador sigue creyendo que hay red
  await page.locator('th button').first().click();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await see(page, 'hidden');
  await page.clock.runFor(30_000);
  expect(await alive(page)).toBe(true);
  account.down = false;
  await expect(async () => {
    if (await alive(page)) await page.clock.runFor(10_000).catch(() => undefined);
    expect(await alive(page)).toBe(false);
  }).toPass({ timeout: 15_000 });
  expect(JSON.stringify(account.prefs[KEY])).not.toContain('latente');
});

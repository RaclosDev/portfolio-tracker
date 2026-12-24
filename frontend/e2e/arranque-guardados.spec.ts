/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS } from './mockServer';

/* Lo que llega tarde no deshace lo guardado, y lo elegido sobrevive a cerrar la app sin red. */
const KEY = 'watchlist.cartera.orden.abiertas';
const buy = (id: number, ticker: string, price: number) => ({
  id, date: '2026-01-02', ticker, type: 'buy', shares: 10, price, fees: 0, fxRate: 1, amountEur: -10 * price, withholdingEs: null, withholdingForeign: null,
  splitRatio: null, broker: 'ING', notes: null, needsReview: false, source: 'manual', sourceRef: null, lotRef: null, dayOrder: null, version: 0,
});
const touched = {
  itemId: 1, listId: 1, symbol: 'AAA', ticker: 'AAA', isin: null, name: 'Aaa', currency: 'EUR', orderPrice: 5, price: 4.9, shares: 10,
  broker: null, at: '2026-01-02T10:00:00Z', side: 'buy',
};

async function start(page: Page, listName = 'Mi lista') {
  const account = { prefs: { [KEY]: { id: 'latente', dir: 'desc' } } as Record<string, unknown>, touched: [touched], down: false, hold: null as Promise<void> | null };
  const s = await mockServer(page);
  s.ops.push(buy(1, 'AAA', 5) as never, buy(2, 'BBB', 9) as never);
  s.intercept = async (route, path, method) => {
    if (account.down) { await route.abort('internetdisconnected'); return true; }
    if (path === '/api/bootstrap') {
      const list = { id: 1, name: listName, itemCount: 0 };
      const json = structuredClone({ settings: SETTINGS, lists: [list], visited: [], touchedOrders: account.touched, listId: 1,
        watchlist: { list, rows: [], fx: {}, settings: SETTINGS, generatedAt: new Date().toISOString() }, portfolio: { ...portfolio(s), fx: { EUR: 1, USD: 1.09, GBP: 0.85 } }, prefs: account.prefs });
      await account.hold;
      await route.fulfill({ json });
      return true;
    }
    if (path === '/api/lists') { await route.fulfill({ json: [{ id: 1, name: listName, itemCount: 0 }] }); return true; }
    if (path.startsWith('/api/orders/touched')) {
      if (method === 'DELETE') { account.touched = []; await route.fulfill({ status: 204 }); } else await route.fulfill({ json: account.touched });
      return true;
    }
    if (path !== '/api/prefs') return false;
    if (method === 'PATCH') Object.assign(account.prefs, route.request().postDataJSON());
    await route.fulfill({ json: account.prefs });
    return true;
  };
  await page.goto('/cartera/abiertas');
  await expect(page.locator('th button').first()).toBeVisible();
  return account;
}
const sorted = (page: Page) => page.locator('th[aria-sort]:not([aria-sort=none])');
const saved = (account: { prefs: Record<string, unknown> }) => JSON.stringify(account.prefs[KEY]);

test('el arranque que llega tarde no deshace lo guardado mientras tanto', async ({ page }) => {
  const account = await start(page);
  await expect(page.locator('.order-done')).toBeVisible();
  let release = () => {};
  account.hold = new Promise((done) => { release = done; });
  await page.reload();
  await page.locator('th button').first().click();
  await expect.poll(() => saved(account)).not.toContain('latente');
  const chosen = await sorted(page).textContent();
  await page.locator('.order-done').click();
  await page.getByRole('button', { name: 'No se ejecutó' }).click();
  await expect(page.locator('.order-done')).toHaveCount(0);
  const late = page.waitForResponse('**/api/bootstrap**');
  release();
  await late;
  await page.waitForTimeout(500);
  await expect(page.locator('.order-done')).toHaveCount(0);
  expect(await sorted(page).textContent()).toBe(chosen);
  // Y la copia tampoco se queda con lo de antes.
  account.down = true;
  await page.reload();
  await expect(sorted(page)).toHaveText(chosen!);
  await expect(page.locator('.order-done')).toHaveCount(0);
});

test('lo elegido sin red se ve al reabrir y se guarda al volver la red', async ({ page }) => {
  const account = await start(page);
  account.down = true;
  await page.locator('th button').first().click();
  const chosen = await sorted(page).textContent();
  await page.reload();
  await expect(sorted(page)).toHaveText(chosen!);
  expect(saved(account)).toContain('latente');
  account.down = false;
  await page.reload();
  await expect.poll(() => saved(account)).not.toContain('latente');
  await expect(sorted(page)).toHaveText(chosen!);
  expect(await page.evaluate(() => localStorage.getItem('watchlist.preferencias.pendientes'))).toContain('"values":{}');
});

test('lo pendiente cede ante lo que otro dispositivo haya guardado mientras la app estaba cerrada', async ({ page }) => {
  const account = await start(page);
  account.down = true;
  await page.locator('th button').first().click();
  await page.goto('/privacidad.html');
  account.prefs[KEY] = { id: 'shares', dir: 'desc' };
  account.down = false;
  await page.goto('/cartera/abiertas');
  await expect(sorted(page)).toContainText('Posición');
  await page.waitForTimeout(1_000);
  expect(saved(account)).toContain('shares');
});

for (const fontSize of ['normal', 'xlarge']) {
  test(`cabecera de 701 a 1440 px, letra ${fontSize}: nada se monta, con y sin conexión`, async ({ page }) => {
    const before = SETTINGS.fontSize;
    (SETTINGS as { fontSize: string }).fontSize = fontSize;
    try {
      const account = await start(page, 'Dividendos europeos a largo plazo');
      for (const online of [true, false]) {
        account.down = !online;
        await page.context().setOffline(!online);
        await expect(page.locator('.updated')).toHaveCount(online ? 0 : 1);
        for (const width of [701, 768, 820, 900, 1023, 1100, 1150, 1200, 1280, 1440]) {
          await page.setViewportSize({ width, height: 844 });
          // Al pasar de estrecha a ancha, el menú de listas cambia un instante después.
          await expect(page.locator('.list-menu__open .tab__name')).toBeVisible();
          const { clash, cut, name } = await page.evaluate(() => {
            const seen = Array.from(document.querySelectorAll<HTMLElement>('.topbar :is(.list-menu__open, .list-menu__toggle, .tab, .topbar__search, .updated, .sync__btn, .order-done), .topbar__right > .btn'))
              .filter((e) => e.offsetWidth).map((e) => ({ name: e.className, box: e.getBoundingClientRect() })).sort((a, b) => a.box.left - b.box.left);
            return {
              clash: seen.filter((e, i) => i > 0 && e.box.left < seen[i - 1]!.box.right - 1).map((e) => e.name),
              cut: Array.from(document.querySelectorAll('.topbar__fx > .chip')).filter((e) => {
                const box = e.getBoundingClientRect();
                const frame = e.parentElement!.getBoundingClientRect();
                return box.width && box.top < frame.bottom - 2 && box.left < frame.left - 1;
              }).length,
              name: document.querySelector<HTMLElement>('.list-menu__open .tab__name')!.clientWidth,
            };
          });
          expect(clash, `${width} px, ${online ? 'con' : 'sin'} conexión`).toEqual([]);
          expect(cut, `divisa cortada a ${width} px`).toBe(0);
          expect(name).toBeGreaterThan(45);
        }
      }
    } finally {
      (SETTINGS as { fontSize: string }).fontSize = before;
    }
  });
}

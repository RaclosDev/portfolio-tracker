import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS } from './mockServer';
/// <reference lib="dom" />

/* Tocar una notificación lleva a la ficha del valor (la dirección la pone el servidor: AlertService.urlOf). */
const sheet = (page: Page, name: string) => page.locator('.xp, dialog[open]').filter({ hasText: name }).first();
/** Lo que manda el service worker al tocar el aviso con la app abierta. */
const tap = (page: Page, url: string) => page.evaluate((u) => {
  navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'notification-open', url: u } }));
}, url);

test('con la app cerrada abre la ficha en su lista; «Atrás» la cierra y recargar no la repite', async ({ page, isMobile }) => {
  await page.goto('/demo/lista/4?valor=ITX.MC');
  await expect(sheet(page, 'Inditex')).toBeVisible();
  await expect(page).toHaveURL(/\/demo\/lista\/4$/);
  if (isMobile) {
    await page.goBack();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page.locator('tr.row', { hasText: 'Inditex' })).toBeVisible();
    await expect(page).toHaveURL(/\/demo\/lista\/4$/);
  }
  await page.reload();
  await expect(page.locator('tr.row').first()).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('con la app abierta cambia de una ficha a otra, y el mismo aviso vale dos veces', async ({ page, isMobile }) => {
  await page.goto('/demo/cartera');
  await expect(page.getByRole('tab', { name: 'Resumen' })).toBeVisible();
  for (let i = 0; i < 2; i++) {
    await tap(page, '/demo/lista/4?valor=ITX.MC');
    await expect(sheet(page, 'Inditex')).toBeVisible();
    await expect(page).toHaveURL(/\/demo\/lista\/4$/);
    if (isMobile) { await page.goBack(); await expect(page.locator('dialog[open]')).toHaveCount(0); }
  }
  await tap(page, '/demo/lista/4?valor=ITX.MC');
  await expect(sheet(page, 'Inditex')).toBeVisible();
  // Un valor que no está en ninguna lista: su ficha previa, donde se estuviera.
  await tap(page, '/demo/lista/4?valor=%5EIBEX');
  await expect(page.locator('dialog[open]').filter({ hasText: 'IBEX' }).first()).toBeVisible();
});

test('con algo a medio escribir pregunta antes, y «Seguir editando» lo deja como estaba', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'la ficha es una ventana');
  await page.goto('/demo/lista/4?valor=ITX.MC');
  const form = page.locator('form.sheet');
  await form.getByRole('button', { name: /^Editar precios/ }).click();
  const input = form.locator('input[inputmode="decimal"]').first();
  await input.fill('12,34');
  await tap(page, '/demo/lista/4?valor=%5EIBEX');
  await page.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(input).toHaveValue('12,34');
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/demo\/lista\/4$/);
  await tap(page, '/demo/lista/4?valor=%5EIBEX');
  await page.getByRole('button', { name: 'Descartar', exact: true }).click();
  await expect(page.locator('dialog[open]').filter({ hasText: 'IBEX' }).first()).toBeVisible();
});

test('sin sesión, el valor sobrevive a entrar, y un símbolo raro se ignora', async ({ page }) => {
  await page.goto('/demo/lista/4?valor=%3Cb%3E');
  await expect(page.locator('tr.row').first()).toBeVisible();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.route('**/api/**', (route) => (route.request().url().endsWith('/api/auth/config')
    ? route.fulfill({ json: { googleClientId: null, registrationEnabled: true } })
    : route.fulfill({ status: 401, json: {} })));
  await page.goto('/lista/7?valor=SAN.MC');
  await expect(page).toHaveURL(/\/login\?next=%2Flista%2F7%3Fvalor%3DSAN\.MC$/);
});

test('si falla la petición de valores, la ficha sale de la lista ya cargada', async ({ page }) => {
  const s = await mockServer(page);
  const item = { id: 9, listId: 1, position: 0, version: 0, symbol: 'SAN.MC', ticker: 'SAN', isin: null, name: 'Banco Santander', buyPrices: [10], sellPrices: [], brokerTarget: null, brokerName: null, investAmount: null, sharesOverride: null, notes: null, muted: false, orderActive: false, orderPrice: null, orderUntil: null, sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null };
  s.intercept = async (route, path) => {
    if (path === '/api/items') { await route.fulfill({ status: 500, json: {} }); return true; }
    if (path !== '/api/bootstrap' && !path.endsWith('/watchlist')) return false;
    const list = { id: 1, name: 'Mi lista', itemCount: 1 };
    const quote = { symbol: 'SAN.MC', name: 'Banco Santander', price: 11.15, currency: 'EUR', quoteType: 'EQUITY' };
    const watchlist = { list, rows: [{ item, quote, metrics: { levels: [], sellLevels: [] } }], fx: {}, settings: SETTINGS, generatedAt: new Date().toISOString() };
    await route.fulfill({ json: path === '/api/bootstrap' ? { settings: SETTINGS, lists: [list], visited: [], touchedOrders: [], listId: 1, watchlist, portfolio: portfolio(s), prefs: {} } : watchlist });
    return true;
  };
  await page.goto('/lista/1?valor=SAN.MC');
  await expect(page.locator('form.sheet, .xp').filter({ hasText: /precios de compra/i }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Compra', exact: true }).first()).toBeVisible();
});

test('dos avisos seguidos: se queda el último y «Atrás» lo cierra a la primera', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'la ficha es una ventana');
  await page.goto('/demo/lista/4');
  await expect(page.locator('tr.row').first()).toBeVisible();
  for (const [first, second, name] of [['%5EIBEX', 'ITX.MC', 'Inditex'], ['IBE.MC', 'ITX.MC', 'Inditex'], ['ITX.MC', '%5EIBEX', 'IBEX']]) {
    for (const gap of [0, 40, 300]) {
      await tap(page, `/demo/lista/4?valor=${first}`);
      await page.waitForTimeout(gap);
      await tap(page, `/demo/lista/4?valor=${second}`);
      await expect(sheet(page, name)).toBeVisible();
      await page.waitForTimeout(500);
      const open = () => page.evaluate(() => (history.state as { dlg?: number }).dlg ?? 0);
      expect(await open()).toBe(1);
      await page.goBack();
      await expect.poll(open).toBe(0);
      await expect(page.locator('dialog[open], .xp__logo')).toHaveCount(0);
      await page.waitForTimeout(100);
    }
  }
});

test('el resumen del día, con la app abierta, no cierra nada ni gasta un «Atrás»', async ({ page }) => {
  await mockServer(page);
  await page.goto('/cartera');
  await page.getByRole('button', { name: 'Ajustes' }).first().click();
  await expect(page.locator('dialog.dialog--settings')).toBeVisible();
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => history.length);
  await tap(page, '/');
  await page.waitForTimeout(400);
  await expect(page.locator('dialog.dialog--settings')).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(before);
});

test('sin sesión, un valor sin lista también espera a entrar', async ({ page }) => {
  await page.route('**/api/**', (route) => (route.request().url().endsWith('/api/auth/config')
    ? route.fulfill({ json: { googleClientId: null, registrationEnabled: true } })
    : route.fulfill({ status: 401, json: {} })));
  await page.goto('/?valor=AAPL');
  await expect(page).toHaveURL(/\/login\?next=%2F%3Fvalor%3DAAPL$/);
});

test('en el historial de avisos se toca la fila entera y va por días', async ({ page, isMobile }) => {
  await page.goto('/demo/lista/4');
  await expect(page.locator('tr.row').first()).toBeVisible();
  if (isMobile) await page.locator('.bottombar button').nth(4).click();
  else await page.getByRole('button', { name: /^Avisos/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Avisos' });
  await expect(dialog.getByRole('heading', { name: 'Ayer' })).toBeVisible();
  const row = dialog.locator('button.alert-row', { hasText: 'Repsol' }).first();
  const box = (await row.boundingBox())!;
  await row.click({ position: { x: box.width - 20, y: box.height - 8 } });
  await expect(dialog).toHaveCount(0);
  await expect(sheet(page, 'Repsol')).toBeVisible();
});

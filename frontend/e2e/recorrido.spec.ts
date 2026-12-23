/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { mockServer, SETTINGS, TODAY, type Op } from './mockServer';

/* Defectos vistos al recorrer la app entera (ronda 21). */
const YEAR = TODAY.slice(0, 4);
const LAST = String(Number(YEAR) - 1);
const op = (o: Partial<Op>): Op => ({
  id: 1, version: 0, date: `${LAST}-01-10`, ticker: 'SAN', type: 'buy', shares: 10, price: 4, fees: 0, fxRate: 1, amountEur: 40, withholdingEs: null,
  withholdingForeign: null, needsReview: false, source: 'manual', broker: null, notes: null, ...o,
});

test('Renta: el total de retenciones de los cobros no suma la de los reembolsos de fondos', async ({ page }) => {
  const s = await mockServer(page);
  s.ops.push(
    op({ ticker: 'FONDO', shares: 100, price: 100, amountEur: 10_000 }),
    op({ id: 2, ticker: 'FONDO', type: 'sell', date: TODAY, shares: 100, price: 150, amountEur: 15_000, withholdingEs: 950 }),
    op({ id: 3 }),
    op({ id: 4, type: 'dividend', date: TODAY, shares: null, price: null, amountEur: 500, withholdingEs: 95 }),
  );
  await page.goto('/cartera/renta');
  const block = page.locator('.renta-block', { hasText: 'Dividendos y primas' });
  await expect(block).toContainText('95,00');
  await expect(block).not.toContainText('1.045,00');
});

test('Dividendos: sin previsión se sigue viendo lo cobrado, y no dice que nadie haya repartido', async ({ page }) => {
  const s = await mockServer(page);
  const paid = new Date(Date.parse(TODAY) - 60 * 86_400_000).toISOString().slice(0, 10);
  s.ops.push(op({}), op({ id: 2, type: 'dividend', date: paid, shares: null, price: null, amountEur: 500 }));
  s.intercept = async (route, path) => {
    if (path !== '/api/portfolio/dividends') return false;
    await route.fulfill({ json: { SAN: { dividends: [], stale: false } } });
    return true;
  };
  await page.goto('/cartera/dividendos');
  await expect(page.getByText('No hay dividendos previstos.')).toBeVisible();
  await expect(page.locator('.dividends')).toContainText('500,00');
  await expect(page.getByText('Ninguno de los valores')).toHaveCount(0);
});

test('los meses de Dividendos no se montan con letra grande ni en pantallas estrechas', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'solo en el móvil');
  for (const [width, font] of [[390, 'large'], [390, 'xlarge'], [320, 'normal']] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/demo/cartera/dividendos');
    const months = page.locator('.dividend-months button');
    await expect(months).toHaveCount(13);
    await page.evaluate((f) => { document.documentElement.dataset.font = f; }, font);
    const wide = await months.evaluateAll((all) => all.filter((b) => Array.from(b.children).some((c) => getComputedStyle(c).visibility !== 'hidden' && c.scrollWidth > b.clientWidth + 1)).length);
    expect(wide, `${width} ${font}`).toBe(0);
  }
});

test('con tres divisas, la cabecera deja sitio al nombre de la lista en tableta y portátil', async ({ page, isMobile }) => {
  test.skip(isMobile, 'el móvil no enseña las divisas');
  const s = await mockServer(page);
  const list = { id: 1, name: 'Mi lista', itemCount: 0 };
  const watchlist = { list, rows: [], fx: { USD: 1.09, GBP: 0.86, JPY: 171.2 }, settings: SETTINGS, generatedAt: new Date().toISOString() };
  s.intercept = async (route, path) => {
    if (path === '/api/bootstrap') { await route.fulfill({ json: { settings: SETTINGS, lists: [list], visited: [], touchedOrders: [], listId: 1, watchlist, portfolio: { operations: [], quotes: {}, fx: {}, fxStale: [], instruments: [], generatedAt: '' }, prefs: {} } }); return true; }
    if (path.endsWith('/watchlist')) { await route.fulfill({ json: watchlist }); return true; }
    return false;
  };
  await page.goto('/lista/1');
  const chips = page.locator('.topbar .chip:visible');
  const name = page.locator('.topbar .list-menu__name').first().or(page.locator('.topbar .tabs button').first()).first();
  for (const width of [1024, 1180, 1280, 1366]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(chips).toHaveCount(1);
    expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), String(width)).toBe(true);
    expect((await page.locator('.topbar').boundingBox())!.height).toBeLessThan(68);
  }
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect(chips).toHaveCount(3);
});

test('al editar los precios no sale solo el globo de «Guardar», y un doble clic en el lápiz no cierra la edición', async ({ page, isMobile }) => {
  test.skip(isMobile, 'globos y doble clic son del ratón');
  await page.goto('/demo/lista/4?valor=ITX.MC');
  const pencil = page.getByRole('button', { name: 'Editar precios, orden, objetivos y notas' });
  const box = (await pencil.boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  const save = page.locator('.sheet__save').first();
  await expect(save).toBeVisible();
  await page.waitForTimeout(900);
  await expect(save).toBeVisible();
  await expect(page.locator('.app-tip')).toBeHidden();
});

test('los desplegables de Ajustes no se salen con la letra más grande en la pantalla más estrecha', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'solo en el móvil');
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/demo/lista/4');
  await page.getByRole('button', { name: 'Ajustes' }).first().click();
  await page.getByRole('button', { name: 'Tema y tamaño' }).first().click();
  await page.evaluate(() => { document.documentElement.dataset.font = 'xlarge'; });
  const rights = await page.locator('dialog[open] select').evaluateAll((all) => all.map((e) => Math.round(e.getBoundingClientRect().right)));
  expect(rights.length).toBeGreaterThan(2);
  expect(Math.max(...rights)).toBeLessThanOrEqual(300);
});

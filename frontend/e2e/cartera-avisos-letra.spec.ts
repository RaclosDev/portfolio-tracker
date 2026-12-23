import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS } from './mockServer';

const op = (id: number, date: string, ticker: string, type: string, o: Record<string, unknown> = {}) =>
  ({ id, version: 0, date, ticker, type, shares: null, price: null, fees: 0, fxRate: 1, amountEur: 0, needsReview: false, source: 'manual', broker: 'ING', notes: null, ...o });
const OPS = [
  op(1, '2025-01-10', 'ITX', 'buy', { shares: 1000, price: 31, amountEur: 31000 }),
  op(2, '2025-02-10', 'ITX', 'split', { splitRatio: 2 }),
  op(3, '2025-01-10', 'FON', 'buy', { shares: 100, price: 10, amountEur: 1000 }),
  op(4, '2026-02-10', 'FON', 'sell', { shares: 10, price: 12, amountEur: 120 }),
  op(5, '2025-01-10', 'SIN', 'buy', { shares: 10, price: 5, amountEur: 50 }),
];
const INSTRUMENTS = [['ITX', 'ITX.MC', 'Industria Textil', 'STOCK'], ['FON', '0P00.F', 'Fondo Alfa', 'FUND'], ['SIN', 'SIN.MC', 'Sin Precio', 'STOCK']]
  .map(([ticker, symbol, name, kind]) => ({ ticker, symbol, name, kind, sector: null, currency: 'EUR', isin: null, notes: null }));

/** Una cartera con un split, un fondo, un valor sin precio y otro con la cotización caducada. */
async function open(page: Page, path: string, fontSize = 'normal') {
  const s = await mockServer(page);
  s.ops.push(...OPS as never[]);
  const settings = { ...SETTINGS, fontSize };
  const quote = (symbol: string, price: number, stale: boolean) => ({ symbol, price, currency: 'EUR', changePct: 0.01, quoteType: symbol === 'ITX.MC' ? 'EQUITY' : 'MUTUALFUND', stale, fetchedAt: new Date().toISOString() });
  const quotes = { 'ITX.MC': quote('ITX.MC', 9.123, true), '0P00.F': quote('0P00.F', 12, false) };
  const data = () => ({ ...portfolio(s), instruments: INSTRUMENTS, quotes });
  s.intercept = async (route, url) => {
    const list = { id: 1, name: 'Mi lista', itemCount: 0 };
    const json = url === '/api/settings' ? settings
      : url === '/api/portfolio' ? data()
        : url === '/api/portfolio/quotes' ? { quotes, fx: { EUR: 1 }, generatedAt: new Date().toISOString() }
          : url === '/api/portfolio/composition' ? {}
            : url === '/api/bootstrap' ? { settings, lists: [list], visited: [], touchedOrders: [], listId: 1, watchlist: { list, rows: [], fx: {}, settings, generatedAt: new Date().toISOString() }, portfolio: data(), prefs: {} }
              : null;
    if (json) await route.fulfill({ json });
    return !!json;
  };
  await page.goto(path);
}

test('con un precio caducado y otro sin cargar se dice cuántos, sin hablar de falta de conexión', async ({ page }) => {
  await open(page, '/cartera/abiertas');
  await expect(page.locator('tfoot')).toContainText('Total · 2 de 3 valores');
  await expect(page.locator('.updated')).toHaveText('1 precio sin actualizar');
  await expect(page.locator('.updated')).not.toHaveClass(/updated--stale/);
  await page.context().setOffline(true);
  await expect(page.locator('.updated--stale')).toContainText('Sin conexión');
  await page.context().setOffline(false);
  await open(page, '/cartera/exposicion');
  await expect(page.locator('.exposure__count')).toContainText('faltan precios de SIN');
});

test('la ficha dice «participaciones» en un fondo y la proporción de un split', async ({ page }) => {
  await open(page, '/cartera/abiertas');
  for (const [name, text] of [['Fondo Alfa', '10 participaciones'], ['Industria Textil', '×2']]) {
    await page.locator('tbody tr', { hasText: name }).first().click();
    await page.getByRole('tab', { name: /^Operaciones/ }).click();
    await expect(page.locator('.ticker-ops')).toContainText(text!);
    await page.keyboard.press('Escape');
    await expect(page.locator('.ticker-ops')).toHaveCount(0);
  }
});

for (const font of ['large', 'xlarge']) {
  test(`letra ${font} en una tableta: el nombre se lee en Registro y las tarjetas no se salen`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'anchos de tableta');
    await page.setViewportSize({ width: 768, height: 1000 });
    await open(page, '/cartera/registro', font);
    const row = page.locator('.registro-table tbody tr', { hasText: 'Split' });
    await expect(row).toContainText('Split / contrasplit ×2');
    await expect(row.getByText('10/02/25 · ING')).toBeVisible();
    for (const width of [701, 768, 820, 1000]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await row.locator('.col-instrument .stack').evaluate((e) => e.clientWidth)).toBeGreaterThan(80);
    }
    await page.goto('/cartera/abiertas');
    await page.locator('tbody tr', { hasText: 'Industria Textil' }).first().click();
    for (const width of [701, 768, 820, 1280]) {
      await page.setViewportSize({ width, height: 1000 });
      await expect.poll(() => page.locator('.sheet-kpi').evaluateAll((cards) => cards.filter((c) => {
        const range = document.createRange();
        range.selectNodeContents(c.querySelector('dd .num')!);
        return range.getBoundingClientRect().right > c.getBoundingClientRect().right;
      }).length), `${width} px`).toBe(0);
    }
  });
}

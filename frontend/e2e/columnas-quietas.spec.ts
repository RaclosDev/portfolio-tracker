/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { mockServer, portfolio, SETTINGS, type Op } from './mockServer';

/* Con los precios entrando en vivo, las columnas de «En cartera» no se mueven. */
test('las columnas de «En cartera» se quedan quietas al cambiar los precios', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'en el móvil ya van fijas por estilo');
  const s = await mockServer(page);
  for (const [i, ticker] of ['ALFA', 'BETA', 'GAMMA'].entries()) {
    s.ops.push({
      id: i + 1, version: 0, date: '2024-01-10', ticker, type: 'buy', shares: 100, price: 10, fees: 0, fxRate: 1, amountEur: 1000, withholdingEs: null,
      withholdingForeign: null, needsReview: false, source: 'manual', broker: null, notes: null,
    } as Op);
  }
  let tick = 0;
  const quotes = () => Object.fromEntries(['ALFA', 'BETA', 'GAMMA'].map((symbol, i) => {
    const price = [10.09, 9.4, 12.35, 9.99, 10.2][(tick + i) % 5]!;
    return [symbol, { symbol, name: symbol, price, previousClose: 10, change: price - 10, changePct: price / 10 - 1, currency: 'EUR', quoteType: 'EQUITY', marketState: 'REGULAR', fetchedAt: new Date().toISOString(), stale: false }];
  }));
  const view = () => { const p = portfolio(s); return { ...p, quotes: quotes(), instruments: p.instruments.map((i) => ({ ...i, symbol: i.ticker })) }; };
  s.intercept = async (route, path) => {
    const list = { id: 1, name: 'Mi lista', itemCount: 0 };
    const watchlist = { list, rows: [], fx: {}, settings: SETTINGS, generatedAt: new Date().toISOString() };
    if (path === '/api/portfolio/quotes') tick++;
    const answer = path === '/api/portfolio' ? view()
      : path === '/api/portfolio/quotes' ? { quotes: quotes(), fx: { EUR: 1 }, generatedAt: new Date().toISOString() }
      : path === '/api/bootstrap' ? { settings: SETTINGS, lists: [list], visited: [], touchedOrders: [], listId: 1, watchlist, portfolio: view(), prefs: {} } : null;
    if (!answer) return false;
    await route.fulfill({ json: answer });
    return true;
  };
  await page.goto('/cartera/abiertas');
  const heads = page.locator('.cartera-open > thead th');
  await expect(heads.first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const place = () => heads.evaluateAll((l) => l.map((h) => { const r = h.getBoundingClientRect(); return [Math.round(r.x * 10), Math.round(r.width * 10)]; }));
  const day = page.locator('[data-row-key="ALFA"] td.col-day');
  const before = await place();
  const seen = new Set([await day.innerText()]);
  while (seen.size < 4) {
    await expect.poll(async () => seen.has(await day.innerText()), { timeout: 15_000 }).toBe(false);
    seen.add(await day.innerText());
    expect(await place()).toEqual(before);
  }
});

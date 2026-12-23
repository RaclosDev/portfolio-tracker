/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { mockServer, portfolio, SETTINGS, type Op } from './mockServer';

/* Defectos vistos al recorrer la app entera (ronda 24). */
test('comprar desde Vigilar una empresa con las mismas letras que otra de la cartera no las mezcla', async ({ page }) => {
  const s = await mockServer(page);
  s.ops.push({
    id: 1, version: 0, date: '2025-01-10', ticker: 'IAG', type: 'buy', shares: 100, price: 4, fees: 0, fxRate: 1, amountEur: 400, withholdingEs: null,
    withholdingForeign: null, needsReview: false, source: 'manual', broker: null, notes: null,
  } as Op);
  const view = () => {
    const p = portfolio(s);
    return { ...p, instruments: p.instruments.map((i) => ({ ...i, symbol: 'IAG.MC', name: 'International Airlines Group', isin: 'ES0177542018' })) };
  };
  const item = {
    id: 9, listId: 1, position: 0, version: 0, symbol: 'IAG', ticker: null, isin: 'CA4509131088', name: 'IAMGOLD', buyPrices: [80], sellPrices: [], brokerTarget: null,
    brokerName: null, investAmount: null, sharesOverride: null, notes: null, muted: false, orderActive: false, orderPrice: null, orderUntil: null, sellOrderActive: false,
    sellOrderPrice: null, sellOrderUntil: null,
  };
  s.intercept = async (route, path) => {
    if (path === '/api/portfolio') { await route.fulfill({ json: view() }); return true; }
    const quote = { symbol: 'IAG', name: 'IAMGOLD', price: 79, currency: 'USD', quoteType: 'EQUITY' };
    if (path === '/api/market/quotes') { await route.fulfill({ json: [quote] }); return true; }
    if (path !== '/api/bootstrap' && !path.endsWith('/watchlist')) return false;
    const list = { id: 1, name: 'Mi lista', itemCount: 1 };
    const watchlist = { list, rows: [{ item, quote, metrics: { levels: [], sellLevels: [] } }], fx: { USD: 1.1 }, settings: SETTINGS, generatedAt: new Date().toISOString() };
    await route.fulfill({ json: path === '/api/bootstrap' ? { settings: SETTINGS, lists: [list], visited: [], touchedOrders: [], listId: 1, watchlist, portfolio: view(), prefs: {} } : watchlist });
    return true;
  };
  await page.goto('/lista/1?valor=IAG');
  await page.getByRole('button', { name: 'Compra', exact: true }).first().click();
  const dialog = page.locator('dialog[open]').last();
  await expect(dialog.getByRole('heading', { name: 'Nueva operación' })).toBeVisible();
  await dialog.locator('#op-shares').fill('10');
  await dialog.locator('#op-price').fill('79');
  await dialog.getByLabel(/^Cambio/).fill('1,1');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect.poll(() => s.calls.some((c) => c.method === 'POST' && c.path === '/api/operations')).toBe(true);
  const saved = s.calls.find((c) => c.method === 'POST' && c.path === '/api/operations')!.body as { operation: { ticker: string } };
  expect(saved.operation.ticker).toBe('IAG.US');
});

test('Escape cierra solo la ventana de arriba', async ({ page }) => {
  await mockServer(page);
  await page.goto('/cartera');
  await page.getByRole('button', { name: /Ajustes/ }).first().click();
  await page.locator('dialog[open]').getByRole('button', { name: /Tu cuenta|^Cuenta/ }).last().click();
  await page.getByRole('button', { name: 'Cambiar contraseña…' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Cambiar contraseña…' })).toBeVisible();
});

test('apuntar una venta simulada que ningún bróker cubre solo deja el bróker por elegir, y la comisión sin colas', async ({ page }) => {
  const s = await mockServer(page);
  const buy = (id: number, broker: string, shares: number) => ({
    id, version: 0, date: '2025-01-10', ticker: 'ALFA', type: 'buy', shares, price: 10, fees: 0, fxRate: 1, amountEur: shares * 10, withholdingEs: null,
    withholdingForeign: null, needsReview: false, source: 'manual', broker, notes: null,
  } as Op);
  s.ops.push(buy(1, 'ING', 60), buy(2, 'MyInvestor', 40));
  await page.goto('/cartera/abiertas');
  await page.locator('[data-row-key="ALFA"]').click({ position: { x: 60, y: 10 } });
  await page.getByRole('button', { name: /vendo/i }).first().click();
  const sim = page.locator('dialog[open]').last();
  await sim.locator('#sim-price').fill('12');
  await sim.getByLabel(/^Comisión/).fill('3,3');
  await sim.getByRole('button', { name: 'Apuntar esta venta' }).click();
  await expect(page.getByRole('heading', { name: 'Nueva operación' })).toBeVisible();
  await expect(page.getByLabel('Bróker')).toHaveValue('');
  await expect(page.locator('#op-shares')).toHaveValue('100');
  await expect(page.getByLabel(/^Comisiones/)).toHaveValue('3,3');
});

/** Dos valores con cotización, cada uno en su bróker. */
async function twoValues(page: Parameters<typeof mockServer>[0]) {
  const s = await mockServer(page);
  const buy = (id: number, ticker: string, broker: string) => ({
    id, version: 0, date: '2024-01-10', ticker, type: 'buy', shares: 100, price: 10, fees: 0, fxRate: 1, amountEur: 1000, withholdingEs: null,
    withholdingForeign: null, needsReview: false, source: 'manual', broker, notes: null,
  } as Op);
  s.ops.push(buy(1, 'ALFA', 'ING'), buy(2, 'BETA', 'DEGIRO'));
  const quotes = Object.fromEntries([['ALFA', 12.5], ['BETA', 210]].map(([symbol, price]) => [symbol, { symbol, name: symbol, price, previousClose: price, changePct: 0, currency: 'EUR', quoteType: 'EQUITY', stale: false }]));
  const view = () => {
    const p = portfolio(s);
    return { ...p, quotes, instruments: p.instruments.map((i) => ({ ...i, symbol: i.ticker, name: i.ticker === 'ALFA' ? 'Alfa' : 'Beta' })) };
  };
  s.intercept = async (route, path) => {
    const list = { id: 1, name: 'Mi lista', itemCount: 0 };
    const watchlist = { list, rows: [], fx: {}, settings: SETTINGS, generatedAt: new Date().toISOString() };
    const answer = path === '/api/portfolio' ? view()
      : path === '/api/portfolio/quotes' ? { quotes, fx: { EUR: 1 }, generatedAt: new Date().toISOString() }
      : path === '/api/market/quotes' ? new URL(route.request().url()).searchParams.get('symbols')!.split(',').flatMap((x) => quotes[x] ?? [])
      : path === '/api/bootstrap' ? { settings: SETTINGS, lists: [list], visited: [], touchedOrders: [], listId: 1, watchlist, portfolio: view(), prefs: {} } : null;
    if (!answer) return false;
    await route.fulfill({ json: answer });
    return true;
  };
  return s;
}

test('al cambiar de valor en una operación nueva, el precio y el bróker son los del nuevo', async ({ page, isMobile }) => {
  await twoValues(page);
  await page.goto('/cartera/registro');
  if (isMobile) await page.locator('.bottombar').getByRole('button', { name: 'Añadir' }).click();
  else await page.getByRole('button', { name: 'Añadir operación' }).first().click();
  const dialog = page.locator('dialog[open]').last();
  const pick = (name: string) => dialog.getByRole('button', { name: new RegExp(name) }).first().click();
  await pick('Alfa');
  await expect(dialog.locator('#op-price')).toHaveValue('12,50');
  await expect(dialog.locator('#op-broker')).toHaveValue('ING');
  await dialog.getByRole('button', { name: 'Cambiar' }).click();
  await pick('Beta');
  await expect(dialog.locator('#op-price')).toHaveValue('210,00');
  await expect(dialog.locator('#op-broker')).toHaveValue('DEGIRO');
  // Lo escrito a mano no se toca.
  await dialog.locator('#op-price').fill('200');
  await dialog.locator('#op-broker').fill('Otro');
  await dialog.getByRole('button', { name: 'Cambiar' }).click();
  await pick('Alfa');
  await expect(dialog.locator('#op-price')).toHaveValue('200');
  await expect(dialog.locator('#op-broker')).toHaveValue('Otro');
});

test('mientras se borra la cuenta, Escape no cierra la ventana como si se hubiera cancelado', async ({ page }) => {
  const s = await mockServer(page);
  let finish = () => {};
  s.intercept = async (route, path, method) => {
    if (path !== '/api/users/me/delete' && !(path === '/api/users/me' && method === 'DELETE')) return false;
    await new Promise<void>((done) => { finish = done; });
    await route.fulfill({ status: 500, json: {} });
    return true;
  };
  await page.goto('/cartera');
  await page.getByRole('button', { name: /Ajustes/ }).first().click();
  await page.locator('dialog[open]').getByRole('button', { name: /Tu cuenta|^Cuenta/ }).last().click();
  await page.getByRole('button', { name: /^Borrar cuenta/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Borrar la cuenta' });
  await dialog.locator('input[type="password"]').fill('la-de-siempre-larga');
  await dialog.getByRole('button', { name: 'Borrar definitivamente' }).click();
  await expect(dialog.getByRole('button', { name: 'Borrando…' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  finish();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Borrar definitivamente' })).toBeEnabled();
});

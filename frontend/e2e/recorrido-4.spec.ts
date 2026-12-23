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

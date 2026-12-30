import { expect, test, type Page } from '@playwright/test';
import { mockServer, SETTINGS } from './mockServer';

/* La ficha abierta no se cierra sola: ni al dejar de cumplir el filtro, ni al vender todo lo que queda. */

async function vigilar(page: Page) {
  const s = await mockServer(page);
  const quote = { symbol: 'SAN.MC', name: 'Banco Santander', price: 10, changePct: 0.012, currency: 'EUR', quoteType: 'EQUITY', marketState: 'REGULAR', priceTime: undefined as string | undefined, fetchedAt: new Date().toISOString(), stale: false };
  const item = { id: 7, listId: 1, symbol: 'SAN.MC', ticker: null, isin: null, name: 'Banco Santander', buyPrices: [10.5], brokerTarget: null, brokerName: null, investAmount: null, sharesOverride: null, orderActive: false, orderPrice: null, orderUntil: null, sellPrices: [], sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null, notes: null, mutedUntil: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
  const view = () => {
    const price = item.buyPrices[0]!;
    const status = quote.price <= price ? 'reached' : 'veryNear';
    return {
      list: { id: 1, name: 'Mi lista', itemCount: 1 }, fx: { EUR: 1 }, settings: SETTINGS, generatedAt: new Date().toISOString(),
      rows: [{ item, quote, targets: null, metrics: {
        levels: [{ price, distancePct: price / quote.price - 1, status }], status, nearestDistancePct: status === 'reached' ? 0 : price / quote.price - 1, fxRate: 1, investAmount: 2500, sharesCalc: 238, shares: 239, entryPrice: price, netNative: 2509, netBase: 2509, diffBase: 0,
        upsideBrokerPct: null, upsideConsensusPct: null, orderDaysLeft: null, orderExpired: false, sellLevels: [], sellStatus: 'unknown', sellNearestDistancePct: null, sellOrderDaysLeft: null, sellOrderExpired: false } }],
    };
  };
  s.intercept = async (route, path, method) => {
    const json = async (data: unknown) => { await route.fulfill({ json: data }); return true; };
    if (path === '/api/bootstrap') { await route.fulfill({ status: 500, json: {} }); return true; }
    if (path === '/api/lists/1/watchlist') return json(view());
    if (path === '/api/items') return json([item]);
    if (path === '/api/items/7' && method === 'PATCH') { Object.assign(item, route.request().postDataJSON()); return json(item); }
    if (path === '/api/market/search') return json([{ symbol: 'SAN.MC', name: 'Banco Santander', exchange: 'BME', type: 'EQUITY', isin: null }]);
    return false;
  };
  await page.addInitScript(() => localStorage.setItem('watchlist.filtros.1', JSON.stringify({ status: 'reached' })));
  return { item, quote };
}
const ficha = (page: Page) => page.locator('.xp');

test('con un filtro puesto, la ficha sigue abierta y con lo escrito aunque el precio cambie de tramo', async ({ page }) => {
  const { item, quote } = await vigilar(page);
  await page.goto('/lista/1');
  await page.locator('tr.row .name-btn').click();
  await ficha(page).getByRole('button', { name: /^Editar precios/ }).click();
  await ficha(page).locator('[data-field=l0]').fill('9,8');
  await ficha(page).locator('[data-field=notes]').fill('Esperar a resultados');
  quote.price = 10.6;
  // Con el mercado abierto los precios se piden cada pocos segundos.
  for (let i = 0; i < 2; i++) await page.waitForResponse((r) => r.url().includes('/lists/1/watchlist') && r.ok());
  await page.waitForTimeout(300);
  await expect(ficha(page).locator('[data-field=notes]')).toHaveValue('Esperar a resultados');
  // Guardar un precio que la saca del filtro tampoco la cierra.
  await ficha(page).locator('.sheet__save:visible, .sheet__bottom-actions .btn--primary:visible').first().click();
  await expect(ficha(page).locator('.sheet--editing')).toHaveCount(0);
  await expect.poll(() => item.buyPrices).toEqual([9.8]);
  await expect(ficha(page)).toContainText('Esperar a resultados');
  // Al cerrarla sí se va de la lista.
  await ficha(page).getByRole('button', { name: 'Cerrar el detalle' }).click();
  await expect(page.locator('tr.row')).toHaveCount(0);
  await expect(page.getByText('Ningún valor con estos filtros')).toBeVisible();
});

test('la cabecera del móvil no llama «hoy» a la variación de otro día', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'en escritorio la variación va en la fila');
  const { quote } = await vigilar(page);
  quote.priceTime = '2026-01-02T16:35:00Z';
  await page.goto('/lista/1');
  await page.locator('tr.row .name-btn').click();
  await expect(page.locator('.xp__quote .delta')).toHaveText('+1,20 % el 02/01');
  await page.getByRole('button', { name: 'Cerrar el detalle' }).click();
  quote.priceTime = new Date().toISOString();
  await page.reload();
  await page.locator('tr.row .name-btn').click();
  await expect(page.locator('.xp__quote .delta')).toHaveText('+1,20 % hoy');
});

test('al elegir un valor que ya está en la lista, el motivo se lee a la primera', async ({ page, isMobile }) => {
  await vigilar(page);
  await page.goto('/lista/1');
  if (isMobile) await page.locator('.bottombar').getByRole('button', { name: 'Añadir' }).click();
  else await page.getByRole('button', { name: 'Añadir valor' }).click();
  await page.locator('#symbol').fill('santander');
  await page.getByRole('option').first().click();
  await expect(page.getByText('Banco Santander ya está en esta lista.')).toBeVisible();
  await expect(page.getByRole('option')).toHaveCount(0);
});

test('en Cartera, la ficha abierta sigue a su valor al vender todo y al deshacerlo, y aguanta la búsqueda', async ({ page, isMobile }) => {
  const s = await mockServer(page);
  const buy = (id: number, ticker: string) => ({ id, version: 0, date: '2025-01-10', ticker, type: 'buy', shares: 10, price: 4, fees: 0, fxRate: 1, amountEur: 40, needsReview: false, source: 'manual', broker: null, notes: null });
  s.ops.push(buy(1, 'SAN'), buy(2, 'BBVA'));
  await page.goto('/cartera/abiertas');
  await page.locator('[data-row-key="SAN"] .name-btn').click();
  const open = page.locator('.xp--cartera');
  await open.getByRole('button', { name: 'Venta', exact: true }).click();
  const sale = page.getByRole('dialog', { name: 'Nueva operación' });
  await expect(sale.locator('#op-shares')).toHaveValue('10');
  await sale.locator('#op-price').fill('5');
  await sale.getByLabel('Guardar sin precio actualizado').check();
  await sale.getByRole('button', { name: 'Guardar' }).click();
  await expect(sale).toHaveCount(0);
  await expect(page).toHaveURL(/\/cartera\/cerradas$/);
  await expect(open).toHaveCount(1);
  await page.locator('.toast').getByRole('button', { name: 'Deshacer' }).click();
  await expect(page).toHaveURL(/\/cartera\/abiertas$/);
  await expect(open).toHaveCount(1);
  if (isMobile) {
    await page.goBack(); // cierra la ficha, no sale de la cartera
    await expect(open).toHaveCount(0);
    await expect(page).toHaveURL(/\/cartera\/abiertas$/);
    return;
  }
  // Una búsqueda que no la encuentra no la cierra, ni cuenta en otra pestaña; pasar de pestaña a mano no rebota.
  await page.locator('.cartera .search').fill('bbva');
  await expect(page.locator('[data-row-key="BBVA"]')).toBeVisible();
  await expect(open).toHaveCount(1);
  await page.getByRole('button', { name: 'Cerrar el detalle' }).click();
  await expect(page.locator('[data-row-key="SAN"]')).toHaveCount(0);
  await page.locator('.cartera .search').fill('');
  await page.locator('[data-row-key="SAN"] .name-btn').click();
  await page.getByRole('tab', { name: /^Cerradas/ }).click();
  await expect(page).toHaveURL(/\/cartera\/cerradas$/);
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/cartera\/cerradas$/);
});

import { expect, test } from '@playwright/test';
import { mockServer } from './mockServer';

test('«Repetir» abre una operación nueva con lo mismo, la fecha de hoy y sin tocar la guardada', async ({ page }) => {
  await page.goto('/demo/cartera/registro');
  await expect(page.locator('.registro-table .logo').first()).toBeVisible();
  const buy = page.locator('.registro-table tr.row', { hasText: 'Compra' });
  const rows = await page.locator('.registro-table tr.row').count();
  await buy.first().locator('.name-btn').click();
  await expect(page.getByRole('heading', { name: 'Editar operación' })).toBeVisible();
  const shares = await page.locator('#op-shares').inputValue();
  const oldDate = await page.locator('#op-date').textContent();
  const broker = await page.locator('#op-broker').inputValue();
  // Con algo cambiado, pregunta; y la copia sale de la guardada.
  await page.locator('#op-shares').fill('999');
  await page.getByRole('button', { name: 'Repetir' }).click();
  await page.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(page.locator('#op-shares')).toHaveValue('999');
  await page.getByRole('button', { name: 'Repetir' }).click();
  await page.getByRole('button', { name: 'Descartar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Nueva operación' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Borrar' })).toHaveCount(0);
  await expect(page.locator('#op-shares')).toHaveValue(shares);
  await expect(page.locator('#op-shares')).toBeFocused();
  await expect(page.locator('#op-broker')).toHaveValue(broker);
  await expect(page.locator('#op-date')).not.toHaveText(oldDate!);
  await expect(page.locator('#op-price')).not.toHaveValue('');
  await page.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.locator('.dialog', { hasText: 'Nueva operación' })).toHaveCount(0);
  await expect(page.locator('.registro-table tr.row')).toHaveCount(rows + 1);
});

test('repetir un dividendo deja el importe por escribir, no lo guarda vacío y al cerrar vuelve el foco', async ({ page }) => {
  await page.goto('/demo/cartera/registro');
  const row = page.locator('.registro-table tr.row', { hasText: 'Dividendo' }).first().locator('.name-btn');
  await row.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Repetir' }).click();
  await expect(page.getByRole('heading', { name: 'Nueva operación' })).toBeVisible();
  await expect(page.locator(':is(#op-gross, #op-amount)').first()).toHaveValue('');
  await expect(page.locator('#op-gross')).toBeFocused();
  await page.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('Indica el importe.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(row).toBeFocused();
});

test('la Renta enseña en diciembre el año en curso y lo que está en pérdidas, que abre su ficha', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-23T10:00:00Z'));
  const s = await mockServer(page);
  const op = (id: number, ticker: string, type: string, date: string, price: number, shares = 10) => ({ id, version: 0, ticker, type, date, shares, price, amountEur: shares * price, currency: 'EUR', fees: 0, taxes: 0 });
  const names = { SAN: 'Banco Santander', TEF: 'Telefónica', REP: 'Repsol' };
  const now = { SAN: 3, TEF: 4, REP: null };
  const quotes = Object.fromEntries(Object.entries(now).filter(([, p]) => p != null).map(([t, p]) => [`${t}.MC`, {
    symbol: `${t}.MC`, name: names[t as 'SAN'], currency: 'EUR', price: p, changePct: 0, previousClose: p, low52: null, high52: null, quoteType: 'EQUITY', exchange: 'BME', isin: null,
    fetchedAt: '2026-12-23T10:00:00Z', marketTime: '2026-12-23T10:00:00Z', stale: false, source: 'x' }]));
  const portfolio = {
    // SAN pierde 20 €; TEF gana, con una venta este año; REP no tiene precio: ni gana ni pierde.
    operations: [op(1, 'SAN', 'buy', '2025-01-08', 5), op(2, 'TEF', 'buy', '2025-01-08', 2, 20), op(3, 'TEF', 'sell', '2026-03-05', 4), op(4, 'REP', 'buy', '2025-01-08', 9)],
    quotes, fx: { EUR: 1 }, fxStale: [], generatedAt: '2026-12-23T10:00:00Z',
    instruments: Object.entries(names).map(([ticker, name]) => ({ ticker, symbol: `${ticker}.MC`, name, sector: null, currency: 'EUR', isin: null, notes: null, kind: 'EQUITY' })),
  };
  s.intercept = async (route, path) => {
    if (path === '/api/portfolio/history') { await route.fulfill({ json: { points: [], missing: [], stale: false } }); return true; }
    if (path === '/api/portfolio') { await route.fulfill({ json: portfolio }); return true; }
    if (path === '/api/portfolio/quotes') { await route.fulfill({ json: { quotes, fx: { EUR: 1 }, generatedAt: '2026-12-23T10:00:00Z' } }); return true; }
    if (path === '/api/bootstrap') { await route.fulfill({ status: 503, json: {} }); return true; }
    return false;
  };
  await page.goto('/cartera/renta');
  await expect(page.locator('.renta-hero')).toContainText('Renta 2026 (en curso)');
  const rows = page.getByRole('region', { name: 'En pérdidas ahora' }).locator('.dividend-row');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Banco Santander');
  await expect(rows).toContainText('-20,00');
  await rows.click();
  await expect(page.locator('.row-expand .xp h2').first()).toHaveText('Detalle de Banco Santander');
});

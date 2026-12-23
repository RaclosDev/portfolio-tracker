/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { mockServer, portfolio, SETTINGS, type Op } from './mockServer';

/* Defectos vistos al recorrer la app entera (ronda 23). */
const op = (o: Partial<Op>): Op => ({
  id: 1, version: 0, date: '2025-01-10', ticker: 'ALFA', type: 'buy', shares: 100, price: 10, fees: 0, fxRate: 1, amountEur: 1000, withholdingEs: null,
  withholdingForeign: null, needsReview: false, source: 'manual', broker: null, notes: null, ...o,
});

test('buscar en Cartera no cambia la posición de un fondo recibido por traspaso', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'el buscador del móvil abre otro panel; el cálculo es el mismo');
  const s = await mockServer(page);
  s.ops.push(op({}), op({ id: 2, date: '2025-03-01', type: 'transfer_out', price: 12, amountEur: 1200, transferRef: 'T1' }),
    op({ id: 3, date: '2025-03-03', ticker: 'BETA', type: 'transfer_in', shares: 60, price: 20, amountEur: 1200, transferRef: 'T1' }));
  const view = () => {
    const p = portfolio(s);
    const quote = { symbol: 'BETA', name: 'Beta', price: 25, previousClose: 25, change: 0, changePct: 0, currency: 'EUR', quoteType: 'MUTUALFUND', stale: false };
    return { ...p, instruments: p.instruments.map((i) => ({ ...i, kind: 'FUND', symbol: i.ticker })), quotes: { BETA: quote } };
  };
  s.intercept = async (route, path) => {
    if (path === '/api/bootstrap') {
      await route.fulfill({ json: { settings: SETTINGS, lists: [], visited: [], touchedOrders: [], listId: null, watchlist: null, portfolio: view(), prefs: {} } });
      return true;
    }
    if (path === '/api/portfolio/quotes') {
      const { quotes, fx, generatedAt } = view();
      await route.fulfill({ json: { quotes, fx, generatedAt } });
      return true;
    }
    if (path !== '/api/portfolio') return false;
    await route.fulfill({ json: view() });
    return true;
  };
  await page.goto('/cartera/abiertas');
  const row = page.locator('[data-row-key="BETA"]');
  await expect(row).toContainText('1.500,00');
  const before = await row.innerText();
  await page.getByRole('searchbox').fill('beta');
  await expect(page.locator('.pf-total, tfoot').first()).toContainText('1 valor');
  expect(await row.innerText()).toBe(before);
});

test('restaurar una copia con Ajustes abierto deja el formulario con lo restaurado', async ({ page }) => {
  const s = await mockServer(page);
  let settings = { ...SETTINGS };
  s.intercept = async (route, path, method) => {
    if (path === '/api/backup' && method === 'POST') {
      settings = { ...settings, defaultInvest: 9999 };
      await route.fulfill({ json: { lists: 1, items: 1, operations: 0, savedTo: null } });
      return true;
    }
    if (path !== '/api/settings') return false;
    await route.fulfill({ json: settings });
    return true;
  };
  await page.goto('/cartera');
  await page.getByRole('button', { name: /Ajustes/ }).first().click();
  await page.getByRole('button', { name: 'Copias y Excel' }).click();
  await page.locator('input[type=file][accept*="json"]').setInputFiles({ name: 'copia.json', mimeType: 'application/json', buffer: Buffer.from('{"version":2,"lists":[]}') });
  await page.getByRole('button', { name: 'Importar y reemplazar' }).click();
  await expect(page.getByText('Importada 1 lista con 1 valor.')).toBeVisible();
  const back = page.getByRole('button', { name: /Volver|Atrás/ });
  if (await back.first().isVisible()) await back.first().click();
  await page.getByRole('button', { name: 'General' }).click();
  await expect(page.getByLabel('Importe por defecto')).toHaveValue('9999');
});

test('el límite escrito de un estado se respeta y aparta a los demás', async ({ page }) => {
  await mockServer(page);
  await page.goto('/cartera');
  await page.getByRole('button', { name: /Ajustes/ }).first().click();
  await page.getByRole('button', { name: 'Estados y umbrales' }).click();
  const type = async (name: string, value: string) => {
    const field = page.getByLabel(`Hasta qué % es «${name}»`);
    await field.fill(value);
    await field.press('Enter');
  };
  await type('Lejos', '50');
  await type('Muy cerca', '12');
  for (const [name, value] of [['Muy cerca', '12'], ['Cerca', '12'], ['Lejos', '50']] as const) await expect(page.getByLabel(`Hasta qué % es «${name}»`)).toHaveValue(value);
});

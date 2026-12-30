import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS } from './mockServer';

/* Con «Efectivo» o «Pesos objetivo» abiertos sobre la copia guardada llega lo cambiado en otro dispositivo. */
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const buy = (id: number) => ({
  id, date: today, ticker: 'AAA', type: 'buy', shares: 10, price: 5, fees: 0, fxRate: 1, amountEur: 50, withholdingEs: null, withholdingForeign: null,
  splitRatio: null, broker: 'ING', notes: null, needsReview: false, source: 'manual', sourceRef: null, lotRef: null, dayOrder: null, version: 0,
});
const weight = (name: string, w: number) => ({ ticker: name, name, weight: w });

async function start(page: Page) {
  const account = { prefs: {
    'cartera.tarjetas': { wealth: true, targets: true },
    'cartera.efectivo': { ING: { eur: 1000, date: today, lastOpId: 1 }, IBKR: { eur: 50, date: today, lastOpId: 1 } },
    'cartera.objetivos': [weight('Oro', 0.1), weight('Plata', 0.1)],
  } as Record<string, unknown> };
  let hold = Promise.resolve();
  let release = () => {};
  const s = await mockServer(page);
  s.ops.push(buy(1) as never);
  s.intercept = async (route, path, method) => {
    if (path === '/api/bootstrap') {
      await hold;
      const list = { id: 1, name: 'Mi lista', itemCount: 0 };
      await route.fulfill({ json: { settings: SETTINGS, lists: [list], visited: [], touchedOrders: [], listId: 1,
        watchlist: { list, rows: [], fx: {}, settings: SETTINGS, generatedAt: new Date().toISOString() }, portfolio: portfolio(s), prefs: account.prefs } });
      return true;
    }
    if (path !== '/api/prefs') return false;
    if (method === 'PATCH') Object.assign(account.prefs, route.request().postDataJSON());
    await route.fulfill({ json: account.prefs });
    return true;
  };
  await page.goto('/cartera');
  await expect(page.getByRole('button', { name: 'Editar efectivo' })).toBeVisible();
  await expect.poll(() => page.evaluate("(localStorage.getItem('watchlist.primeraPantalla') ?? '').includes('Plata')")).toBe(true);
  hold = new Promise((done) => { release = done; });
  await page.reload();
  return { account, s, release: () => release() };
}

test('guardar el efectivo de un bróker no toca el de otro, y la compra llegada mientras tanto cuenta', async ({ page }) => {
  const { account, s, release } = await start(page);
  await page.getByRole('button', { name: 'Editar efectivo' }).click();
  const dialog = page.getByRole('dialog', { name: 'Efectivo por bróker' });
  await dialog.getByLabel('Efectivo en ING (€)').fill('1500');
  account.prefs['cartera.efectivo'] = { ING: { eur: 1000, date: today, lastOpId: 1 }, IBKR: { eur: 8000, date: today, lastOpId: 1 } };
  s.ops.push(buy(2) as never);
  release();
  await expect(page.locator('.portfolio-wealth')).toContainText('8.000');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog).toHaveCount(0);
  expect(account.prefs['cartera.efectivo']).toEqual({ ING: { eur: 1500, date: today, lastOpId: 1 }, IBKR: { eur: 8000, date: today, lastOpId: 1 } });
  await expect(page.locator('.portfolio-wealth')).toContainText('1.450');
});

test('con una copia restaurada en otro dispositivo, el efectivo no vuelve a contar lo que ya contaba', async ({ page }) => {
  const { account, s, release } = await start(page);
  release();
  await page.waitForLoadState('networkidle');
  const wealth = page.locator('.portfolio-wealth');
  await expect(wealth).toContainText('1.000');
  // Los pesos se abren con lo de antes; el efectivo, también.
  await page.getByRole('button', { name: 'Editar efectivo' }).click();
  const dialog = page.getByRole('dialog', { name: 'Efectivo por bróker' });
  await dialog.getByLabel('Efectivo en IBKR (€)').fill('60');
  s.ops.splice(0, 1, buy(1001) as never);
  const restored = { ING: { eur: 1000, date: today, lastOpId: 0, included: [1001] }, IBKR: { eur: 50, date: today, lastOpId: 0 } };
  account.prefs['cartera.efectivo'] = restored;
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog).toHaveCount(0);
  expect((account.prefs['cartera.efectivo'] as typeof restored).ING).toEqual(restored.ING);
  await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))");
  await page.reload();
  await expect(wealth).toContainText('1.000');
});

test('guardar un peso no deshace los demás; si juntos pasan del 100 %, se enseñan antes de guardar', async ({ page }) => {
  const { account, release } = await start(page);
  const card = page.getByRole('region', { name: 'Pesos objetivo' });
  await card.getByRole('button', { name: 'Editar' }).click();
  const dialog = page.getByRole('dialog', { name: 'Pesos objetivo' });
  await dialog.getByLabel('Objetivo de Oro (%)').fill('70');
  account.prefs['cartera.objetivos'] = [weight('Oro', 0.1), weight('Plata', 0.2), weight('Cobre', 0.3)];
  // Con el efectivo se ve cuándo ha llegado.
  account.prefs['cartera.efectivo'] = { IBKR: { eur: 8000, date: today, lastOpId: 1 } };
  release();
  await expect(page.locator('.portfolio-wealth')).toContainText('8.000');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog.getByText('no pueden pasar del 100 %')).toBeVisible();
  await expect(dialog.getByLabel('Objetivo de Cobre (%)')).toHaveValue('30');
  await dialog.getByLabel('Objetivo de Oro (%)').fill('40');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog).toHaveCount(0);
  expect(account.prefs['cartera.objetivos']).toEqual([weight('Oro', 0.4), weight('Plata', 0.2), weight('Cobre', 0.3)]);
});

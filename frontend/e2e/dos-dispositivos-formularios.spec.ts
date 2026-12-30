import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS } from './mockServer';

/* Dos personas con la misma cuenta: guardar un campo no deshace los que ha cambiado la otra. */
const stored = { ticker: 'ALFA', symbol: 'ALFA.MC', name: 'Alfa', sector: 'Moda', currency: 'EUR', isin: null, notes: 'vieja', kind: null as string | null };

async function start(page: Page) {
  const s = await mockServer(page);
  s.ops.push({ id: 1, version: 0, date: '2025-01-10', ticker: 'ALFA', type: 'buy', shares: 100, price: 10, fees: 0, fxRate: 1, amountEur: 1000, withholdingEs: null,
    withholdingForeign: null, needsReview: false, source: 'manual', broker: 'DEGIRO', notes: null, dayOrder: null, transferRef: null });
  const inst = { ...stored };
  const sent: Record<string, unknown>[] = [];
  const view = () => ({ ...portfolio(s), instruments: [{ ...inst }] });
  s.intercept = async (route, path, method) => {
    const body = route.request().postData() ? route.request().postDataJSON() : null;
    if (path === '/api/bootstrap') await route.fulfill({ status: 500, json: {} });
    else if (path === '/api/portfolio') await route.fulfill({ json: view() });
    else if (path === '/api/instruments/ALFA' && method === 'PUT') { sent.push(body); await route.fulfill({ json: Object.assign(inst, body) }); }
    else if (path === '/api/operations/1' && method === 'PUT') { sent.push(body.instrument); Object.assign(inst, body.instrument); return false; }
    else return false;
    return true;
  };
  return { inst, sent };
}
/** Volver a la app un rato después: se piden los datos. */
const comeBack = async (page: Page) => {
  const asked = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/portfolio');
  await page.evaluate(() => {
    const now = Date.now;
    const see = (v: string) => { Object.defineProperty(document, 'visibilityState', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); };
    see('hidden');
    Date.now = () => now() + 3_600_000;
    see('visible');
  });
  await asked;
};

for (const seen of [true, false]) test(`«Datos» del valor: guardar el nombre respeta las notas y el sector de la otra persona${seen ? ', que se ven al volver' : ' sin haberlos visto'}`, async ({ page }) => {
  const { inst, sent } = await start(page);
  await page.goto('/cartera/abiertas');
  await page.locator('tr.row .name-btn').click();
  const ficha = page.locator('.xp--cartera');
  await ficha.getByRole('tab', { name: 'Datos' }).click();
  await expect(ficha.getByLabel('Notas', { exact: true })).toHaveValue('vieja');
  await ficha.getByLabel('Nombre', { exact: true }).fill('Alfa SA');
  Object.assign(inst, { sector: 'Consumo', notes: 'comprar en marzo' });
  if (seen) {
    await comeBack(page);
    await expect(ficha.getByLabel('Notas', { exact: true })).toHaveValue('comprar en marzo');
    await expect(ficha.getByLabel('Sector', { exact: true })).toHaveValue('Consumo');
    await expect(ficha.getByLabel('Nombre', { exact: true })).toHaveValue('Alfa SA');
  }
  await ficha.getByRole('button', { name: 'Guardar datos' }).click();
  await expect(ficha.getByText('Guardado.')).toBeVisible();
  expect(sent).toEqual([{ name: 'Alfa SA' }]);
  expect(inst).toMatchObject({ name: 'Alfa SA', sector: 'Consumo', notes: 'comprar en marzo' });
  await expect(ficha.getByLabel('Notas', { exact: true })).toHaveValue('comprar en marzo');
  // Guardado: salir no pregunta.
  await ficha.getByRole('tab', { name: /^Lotes/ }).click();
  await expect(ficha.locator('[id^="tk-notes"]')).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: '¿Descartar los cambios?' })).toHaveCount(0);
});

test('corregir una operación no deshace el nombre que la otra persona ha puesto al valor', async ({ page }) => {
  const { inst, sent } = await start(page);
  await page.goto('/cartera/registro');
  await page.getByRole('button', { name: /^Editar ALFA/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Editar operación' });
  await dialog.getByLabel('Acciones', { exact: true }).fill('90');
  Object.assign(inst, { name: 'Alfa Renovables', symbol: 'ALFR.MC' });
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([{}]);
  expect(inst).toMatchObject({ name: 'Alfa Renovables', symbol: 'ALFR.MC' });
});

test('cambiar la nota de un aviso no deshace el precio que ha puesto la otra persona', async ({ page }) => {
  const s = await mockServer(page);
  const saved: Record<string, unknown> = { id: 'a1', symbol: 'SAN.MC', name: 'Banco Santander', op: 'above', price: 12, note: null, createdAt: '2026-01-01T00:00:00Z' };
  s.intercept = async (route, path, method) => {
    if (path === '/api/bootstrap') { await route.fulfill({ status: 500, json: {} }); return true; }
    if (path === '/api/settings/price-alerts/a1' && method === 'PUT') Object.assign(saved, route.request().postDataJSON());
    else if (path !== '/api/settings') return false;
    await route.fulfill({ json: { ...SETTINGS, priceAlerts: [{ ...saved }] } });
    return true;
  };
  await page.goto('/lista/1');
  await page.getByRole('button', { name: /^Avisos/ }).first().click();
  await page.getByRole('button', { name: /^Editar el aviso/ }).click();
  const edit = page.getByRole('dialog', { name: /^Editar aviso/ });
  await edit.locator('#price-alert-note').fill('vender la mitad');
  saved.price = 14;
  await edit.getByRole('button', { name: 'Guardar' }).click();
  await expect(edit).toHaveCount(0);
  expect(saved).toMatchObject({ op: 'above', price: 14, note: 'vender la mitad' });
  await expect(page.getByRole('dialog', { name: 'Avisos' })).toContainText('14,00');
});

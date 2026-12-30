import { expect, test, type Page } from '@playwright/test';
import { mockServer, type Op } from './mockServer';

const op = (id: number, ticker: string): Op => ({
  id, version: 0, date: '2025-01-10', ticker, type: 'buy', shares: 100, price: 10, fees: 0, fxRate: 1, amountEur: 1000, withholdingEs: null,
  withholdingForeign: null, needsReview: false, source: 'manual', broker: 'DEGIRO', notes: null, dayOrder: null, transferRef: null,
});
const NAMES = ['ALFA', 'BETA', 'GAMA', 'DELTA'];
/** Los controles a la vista a los que algún aviso les pisa un trozo. */
const covered = (page: Page) => page.evaluate(() => {
  const dialog = Array.from(document.querySelectorAll('dialog[open]')).pop()!;
  const body = dialog.querySelector('.dialog__body')!.getBoundingClientRect();
  const toasts = dialog.querySelector('.toasts')!.getBoundingClientRect();
  return Array.from(dialog.querySelectorAll('.dialog__header > *, .dialog__footer .btn, .dialog__body :is(button, input, select)')).filter((e) => {
    const r = e.getBoundingClientRect();
    if (!r.width || (e.closest('.dialog__body') && (r.top < body.top || r.bottom > body.bottom))) return false;
    return toasts.top < r.bottom && toasts.bottom > r.top && toasts.left < r.right && toasts.right > r.left;
  }).map((e) => e.textContent || e.id);
});

for (const height of [844, 460]) test(`con ${height} px de alto, los avisos no tapan nada del formulario y se pueden deshacer`, async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 390, height });
  const s = await mockServer(page);
  s.ops.push(...NAMES.map((t, i) => op(i + 1, t)));
  await page.goto('/cartera/registro');
  for (const name of NAMES.slice(0, 2)) {
    await page.locator('tr.row', { hasText: name }).locator('.name-btn').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Notas/).evaluate((e) => { e.closest('details')!.open = true; });
    await dialog.getByLabel(/^Notas/).fill('Revisada');
    if (name === 'ALFA') await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    else await dialog.getByRole('button', { name: 'Borrar', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }
  await page.locator('tr.row', { hasText: 'GAMA' }).locator('.name-btn').click();
  await expect(page.locator('dialog .toast')).toHaveCount(2);
  await page.waitForTimeout(400);
  expect(await covered(page)).toEqual([]);
  // Y cada uno se lee entero, sin salirse de su marco.
  expect(await page.locator('.toast').evaluateAll((all) => all.filter((e) => e.scrollHeight > e.clientHeight + 1).length)).toBe(0);
  await page.getByRole('button', { name: 'Dividendo', exact: true }).click({ timeout: 3000 });
  await page.getByRole('button', { name: 'Compra', exact: true }).click({ timeout: 3000 });
  await page.locator('.toast', { hasText: 'borrada' }).getByRole('button', { name: 'Deshacer' }).click({ timeout: 3000 });
  await expect.poll(() => s.ops.map((o) => o.ticker).sort()).toEqual([...NAMES].sort());
  // Al cerrar, los que queden siguen a mano, fuera del diálogo.
  await page.getByRole('dialog').getByRole('button', { name: 'Cancelar', exact: true }).click();
  await page.locator('.toast', { hasText: 'Cambios' }).getByRole('button', { name: 'Deshacer' }).click({ timeout: 3000 });
  await expect.poll(() => s.ops.find((o) => o.ticker === 'ALFA')!.notes).toBe(null);
});

test('en la ficha del buscador, el aviso flota abajo: ni tapa la ✕ ni mueve o encoge la ficha', async ({ page, isMobile }) => {
  await page.goto('/demo/cartera/registro');
  await page.locator('tr.row .name-btn').first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Borrar', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  if (isMobile) await page.locator('.bottombar').getByRole('button', { name: 'Buscar' }).click();
  await page.locator('#buscar-cualquier-valor').fill('vanguard');
  await page.locator('.topbar__search').getByRole('option').first().click();
  const sheet = page.locator('.dialog--preview');
  await expect(sheet.locator('.toast')).toHaveCount(1);
  await expect(sheet.locator('.xp')).toBeVisible();
  const box = async (sel: string) => (await sheet.locator(sel).first().boundingBox())!;
  const value = await box('.xp'), toasts = await box('.toasts'), tall = page.viewportSize()!.height;
  expect(toasts.y).toBeGreaterThan(tall / 2);
  expect(toasts.y + toasts.height).toBeLessThanOrEqual(tall + 1);
  await sheet.locator('.toast__action').click({ timeout: 3000 });
  await expect(page.locator('.toast', { hasText: 'recuperada' })).toBeVisible();
  // Sin avisos mide y está igual: si no, el gráfico se movería bajo el cursor.
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 8000 });
  expect(await box('.xp')).toEqual(value);
});

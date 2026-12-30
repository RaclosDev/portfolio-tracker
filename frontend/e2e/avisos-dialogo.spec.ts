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

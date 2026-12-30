import { expect, test, type Page } from '@playwright/test';
import { mockServer, SETTINGS } from './mockServer';

const CUT = 'Se ha cortado la conexión y no se sabe si se ha guardado. Compruébalo antes de repetirlo.';
const copies = async (page: Page) => {
  await page.getByRole('button', { name: 'Ajustes', exact: true }).first().click();
  await page.locator('dialog.dialog--settings [data-section="copias"]').click();
};

for (const cut of [true, false]) {
  test(`restaurar una copia ${cut ? 'sin respuesta: se ve lo restaurado y el aviso' : 'devuelve el foco a su botón'}`, async ({ page }) => {
    const s = await mockServer(page);
    let restored = false;
    s.intercept = async (route, path, method) => {
      if (path === '/api/snapshots') {
        const copy = { createdAt: '2026-12-20T03:00:00Z', items: 1, operations: 0 };
        await route.fulfill({ json: [...(restored ? [{ ...copy, id: 10, reason: 'antes de restaurar' }] : []), { ...copy, id: 9, reason: 'diaria' }] });
      } else if (path.endsWith('/restore') && method === 'POST') {
        restored = true;
        await route.fulfill(cut ? { status: 502, body: '' } : { json: { lists: 1, items: 1, operations: 0, savedTo: null } });
      } else if (path === '/api/settings' && restored) await route.fulfill({ json: { ...SETTINGS, defaultInvest: 777 } });
      else return false;
      return true;
    };
    await page.goto('/');
    await copies(page);
    const button = page.locator('.snapshot-list li', { hasText: 'diaria' }).getByRole('button', { name: 'Restaurar' });
    await button.click();
    // Con el equipo cargado el botón tardaba en volver a activarse y se quedaba sin el foco.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 12 });
    await page.getByRole('button', { name: 'Restaurar', exact: true }).last().click();
    await expect(page.getByText(cut ? CUT : 'Restaurada: 1 lista')).toBeVisible();
    await expect(page.locator('.snapshot-list li')).toHaveCount(2);
    await expect(button).toBeFocused();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    // El formulario pasa a lo restaurado, y no queda como un cambio sin guardar.
    const back = page.locator('dialog.dialog--settings').getByRole('button', { name: 'Volver', exact: true });
    if (await back.isVisible()) await back.click();
    await page.locator('dialog.dialog--settings [data-section="general"]').click();
    await expect(page.getByLabel('Importe por defecto')).toHaveValue('777');
    await expect(page.locator('dialog.dialog--settings').getByRole('button', { name: 'Guardar' })).toHaveCount(0);
  });
}

test('importar operaciones sin respuesta: se ven como duplicadas y la casilla se quita; al terminar bien, el foco va al resultado', async ({ page }) => {
  const s = await mockServer(page);
  let cut = true;
  s.intercept = async (route, path) => {
    if (path !== '/api/portfolio/import') return false;
    const { operations } = route.request().postDataJSON() as { operations: { ticker: string }[] };
    for (const o of operations) s.ops.push({ ...o, id: s.ops.length + 1, version: 0 });
    await route.fulfill(cut ? { status: 502, body: '' } : { json: { imported: operations.length, skipped: 0, savedTo: null } });
    cut = false;
    return true;
  };
  await page.goto('/cartera/registro');
  await page.getByRole('button', { name: 'Importar operaciones' }).click();
  const dialog = page.getByRole('dialog', { name: 'Importar operaciones' });
  await dialog.locator('#cartera-file').setInputFiles({ name: 'ops.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Fecha;Ticker;Tipo;Cantidad;Precio\n14/03/2025;SAN;Compra;10;5\n14/03/2025;SAN;Compra;10;5') });
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  const twice = dialog.getByRole('checkbox', { name: /coincidencias/ });
  await twice.check();
  await dialog.getByRole('button', { name: 'Añadir 2 operaciones' }).click();
  await expect(dialog.getByText(CUT)).toBeVisible();
  await expect(twice).not.toBeChecked();
  await expect(dialog.getByText('2 posibles duplicadas')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Añadir', exact: true })).toBeDisabled();
  await twice.check();
  await dialog.getByRole('button', { name: 'Añadir 2 operaciones' }).click();
  await expect(dialog.locator('.import-done')).toBeFocused();
});

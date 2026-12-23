import { expect, test } from '@playwright/test';

test('una orden que caduca se renueva o se quita desde la ficha, y «Deshacer» la devuelve entera', async ({ page }) => {
  await page.goto('/demo/lista/4');
  await page.locator('tr.row', { hasText: 'Inditex' }).locator('.name-btn').click();
  const sheet = page.locator('form.sheet');
  await expect(sheet.getByText(/Orden de compra hasta el/)).toBeVisible();
  // Con plazo de sobra no se ofrece nada.
  await expect(sheet.locator('.order-renew')).toHaveCount(0);

  await sheet.getByRole('button', { name: /^Editar precios/ }).click();
  await sheet.locator('.sheet-date').click();
  await page.locator('.date-pop:popover-open').getByRole('button', { name: 'Hoy', exact: true }).click();
  await sheet.getByRole('button', { name: 'Guardar' }).click();
  const term = sheet.locator('.sheet-level__order', { hasText: /· hoy/ });
  await expect(term).toBeVisible();

  // Quitar y deshacer: vuelve con su precio y su fecha.
  await sheet.getByRole('button', { name: 'Quitar la orden de compra' }).click();
  await expect(term).toHaveCount(0);
  await page.locator('.toast').getByRole('button', { name: 'Deshacer' }).click();
  await expect(term).toBeVisible();

  // Renovar: el calendario no abre la edición ni ofrece hoy ni días pasados.
  await sheet.getByRole('button', { name: 'Renovar la orden de compra' }).click();
  const calendar = page.getByRole('dialog', { name: 'Renovar la orden de compra' });
  await expect(calendar).toBeVisible();
  await expect(calendar.getByRole('button', { name: 'Hoy', exact: true })).toHaveCount(0);
  await calendar.getByRole('button', { name: 'Mes siguiente' }).click();
  await calendar.locator('.date-pop__day', { hasText: /^28$/ }).click();
  await expect(sheet.getByText(/Orden de compra hasta el 28\//)).toBeVisible();
  await expect(sheet.locator('.order-renew')).toHaveCount(0);
  await expect(sheet).not.toHaveClass(/sheet--editing/);
});

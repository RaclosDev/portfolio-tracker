import { expect, test } from '@playwright/test';

/* «Precio medio 6,83 € → 6,98 €» al preparar otra compra de un valor que ya se tiene. */
test('el precio medio que anuncia la compra es el que enseña Cartera al guardarla', async ({ page }) => {
  // Tras guardar, si el valor está en Vigilar, se propone ajustar sus precios: aquí no viene al caso.
  await page.addLocatorHandler(page.getByRole('dialog', { name: 'Precios de compra' }), () => page.keyboard.press('Escape'));
  await page.goto('/demo/cartera/abiertas?atajo=operacion');
  const dialog = page.getByRole('dialog', { name: 'Nueva operación' });
  await dialog.getByRole('button', { name: /Santander/ }).first().click();
  const line = dialog.locator('.avg-after');
  await expect(line).toHaveCount(0);
  await dialog.locator('#op-shares').fill('100');
  await dialog.locator('#op-price').fill('5');
  await dialog.locator('#op-fees').fill('9');
  await expect(line).toBeVisible();
  const after = (await line.locator('strong').innerText()).trim();
  await dialog.getByRole('button', { name: 'Venta', exact: true }).click();
  await expect(line).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Compra', exact: true }).click();
  await expect(line.locator('strong')).toHaveText(after);
  // En qué orden va dentro del día puede cambiar la cuenta (un split de hoy): entonces no se dice.
  await dialog.locator('.op-more > summary').click();
  await dialog.locator('#op-dayorder').fill('1');
  await expect(line).toHaveCount(0);
  await dialog.locator('#op-dayorder').fill('');
  await expect(line.locator('strong')).toHaveText(after);
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog).toHaveCount(0);
  await page.locator('[data-row-key="SAN.MC"] .name-btn').click();
  const kpi = page.locator('.xp').getByText('Precio medio', { exact: true }).locator('..');
  await expect(kpi).toContainText(after);
});

test('con las cifras ocultas no se dice', async ({ page }) => {
  await page.goto('/demo/lista/1');
  const row = page.locator('tr.row', { hasText: 'Santander' }).first();
  await row.locator('.name-btn').click();
  await expect(page.locator('.avg-after')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /ocultar/i }).first().click();
  await row.locator('.name-btn').click();
  await expect(page.getByRole('heading', { name: 'Compra prevista' })).toBeVisible();
  await expect(page.locator('.avg-after')).toHaveCount(0);
});

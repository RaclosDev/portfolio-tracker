import { expect, test } from '@playwright/test';

/*
 * De punta a punta con la API y PostgreSQL reales: crear una cuenta, apuntar la compra de un valor nuevo y verla en la
 * cartera, también después de recargar (lo guardado está en la base y la sesión sigue con la cookie de refresco). El
 * valor va sin símbolo de cotización: la prueba no depende de las fuentes de mercado.
 */
test('crear cuenta, apuntar una compra y verla en la cartera', async ({ page }) => {
  const email = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@prueba.test`;
  // Una cuenta nueva ve la visita guiada cuando le toca: se salta allí donde salga.
  await page.addLocatorHandler(page.getByRole('button', { name: 'Saltar' }), (skip) => skip.click());

  // Alta: «Continuar» con un correo nuevo crea la cuenta.
  await page.goto('/registro');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.locator('#login-pass').fill('una-contraseña-de-prueba-larga');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page).not.toHaveURL(/\/registro$/);

  // Compra de un valor nuevo, sin cotización.
  await page.goto('/cartera');
  await page.getByRole('button', { name: 'Añadir operación' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Nueva operación' });
  await expect(dialog).toBeVisible();
  await dialog.getByText('Ticker y divisa').click();
  await dialog.getByLabel('Ticker en tu cartera').fill('PRUEBA');
  await dialog.getByLabel(/Guardar sin precio actualizado/).check();
  await dialog.getByLabel('Acciones / participaciones').fill('10');
  await dialog.getByLabel(/Precio por unidad/).fill('25');
  await dialog.getByLabel('Comisiones', { exact: true }).fill('2');
  await expect(dialog.getByLabel('Total pagado (€)')).toHaveValue('252');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByRole('tab', { name: /^En cartera/ })).toContainText('1');
  await expect(page.getByText('Falta valorar: PRUEBA.')).toBeVisible();

  // Tras recargar sigue ahí: viene del servidor.
  await page.reload();
  await expect(page.getByText('Falta valorar: PRUEBA.')).toBeVisible();
  await page.getByRole('tab', { name: 'Registro' }).click();
  const fila = page.getByRole('row').filter({ hasText: 'PRUEBA' }).first();
  await expect(fila).toContainText('252,00');
  await expect(fila).toContainText('10');
});

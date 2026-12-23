import { expect, test } from '@playwright/test';

test('al marcar una orden sale el nivel que toca, sigue a los niveles y se va al desmarcar', async ({ page }) => {
  await page.goto('/demo/lista/4');
  // Iberdrola ya está por debajo de Compra 1: la orden que tiene sentido es la de Compra 2.
  await page.locator('tr.row', { hasText: 'Iberdrola' }).locator('.name-btn').click();
  const sheet = page.locator('form.sheet');
  await sheet.getByRole('button', { name: /^Editar precios/ }).click();
  const second = sheet.getByLabel(/^Compra 2/);
  const price = sheet.getByLabel('Precio de la orden', { exact: true });
  const check = sheet.getByRole('checkbox', { name: 'Orden de compra' });
  const level = await second.inputValue();
  await check.check();
  await expect(price).toHaveValue(level);
  await second.fill('15');
  await expect(price).toHaveValue('15');
  // Tecleado, aunque quede igual que el propuesto, ya no lo mueven los niveles.
  await price.fill('14');
  await price.fill('15');
  await second.fill('15,5');
  await expect(price).toHaveValue('15');
  await price.fill('');
  await check.uncheck();
  await second.fill(level);
  await check.check();
  // Desmarcada sin tocar el precio, no queda nada pendiente: «Cancelar» y cerrar no preguntan.
  await check.uncheck();
  await check.check();
  await expect(price).toHaveValue(level);
  // Escrito a mano, ya no se mueve; y desmarcada, un precio mal escrito que no se ve no impide guardar.
  await price.fill('abc');
  await second.fill('15,1');
  await expect(price).toHaveValue('abc');
  await check.uncheck();
  await sheet.getByRole('button', { name: 'Guardar' }).click();
  await expect(sheet).not.toHaveClass(/sheet--editing/);
  await expect(sheet.getByText('15,10 €')).toBeVisible();
});

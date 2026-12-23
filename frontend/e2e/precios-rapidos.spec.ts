import { expect, test } from '@playwright/test';

test('al añadir un valor, los precios de compra se ponen en un toque y cada uno en su hueco', async ({ page }) => {
  await page.goto('/demo/lista/4');
  await expect(page.locator('tr.row').first()).toBeVisible();
  await page.locator('[data-add-primary]').first().dispatchEvent('click');
  const dialog = page.getByRole('dialog', { name: 'Añadir valor' });
  await dialog.locator('#symbol').fill('coca');
  await dialog.getByRole('option').first().click();
  const quick = dialog.getByRole('group', { name: 'Cifras rápidas' }).getByRole('button');
  await expect(quick).toHaveText(['-5 %', '-10 %', '-15 %']);
  await expect(quick.first()).toBeEnabled();
  await quick.nth(1).click();
  await expect(dialog.locator('#lvl0')).toHaveValue(/^\d+,\d\d$/);
  // El usado se queda en su sitio, apagado: un doble clic no pulsa el siguiente.
  await expect(quick).toHaveText(['-5 %', '-10 %', '-15 %']);
  await expect(quick.nth(1)).toBeDisabled();
  // Con el teclado, el foco pasa al precio que se acaba de poner.
  await quick.last().focus();
  await page.keyboard.press('Enter');
  await expect(dialog.locator('#lvl1')).toBeFocused();
  await expect(dialog.locator('.item-price .field__help', { hasText: '-15,0 %' })).toBeVisible();
  await quick.first().click();
  for (const button of await quick.all()) await expect(button).toBeDisabled();
  // Pulsados «-10», «-15» y «-5»: quedan del más cercano al más lejano.
  await expect(dialog.locator('.item-price .field__help', { hasText: '%' })).toHaveText([/-5,0/, /-10,0/, /-15,0/]);
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog).toHaveCount(0);
});

test('al cambiar de valor se quitan los precios rápidos del anterior y se respeta el escrito a mano', async ({ page }) => {
  await page.goto('/demo/lista/4');
  await expect(page.locator('tr.row').first()).toBeVisible();
  await page.locator('[data-add-primary]').first().dispatchEvent('click');
  const dialog = page.getByRole('dialog', { name: 'Añadir valor' });
  await dialog.locator('#symbol').fill('coca');
  await dialog.getByRole('option').first().click();
  const quick = dialog.getByRole('group', { name: 'Cifras rápidas' }).getByRole('button');
  await expect(quick.first()).toBeEnabled();
  await quick.first().dblclick();
  await expect(dialog.locator('#lvl0')).not.toHaveValue('');
  await expect(dialog.locator('#lvl1')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Añadir Compra 2' }).click();
  await dialog.locator('#lvl1').fill('12,5');
  await dialog.getByRole('button', { name: 'Cambiar' }).click();
  await dialog.locator('#symbol').fill('visa');
  await dialog.getByRole('option', { name: /Visa/ }).click();
  await expect(dialog.locator('#lvl0')).toHaveValue('12,5');
  await expect(dialog.locator('#lvl1')).toHaveCount(0);
  await expect(quick.first()).toBeEnabled();
});

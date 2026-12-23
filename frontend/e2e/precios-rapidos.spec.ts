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
  await expect(quick).toHaveText(['-5 %', '-15 %']);
  // Con el teclado, el foco pasa al precio que se acaba de poner.
  await quick.last().focus();
  await page.keyboard.press('Enter');
  await expect(dialog.locator('#lvl1')).toBeFocused();
  await expect(dialog.locator('.item-price .field__help', { hasText: '-15,0 %' })).toBeVisible();
  await quick.first().click();
  await expect(quick).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog).toHaveCount(0);
});

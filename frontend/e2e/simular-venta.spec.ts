import { expect, test } from '@playwright/test';

test('«¿Y si vendo?» calcula sin apuntar nada y lleva la venta al formulario', async ({ page }) => {
  await page.goto('/demo/cartera/abiertas');
  await page.locator('.cartera-open tr.row').first().click();
  await page.getByRole('button', { name: /¿Y si vendo\?/ }).click();
  const dialog = page.getByRole('dialog', { name: /¿Y si vendo/ });
  await expect(dialog.getByText('Te queda, con impuestos')).toBeVisible();
  const shares = dialog.getByLabel(/^Acciones/);
  const all = await shares.inputValue();
  await dialog.getByRole('button', { name: 'Mitad' }).click();
  await expect(shares).not.toHaveValue(all);
  await expect(dialog.getByText(/Te quedarían/)).toBeVisible();

  await shares.fill('9999999');
  await expect(dialog.getByText(/^Solo tienes/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Apuntar esta venta' })).toBeDisabled();

  await shares.fill('2');
  await dialog.getByRole('button', { name: 'Apuntar esta venta' }).click();
  await expect(page.getByRole('dialog').getByLabel('Acciones / participaciones')).toHaveValue('2');
});

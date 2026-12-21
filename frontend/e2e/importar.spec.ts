import { expect, test } from '@playwright/test';

test('importar una lista: un número con dos lecturas no se importa hasta elegir el separador', async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo');
  await page.getByRole('button', { name: 'Ajustes' }).first().click();
  await page.getByRole('button', { name: 'Copias y Excel' }).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Importar desde Excel o CSV…' }).click()]);
  await chooser.setFiles({ name: 'lista.csv', mimeType: 'text/csv', buffer: Buffer.from('Ticker;Compra 1;Hasta\nITX.MC;3.985;03/04/2027\nSAN.MC;5;31/02/2027') });

  await expect(page.getByText('«3.985» puede ser un número con decimales')).toBeVisible();
  await expect(page.getByText('la fecha «31/02/2027» no es válida')).toBeVisible();
  const submit = page.getByRole('button', { name: 'Importar 2' });
  await expect(submit).toBeDisabled();
  await page.getByLabel('Separador decimal').selectOption('dot');
  await expect(page.getByText('3,985 €')).toBeVisible();
  await expect(submit).toBeEnabled();
});

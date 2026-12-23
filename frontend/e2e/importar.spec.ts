import { expect, test } from '@playwright/test';
import writeXlsxFile from 'write-excel-file/node';

test('importar una lista: un número con dos lecturas no se importa hasta elegir el separador', async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo');
  await page.getByRole('button', { name: 'Ajustes' }).first().click();
  await page.getByRole('button', { name: 'Copias y Excel' }).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Importar desde Excel o CSV' }).click()]);
  await chooser.setFiles({ name: 'lista.csv', mimeType: 'text/csv', buffer: Buffer.from('Ticker;Compra 1;Hasta\nITX.MC;3.985;03/04/2027\nSAN.MC;5;31/02/2027') });

  await expect(page.getByText('«3.985» puede ser un número con decimales')).toBeVisible();
  await expect(page.getByText('la fecha «31/02/2027» no es válida')).toBeVisible();
  const submit = page.getByRole('button', { name: 'Importar 2' });
  await expect(submit).toBeDisabled();
  await page.getByLabel('Separador decimal').selectOption('dot');
  await expect(page.getByText('3,985 €')).toBeVisible();
  await expect(submit).toBeEnabled();
});

test('importar operaciones: se marca el paso en el que se está y lo que falla sale primero', async ({ page, isMobile }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo/cartera/registro');
  await page.getByRole('button', { name: 'Más opciones' }).click();
  await page.getByRole('menuitem', { name: 'Importar operaciones' }).click();
  const dialog = page.getByRole('dialog', { name: 'Importar operaciones' });
  const step = dialog.locator('[aria-current="step"]');
  await expect(step).toHaveText('1. Archivo');
  await dialog.locator('#cartera-file').setInputFiles({
    name: 'ops.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Fecha;Tipo;Ticker;Cantidad;Precio\n28/03/2026;Compra;SAN;10;5\n31/02/2026;Compra;SAN;10;5'),
  });
  await expect(step).toHaveText('2. Columnas');
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await expect(step).toHaveText('3. Vista previa');
  await expect(dialog.locator(isMobile ? '.import-list li' : 'tbody tr').first()).toContainText('no existe');
  // La fila con error no se añade; la buena, sin tener que apartar nada.
  await expect(dialog.getByRole('status').filter({ hasText: '1 correcta · 1 con errores' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Añadir 1 operación' }).click();
  // El resultado también cuenta la fila con error.
  await expect(page.getByText('Añadida 1 operación. 1 fila omitida.')).toBeVisible();
});

test('importar operaciones desde Excel: la fecha de ejemplo sale como las de la app', async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo/cartera/registro');
  await page.getByRole('button', { name: 'Más opciones' }).click();
  await page.getByRole('menuitem', { name: 'Importar operaciones' }).click();
  const dialog = page.getByRole('dialog', { name: 'Importar operaciones' });
  const buffer = await writeXlsxFile([
    [{ value: 'Fecha' }, { value: 'Tipo' }, { value: 'Ticker' }],
    [{ value: new Date('2026-03-28T00:00:00Z'), type: Date, format: 'dd/mm/yyyy' }, { value: 'Compra' }, { value: 'SAN' }],
  ] as never).toBuffer();
  await dialog.locator('#cartera-file').setInputFiles({ name: 'ops.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer });
  await dialog.getByText('columnas reconocidas').click();
  await expect(dialog.locator('#column-date + .field__help')).toHaveText('Ej.: 28/03/26');
});

import { expect, test, type Page } from '@playwright/test';
import { addOperation } from './helpers';

// Sin servidor: la demo tira de sus datos ficticios cuando no hay logos ni cotizaciones reales.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
});

/** Abre la demo y espera a que la lista tenga filas. */
async function openDemo(page: Page, path = '/demo') {
  await page.goto(path);
  await expect(page.getByText('Modo demo.')).toBeVisible();
}

// En el móvil la Cartera está en la barra de abajo; en escritorio, en las pestañas de arriba.
const goCartera = async (page: Page) => {
  const bottom = page.getByRole('navigation', { name: 'Navegación' }).getByRole('button', { name: 'Cartera' });
  if (await bottom.isVisible()) await bottom.click();
  else await page.getByRole('navigation', { name: 'Listas' }).getByRole('button', { name: /^Cartera/ }).click();
};

test('la demo abre una lista con su URL y su título', async ({ page }) => {
  await openDemo(page);
  await expect(page).toHaveURL(/\/demo\/lista\/\d+$/);
  await expect(page.locator('table').first()).toBeVisible();
  await expect(page).toHaveTitle(/ — Portfolio Tracker$/);
});

test('la cartera y sus pestañas tienen URL propia, y «Atrás» vuelve', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'en el móvil las pestañas de la cartera son un desplegable');
  await openDemo(page);
  await goCartera(page);
  await expect(page).toHaveURL(/\/demo\/cartera$/);
  await expect(page).toHaveTitle('Resumen · Cartera — Portfolio Tracker');

  await page.getByRole('tab', { name: 'Registro' }).click();
  await expect(page).toHaveURL(/\/demo\/cartera\/registro$/);
  await expect(page).toHaveTitle('Registro · Cartera — Portfolio Tracker');
  await expect(page.getByText(/\d+ operaciones/)).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/demo\/cartera$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/demo\/lista\/\d+$/);
});

test('un enlace directo abre la pestaña, y una ruta desconocida lleva a una pantalla válida', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'en el móvil las pestañas de la cartera son un desplegable');
  await openDemo(page, '/demo/cartera/abiertas');
  await expect(page.getByRole('tab', { name: /En cartera/ })).toHaveAttribute('aria-selected', 'true');

  await page.goto('/demo/cartera/nada');
  await expect(page).toHaveURL(/\/demo\/(lista\/\d+|cartera(\/\w+)?)$/);
  await expect(page.getByText('Modo demo.')).toBeVisible();
});

test('cambiar de lista cambia la URL', async ({ page }) => {
  await openDemo(page, '/demo/lista/1');
  await expect(page).toHaveURL(/\/demo\/lista\/1$/);
  await page.locator('.topbar [popovertarget]').first().click();
  await page.getByRole('menuitemradio', { name: /^S&P 500/ }).click();
  await expect(page).not.toHaveURL(/\/demo\/lista\/1$/);
  await expect(page).toHaveURL(/\/demo\/lista\/\d+$/);
  await expect(page).toHaveTitle('S&P 500 — Portfolio Tracker');
  await page.goBack();
  await expect(page).toHaveURL(/\/demo\/lista\/1$/);
});

test('«Atrás» cierra el diálogo abierto sin cambiar de pantalla', async ({ page }) => {
  await openDemo(page, '/demo/lista/1');
  await page.getByRole('button', { name: 'Ajustes' }).click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();

  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/demo\/lista\/1$/);

  // Cerrado con ✕, «Atrás» ya cambia de pantalla (no se gasta en una entrada vacía).
  await goCartera(page);
  await expect(page).toHaveURL(/\/demo\/cartera$/);
  await page.getByRole('button', { name: 'Ajustes' }).click();
  await dialog.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/demo\/lista\/1$/);
});

test('«Atrás» con cambios sin guardar pide confirmación', async ({ page, isMobile }) => {
  await openDemo(page, '/demo/cartera/registro');
  await addOperation(page, isMobile);
  const shares = page.getByLabel('Acciones', { exact: true });
  await shares.fill('3');
  await page.goBack();
  const confirm = page.getByRole('dialog', { name: '¿Descartar los cambios?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(shares).toHaveValue('3');

  await page.goBack();
  await confirm.getByRole('button', { name: 'Descartar' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page).toHaveURL(/\/demo\/cartera\/registro$/);
});

test('añadir una operación la suma al registro', async ({ page, isMobile }) => {
  await openDemo(page, '/demo/cartera/registro');
  const count = page.getByText(/^\d+ operaciones/);
  const before = Number((await count.textContent())!.match(/\d+/)![0]);

  await addOperation(page, isMobile);
  const dialog = page.locator('dialog[open]');
  await dialog.getByRole('combobox', { name: 'Valor' }).fill('SAN');
  await dialog.getByRole('listbox', { name: 'Resultados' }).getByRole('option').first().click();
  await dialog.getByLabel('Acciones', { exact: true }).fill('10');
  // Cinco euros cumple los niveles de compra que Santander tiene en Vigilar: tras guardar, la app propone ponerlos al día.
  await dialog.getByLabel(/Precio por unidad/).fill('5');
  await dialog.getByRole('button', { name: /^Guardar/ }).click();

  await expect(count).toHaveText(new RegExp(`^${before + 1} operaciones`));
  await expect(dialog.getByRole('heading', { name: 'Precios de compra' })).toBeVisible();
  // Está en dos listas con precios distintos: pregunta por cada una, diciendo cuál es.
  await expect(dialog).toContainText('«Bolsa española»');
  await dialog.getByRole('button', { name: 'Dejar como estaban' }).click();
  await expect(dialog).toContainText('«Mi vigilancia»');
  await dialog.getByRole('button', { name: 'Dejar como estaban' }).click();
  await expect(dialog).toHaveCount(0);
});

test('salir de la demo no quita el bloqueo de la cuenta de este navegador', async ({ page }) => {
  await openDemo(page);
  await expect(page).toHaveURL(/\/demo\/lista\/\d+$/);
  const lock = JSON.stringify({ credentialId: 'llave', minutes: 0, account: 'cuenta-1' });
  await page.evaluate((v) => localStorage.setItem('cartera.bloqueo', v), lock);
  await page.getByRole('button', { name: 'Ajustes' }).click();
  await page.locator('dialog[open]').getByRole('button', { name: /cuenta$/i }).click();
  await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Salir de la demo' }).click();
  await expect(page).toHaveURL(/^[^/]+\/\/[^/]+\/$/);
  expect(await page.evaluate(() => localStorage.getItem('cartera.bloqueo'))).toBe(lock);
});

test('buscar un valor que la demo no lleva dice que es cosa de la demo', async ({ page, isMobile }) => {
  await openDemo(page, '/demo/cartera/registro');
  await addOperation(page, isMobile);
  const dialog = page.locator('dialog[open]');
  await dialog.getByRole('combobox', { name: 'Valor' }).fill('Zyxwv');
  await expect(dialog.getByRole('listbox', { name: 'Resultados' })).toContainText('No está en la demo');
});

test('importar una lista con un valor que la demo no lleva dice que es cosa de la demo', async ({ page }) => {
  await openDemo(page);
  await expect(page).toHaveURL(/\/demo\/lista\/\d+$/);
  await page.getByRole('button', { name: 'Ajustes' }).click();
  const settings = page.locator('dialog[open]');
  await settings.getByRole('button', { name: /Copias/ }).click();
  const chooser = page.waitForEvent('filechooser');
  await settings.getByRole('button', { name: 'Importar desde Excel o CSV' }).click();
  await (await chooser).setFiles({ name: 'lista.csv', mimeType: 'text/csv', buffer: Buffer.from('Ticker;Compra 1\nASML.AS;600\nIBE.MC;15\n') });
  const dialog = page.locator('dialog[open]').last();
  await expect(dialog).toContainText('1 valor no está en la demo');
  await expect(dialog).not.toContainText('No encontrado');
});

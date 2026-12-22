import { expect, test, type Page } from '@playwright/test';

/* Vigilar en la demo: precios escritos en la tabla, avisos de precio, parpadeo y visita guiada. */
test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo/lista/1');
  await expect(page.locator('tr.row').first()).toBeVisible();
});

const row = (page: Page, name: string) => page.locator('tr.row').filter({ hasText: name });

test('un precio mal escrito en la tabla no borra el nivel, y uno bueno se guarda', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'en el móvil los precios se cambian en la ficha');
  const cell = row(page, 'Iberdrola').locator('.col-level0');
  const before = await cell.locator('.num').textContent();
  await cell.getByRole('button').click();
  const input = cell.getByRole('textbox');
  await input.fill('45,2 USD');
  await input.press('Enter');
  await expect(page.getByText('«45,2 USD» no es un precio', { exact: false })).toBeVisible();
  // Con Intro se queda abierto para corregirlo; al salir vuelve el precio que había.
  await expect(input).toHaveValue('45,2 USD');
  await input.press('Escape');
  await expect(cell.locator('.num')).toHaveText(before!);

  await cell.getByRole('button').click();
  await input.fill('12.5');
  await input.press('Enter');
  await expect(cell.locator('.num')).toHaveText('12,50 €');
});

test('«17.50» en un aviso de precio es 17,50, y el aviso se crea y se borra', async ({ page }) => {
  await row(page, 'Iberdrola').getByRole('button', { name: 'Iberdrola', exact: true }).click();
  await page.getByRole('button', { name: /^Aviso/ }).first().click();
  const dialog = page.getByRole('dialog', { name: /^Aviso de precio/ });
  await dialog.getByLabel(/^Avisarme cuando el precio/).fill('17.50');
  await dialog.getByRole('button', { name: 'Crear aviso' }).click();
  await expect(page.getByText(/^Te avisaremos si Iberdrola sube de 17,50/)).toBeVisible();

  await page.getByRole('button', { name: /^Aviso · 1/ }).first().click();
  await dialog.getByRole('button', { name: /^Borrar el aviso: Sube de 17,50/ }).click();
  await expect(dialog.getByText('Avisos de este valor')).toHaveCount(0);
});

test('el parpadeo de lo que está en zona se acaba', async ({ page }) => {
  const pill = page.locator('.row--reached .pill--reached').first();
  await expect(pill).toHaveCSS('animation-name', 'blink-pill');
  await expect(pill).toHaveCSS('animation-iteration-count', '3');
});

test('la visita guiada retiene el foco y «Atrás» la cierra sin cambiar de pantalla', async ({ page }) => {
  await page.getByRole('button', { name: 'Ajustes' }).click();
  await page.getByRole('button', { name: 'Ver la guía' }).click();
  const tour = page.locator('.tour__pop');
  await expect(tour.getByRole('button', { name: 'Siguiente' })).toBeFocused();
  for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    await expect(tour.locator(':focus')).toHaveCount(1);
  }
  await page.goBack();
  await expect(tour).toHaveCount(0);
  await expect(page).toHaveURL(/\/demo\/lista\/1$/);
});

test('en la cartera, el nombre dice si su detalle está abierto y los periodos se llaman como se leen', async ({ page }) => {
  await page.goto('/demo/cartera');
  await expect(page.getByRole('button', { name: '1M', exact: true })).toBeVisible();
  await page.goto('/demo/cartera/abiertas');
  const first = page.locator('tr.row .name-btn').first();
  await expect(first).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('tr[aria-expanded]')).toHaveCount(0);
  await first.click();
  await expect(page.locator('tr.row .name-btn[aria-expanded="true"]')).toHaveCount(1);
});

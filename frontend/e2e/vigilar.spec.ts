/// <reference lib="dom" />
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

test('«17.50» en un aviso de precio es 17,50, y el aviso se crea y se borra', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'en escritorio el aviso se pone desde el gráfico, con el mismo diálogo');
  await row(page, 'Iberdrola').getByRole('button', { name: 'Iberdrola', exact: true }).click();
  await page.getByRole('button', { name: 'Aviso', exact: true }).first().click();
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
  await expect(pill).toBeAttached();
  const halo = await pill.evaluate((el) => { const s = getComputedStyle(el, '::after'); return [s.animationName, s.animationIterationCount]; });
  expect(halo).toEqual(['blink-pill', '3']);
});

test('la visita guiada retiene el foco y «Atrás» la cierra sin cambiar de pantalla', async ({ page }) => {
  await page.getByRole('button', { name: 'Ajustes' }).click();
  await page.getByRole('dialog', { name: 'Ajustes' }).getByRole('button', { name: 'General', exact: true }).click();
  await page.getByRole('button', { name: 'Ver la guía' }).click();
  const tour = page.locator('.tour__pop');
  await expect(tour.getByRole('button', { name: 'Siguiente' })).toBeFocused();
  await expect(tour).toContainText('1 / 5');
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

test('abrir otro valor con la ficha a medias pregunta antes', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'misma lógica; en el móvil el gráfico empuja la ficha');
  await row(page, 'Iberdrola').getByRole('button', { name: 'Iberdrola', exact: true }).click();
  await page.getByRole('button', { name: 'Editar precios, orden, objetivos y notas' }).click();
  const notes = page.locator('.sheet [data-field="notes"]');
  await notes.fill('a medias');
  const ask = page.getByRole('dialog', { name: '¿Descartar los cambios?' });
  const other = page.locator('tr.row').getByRole('button', { name: 'Repsol', exact: true });
  await other.click();
  await ask.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(notes).toHaveValue('a medias');
  await other.click();
  await ask.getByRole('button', { name: 'Descartar' }).click();
  await expect(notes).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Detalle de Repsol' })).toBeVisible();
  await expect(page).toHaveURL(/\/demo\/lista\/1$/);
});

test('«Atrás» con los datos del valor a medias pregunta y no cambia de pantalla', async ({ page }) => {
  await page.goto('/demo/cartera/abiertas');
  await page.locator('tr.row .name-btn').first().click();
  const data = page.getByRole('button', { name: 'Datos', exact: true });
  if (await data.isVisible()) await data.click(); // en el móvil, el selector Datos · Gráfico
  await page.getByRole('tab', { name: 'Datos', exact: true }).last().click();
  const name = page.getByLabel('Nombre', { exact: true });
  const saved = await name.inputValue();
  await name.fill('Otro nombre');
  const ask = page.getByRole('dialog', { name: '¿Descartar los cambios?' });
  await page.goBack();
  await ask.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(name).toHaveValue('Otro nombre');
  await page.goBack();
  await ask.getByRole('button', { name: 'Descartar' }).click();
  await expect(name).toHaveValue(saved);
  await expect(page).toHaveURL(/\/demo\/cartera\/abiertas$/);
});

test('cerrar con ✕ y descartar no sale de la pantalla', async ({ page }) => {
  await page.goto('/demo/cartera/abiertas');
  await page.locator('tr.row .name-btn').first().click();
  const data = page.getByRole('button', { name: 'Datos', exact: true });
  if (await data.isVisible()) await data.click();
  await page.getByRole('tab', { name: 'Datos', exact: true }).last().click();
  await page.getByLabel('Nombre', { exact: true }).fill('Otro nombre');
  await page.getByRole('button', { name: 'Cerrar el detalle' }).click();
  await page.getByRole('dialog', { name: '¿Descartar los cambios?' }).getByRole('button', { name: 'Descartar' }).click();
  await expect(page.locator('.row-expand')).toHaveCount(0);
  // Las vueltas atrás del historial llegan después de cerrarse: se espera a que pasen.
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/demo\/cartera\/abiertas$/);
  await expect(page.locator('tr.row').first()).toBeVisible();
});

test('deshacer dos precios seguidos devuelve los dos, cada uno el suyo', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'en el móvil los precios se cambian en la ficha');
  const cell = (n: number) => row(page, 'Aena').locator(`.col-level${n} .num`).first();
  const before = [await cell(0).textContent(), await cell(1).textContent()];
  for (const [n, value] of [[0, '20'], [1, '19']] as const) {
    await row(page, 'Aena').locator(`.col-level${n}`).getByRole('button').click();
    await row(page, 'Aena').locator(`.col-level${n}`).getByRole('textbox').fill(value);
    await page.keyboard.press('Enter');
    await expect(cell(n)).toHaveText(`${value},00 €`);
  }
  const undo = (n: number) => page.locator('.toast').filter({ hasText: `Compra ${n} de Aena` }).getByRole('button', { name: 'Deshacer' });
  await undo(1).click();
  await expect(cell(0)).toHaveText(before[0]!);
  await expect(cell(1)).toHaveText('19,00 €');
  await undo(2).click();
  await expect(cell(1)).toHaveText(before[1]!);
  await expect(cell(0)).toHaveText(before[0]!);
});

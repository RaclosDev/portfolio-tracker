import { expect, test, type Page } from '@playwright/test';
import { mockServer } from './mockServer';

/** Desliza con el dedo desde `y`, de `x0` a `x1`. */
async function swipe(page: Page, y: number, x0: number, x1: number, y1 = y) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touch('touchStart', [{ x: x0, y }]);
  for (let i = 1; i <= 8; i++) await touch('touchMove', [{ x: x0 + ((x1 - x0) * i) / 8, y: y + ((y1 - y) * i) / 8 }]);
  await touch('touchEnd', []);
}

/** Los nombres de la tabla, en su orden. */
async function namesIn(page: Page, table = '') {
  const all = page.locator(`${table} .name-btn__text`);
  await expect(all.nth(1)).toBeVisible();
  return (await all.allTextContents()).map((x) => x.trim());
}

const title = (page: Page) => page.locator('.row-expand .xp__name');

test('deslizar la cabecera de la ficha pasa al valor de al lado y se cierra en él', async ({ page }, info) => {
  test.skip(info.project.name !== 'movil', 'es un gesto del móvil');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/demo/lista/4');
  const names = await namesIn(page);
  await page.locator('.name-btn').first().click();
  await expect(title(page)).toHaveText(names[0]!);
  await swipe(page, 28, 300, 120);
  await expect(title(page)).toHaveText(names[1]!);
  await expect(page.locator('.row-expand .xp')).toHaveCount(1);
  await expect(page.locator('.row-expand .xp')).toBeFocused();
  await swipe(page, 28, 120, 300);
  await expect(title(page)).toHaveText(names[0]!);
  // El primero no tiene anterior; desde el borde manda el gesto de volver; hacia abajo se baja por la ficha.
  await swipe(page, 28, 120, 300);
  await swipe(page, 28, 8, 200);
  await swipe(page, 28, 300, 260, 200);
  await expect(title(page)).toHaveText(names[0]!);
  for (let i = 1; i < names.length; i++) {
    await swipe(page, 28, 300, 120);
    await expect(title(page)).toHaveText(names[i]!);
  }
  // Un solo «Atrás» la cierra, con la última a la vista.
  await page.goBack();
  await expect(page.locator('.row-expand .xp')).toHaveCount(0);
  await expect(page).toHaveURL(/\/demo\/lista\/4$/);
  await expect(page.locator('.name-btn').last()).toBeInViewport();
  expect(errors).toEqual([]);
});

test('en Cartera también se desliza, y con algo a medio escribir se pregunta antes', async ({ page }, info) => {
  test.skip(info.project.name !== 'movil', 'es un gesto del móvil');
  await page.goto('/demo/cartera/abiertas');
  const names = await namesIn(page, '.cartera-open');
  await page.locator('.cartera-open .name-btn').first().click();
  await swipe(page, 28, 300, 120);
  await expect(title(page)).toHaveText(names[1]!);
  await page.goto('/demo/lista/4');
  await page.locator('.name-btn').first().click();
  const first = await title(page).textContent();
  await page.locator('.row-expand').getByRole('button', { name: 'Editar' }).first().click();
  await page.locator('.row-expand .sheet-input').first().fill('1,23');
  await swipe(page, 28, 300, 120);
  await page.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(title(page)).toHaveText(first!);
  await expect(page.locator('.row-expand .sheet-input').first()).toHaveValue('1,23');
});

test('un año se abre con sus cifras, que cuadran con la fila, y respeta el modo privado', async ({ page }) => {
  await page.goto('/demo/cartera');
  const row = page.locator('tr', { has: page.locator('.year-btn') }).first();
  await expect(row).toBeVisible();
  const cells = await row.locator('td').allTextContents();
  await row.locator('.year-btn').click();
  const dialog = page.locator('dialog.year-dialog');
  await expect(dialog.locator('.year__total')).toHaveText(cells.at(-1)!.trim());
  await expect(dialog.locator('.year__parts dd').first()).toHaveText(cells[1]!.trim());
  const file = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Descargar imagen' }).click();
  const image = await file;
  expect(image.suggestedFilename()).toMatch(/^cartera-\d{4}\.png$/);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: /^Modo privado/ }).click();
  await row.locator('.year-btn').click();
  await expect(dialog.locator('.year__total')).not.toContainText(/\d/);
});

test('desde Avisos se crea uno nuevo buscando el valor, y se vuelve a Avisos', async ({ page }) => {
  await page.goto('/demo/lista/4');
  await page.locator('button[title="Avisos"]:visible').click();
  await page.getByRole('button', { name: 'Nuevo aviso' }).click();
  await page.locator('#alert-symbol').fill('iber');
  await page.locator('.combo__list li[role=option]').first().click();
  await expect(page.getByText('Ahora cotiza a')).toBeVisible();
  await page.locator('#price-alert-price').fill('1');
  await page.getByRole('button', { name: 'Crear aviso' }).click();
  await expect(page.getByRole('heading', { name: 'Avisos', exact: true })).toBeVisible();
  await expect(page.locator('.price-alert__section').first()).toContainText('Iberdrola');
});

test('cerrar Avisos tras asomarse a «Nuevo aviso» devuelve el foco a la campana', async ({ page }) => {
  await page.goto('/demo/lista/4');
  const bell = page.getByRole('button', { name: 'Avisos', exact: true });
  await bell.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Nuevo aviso' }).click();
  await expect(page.locator('#alert-symbol')).toBeFocused();
  await page.goBack();
  await expect(page.locator('#alert-symbol')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Avisos', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(bell).toBeFocused();
});

test('sin precio del valor no se deja crear el aviso', async ({ page }) => {
  const s = await mockServer(page);
  s.intercept = async (route, path) => {
    if (path === '/api/market/quotes') { await route.fulfill({ json: [] }); return true; }
    if (path === '/api/market/search') { await route.fulfill({ json: [{ symbol: 'IBE.MC', name: 'Iberdrola', exchange: 'BME', type: 'EQUITY' }] }); return true; }
    return false;
  };
  await page.goto('/cartera');
  await page.locator('button[title="Avisos"]:visible').click();
  await page.getByRole('button', { name: 'Nuevo aviso' }).click();
  await page.locator('#alert-symbol').fill('iber');
  await page.locator('.combo__list li[role=option]').first().click();
  await expect(page.getByText('no tiene precio ahora')).toBeVisible();
  await page.locator('#price-alert-price').fill('1');
  await expect(page.getByRole('button', { name: 'Crear aviso' })).toBeDisabled();
});

import { expect, test, type Page } from '@playwright/test';

/* La ficha que abre el buscador apunta operaciones igual que la de la fila. */
const open = async (page: Page, isMobile: boolean, url: string, value: string) => {
  await page.goto(url);
  if (isMobile) await page.locator('.bottombar').getByRole('button', { name: 'Buscar' }).click();
  await page.locator('#buscar-cualquier-valor').fill(value);
  await page.locator('.topbar__search').getByRole('option').first().click();
  await expect(page.locator('.dialog--preview .xp')).toBeVisible();
};
const tools = (page: Page) => page.locator('.dialog--preview .xp__tools');
const button = (page: Page, name: string) => tools(page).getByRole('button', { name, exact: true });
const operation = (page: Page) => page.locator('dialog[open]:has(#op-date)');

test('el buscador entiende un ticker pegado de Google Finance (516)', async ({ page, isMobile }) => {
  await open(page, isMobile, '/demo/lista/1', 'NASDAQ:AAPL');
  await expect(page.locator('.dialog--preview')).toContainText('Apple');
});

for (const url of ['/demo/lista/1', '/demo/cartera']) {
  test(`desde ${url}, un valor en cartera sin vigilar: comprar encima de la ficha, deshacer y volver a ella`, async ({ page, isMobile }) => {
    await open(page, isMobile, url, 'vanguard');
    for (const name of ['Compra', 'Venta', 'Dividendo']) await expect(button(page, name)).toBeVisible();
    await expect(tools(page).locator('.preview__add')).toContainText('Añadir a');
    const box = async (s: string) => (await page.locator(s).first().boundingBox())!;
    expect((await box('.dialog--preview .xp__close')).y).toBeLessThan((await box('.preview__lists')).y);

    // Escape y «Atrás»: primero la operación, luego la ficha.
    await button(page, 'Compra').click();
    await expect(operation(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(operation(page)).toHaveCount(0);
    await expect(button(page, 'Compra')).toBeFocused();
    await button(page, 'Venta').click();
    await expect(operation(page)).toHaveCount(1);
    await page.goBack();
    await expect(operation(page)).toHaveCount(0);
    await expect(page.locator('.dialog--preview')).toBeVisible();

    await button(page, 'Compra').click();
    await page.locator('#op-shares').fill('2');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Seguir editando' }).click();
    await operation(page).getByRole('button', { name: /^Guardar/ }).click();
    await expect(operation(page)).toHaveCount(0);
    await page.locator('.toast__action').click();
    await expect(page.locator('.toast__action')).toHaveCount(0);
    await expect(button(page, 'Compra')).toBeVisible();
    await page.goBack();
    await expect(page.locator('.dialog--preview')).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(url));
  });
}

test('un valor que ni tienes ni vigilas solo se puede añadir', async ({ page, isMobile }) => {
  await open(page, isMobile, '/demo/lista/2', 'bbva');
  await expect(tools(page).locator('.preview__add')).toContainText('Añadir a');
  for (const name of ['Compra', 'Venta', 'Dividendo']) await expect(button(page, name)).toHaveCount(0);
});

test('desde «Visitados», lo que ya vigilas se edita en su lista y el menú marca dónde está', async ({ page, isMobile }) => {
  await page.goto('/demo/lista/visitados');
  await page.locator('.name-btn').first().click();
  const dialog = page.locator('.dialog--preview');
  await expect(dialog.locator('.preview__in-list')).toHaveText('En Mi vigilancia');
  await tools(page).getByRole('button', { name: 'Otra lista' }).click();
  const item = (name: string) => page.getByRole('menuitem', { name });
  for (const name of ['Mi vigilancia', 'S&P 500']) await expect(item(name)).toBeDisabled();
  await expect(item('Bolsa española')).toBeEnabled();
  await page.keyboard.press('Escape');

  if (isMobile) await dialog.getByRole('button', { name: 'Datos' }).click();
  await dialog.locator('.sheet__edit').first().click();
  const first = dialog.locator('form input:visible').first();
  await first.fill('12,34');
  await first.press('Enter');
  await expect(dialog.locator('.sheet__save')).toHaveCount(0);
  await expect(dialog.locator('.xp')).toContainText('12,34');
});

test('lo que se edita en la ficha de «Visitados» no se pierde al cambiar de valor ni al pulsar fuera (297)', async ({ page, isMobile }) => {
  test.skip(isMobile, 'el carril y el margen de la ventana son del escritorio');
  await page.goto('/demo/lista/visitados');
  await page.locator('.name-btn').first().click();
  const dialog = page.locator('.dialog--preview');
  await expect(dialog.locator('.preview__in-list')).toBeVisible();
  await dialog.locator('.sheet__edit').first().click();
  const first = dialog.locator('form input:visible').first();
  await first.fill('12,34');
  await dialog.locator('.xp-rail button').nth(1).click();
  await expect(page.getByText('¿Descartar los cambios?')).toBeVisible();
  await page.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(first).toHaveValue('12,34');
  await dialog.getByRole('button', { name: 'Cancelar' }).first().click();
  await expect(dialog.locator('.sheet__save')).toHaveCount(0);

  // Un solo dato: salir de la ficha lo guarda.
  await dialog.locator('[data-edit="l0"]').first().click();
  await dialog.locator('form input:visible').first().fill('11,11');
  await page.mouse.click(3, 3);
  await expect(dialog).toHaveCount(0);
  await page.locator('.name-btn').first().click();
  await expect(dialog).toContainText('11,11');
});

import { expect, test, type Page } from '@playwright/test';
import { addOperation } from './helpers';
import { mockServer } from './mockServer';

/* Añadir un valor y el buscador: elegir el valor antes de nada, y una fila por empresa. */
const add = (page: Page, isMobile: boolean) =>
  isMobile ? page.locator('.bottombar').getByRole('button', { name: 'Añadir' }).click() : page.getByRole('button', { name: 'Añadir valor' }).first().click();
const dialogOf = (page: Page) => page.getByRole('dialog', { name: 'Añadir valor' });
const search = (page: Page) => page.getByRole('combobox', { name: 'Nombre, ticker, ISIN o WKN' });

test('sin elegir un valor no se guarda: el error sale junto al buscador', async ({ page, isMobile }) => {
  await page.goto('/demo/lista/2');
  await add(page, isMobile);
  const save = dialogOf(page).getByRole('button', { name: 'Guardar' });
  const height = (await dialogOf(page).boundingBox())!.height;
  await save.click();
  await expect(dialogOf(page).getByRole('alert')).toHaveText('Busca y elige el valor.');
  await expect(search(page)).toBeFocused();
  expect((await dialogOf(page).boundingBox())!.height).toBeCloseTo(height, 1);
  await expect(dialogOf(page).getByLabel('Compra 1')).toHaveCount(0);

  await search(page).fill('nvid9');
  await save.click();
  await expect(dialogOf(page).getByRole('alert')).toHaveText('Elige un valor de la lista.');
});

test('al elegir, el valor queda fijado con una compra y una venta, y «+» saca las demás', async ({ page, isMobile }) => {
  await page.goto('/demo/lista/2');
  await add(page, isMobile);
  await search(page).fill('repsol');
  await dialogOf(page).getByRole('option').first().click();
  const dialog = dialogOf(page);
  await expect(dialog.locator('.item-id')).toContainText('Repsol');
  await expect(dialog.getByLabel('Compra 1', { exact: true })).toBeFocused();
  await expect(dialog.getByLabel('Compra 2', { exact: true })).toHaveCount(0);
  await dialog.getByLabel('Compra 1', { exact: true }).fill('12');
  await dialog.getByRole('button', { name: 'Añadir Compra 2' }).click();
  await dialog.getByLabel('Compra 2', { exact: true }).fill('11');
  await expect(dialog.getByLabel('Notas')).toBeHidden();
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('tr.row', { hasText: 'Repsol' })).toHaveCount(1);
});

test('un ticker escrito que cotiza vale sin elegirlo, y se ve qué valor es antes de guardar', async ({ page, isMobile }) => {
  await page.goto('/demo/lista/2');
  await add(page, isMobile);
  await search(page).fill('rep.mc');
  await dialogOf(page).getByRole('button', { name: 'Guardar' }).click();
  await expect(dialogOf(page).locator('.item-id')).toContainText('Repsol');
});

test('desde la ficha previa del buscador, «Añadir a…» trae el valor ya fijado', async ({ page, isMobile }) => {
  await page.goto('/demo/lista/2');
  if (isMobile) await page.locator('.bottombar').getByRole('button', { name: 'Buscar' }).click();
  await page.locator('#buscar-cualquier-valor').fill('repsol');
  await page.locator('.topbar__search').getByRole('option').first().click();
  await page.locator('.preview__add').first().click();
  await expect(dialogOf(page).locator('.item-id')).toContainText('Repsol');
  await expect(search(page)).toHaveCount(0);
});

test('una fila por empresa: las bolsas, solo si hay más de una', async ({ page, isMobile }) => {
  const s = await mockServer(page);
  const hit = (symbol: string, name: string, exchange: string) => ({ symbol, name, exchange, type: 'EQUITY' });
  const listing = (symbol: string, exchange: string, price: number) => ({ ...hit(symbol, 'Industria de Diseño Textil', exchange), price, currency: 'EUR', priceOnly: false });
  s.intercept = async (route, path) => {
    if (path === '/api/market/search') await route.fulfill({ json: [hit('ITX.MC', 'Industria de Diseño Textil', 'Madrid'), hit('IXD1.DE', 'Industria de Diseño Textil', 'Xetra')] });
    else if (path === '/api/market/instruments') await route.fulfill({ json: [{ isin: 'ES0148396007', name: 'Inditex', type: 'EQUITY' }] });
    else if (path === '/api/market/listings') await route.fulfill({ json: [listing('ITX.MC', 'Madrid', 49.6), listing('IXD1.DE', 'Xetra', 49.5)] });
    else return false;
    return true;
  };
  await page.goto('/lista/1');
  if (isMobile) await page.locator('.bottombar').getByRole('button', { name: 'Buscar' }).click();
  const box = page.locator('#buscar-cualquier-valor');
  const options = page.locator('.topbar__search').getByRole('option');
  await box.fill('inditex');
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText('Inditex');
  await expect(options.first()).toContainText('Bolsas');
  await options.first().click();
  await expect(options).toHaveCount(3); // volver y las dos bolsas
  await expect(options.nth(1)).toContainText('49,60 €');

  // Con el ticker escrito se elige ya; las demás bolsas siguen a un toque.
  await box.fill('itx');
  await expect(options).toHaveCount(1);
  await options.first().getByText('Más bolsas').click();
  await expect(options).toHaveCount(3);
});

test('una cifra imposible se dice en su campo y se quita al corregirla', async ({ page, isMobile }) => {
  await page.goto('/demo/cartera/registro');
  await addOperation(page, isMobile);
  const dialog = page.getByRole('dialog', { name: 'Nueva operación' });
  await dialog.locator('.op-quick button').first().click();
  const shares = dialog.getByLabel('Acciones', { exact: true });
  for (const [typed, message] of [['-5', 'Tiene que ser mayor que 0'], ['99999999999999999999', 'Demasiado grande']] as const) {
    await shares.fill(typed);
    await dialog.getByRole('button', { name: 'Guardar' }).click();
    await expect(shares).toHaveAccessibleDescription(message);
    await expect(shares).toBeFocused();
  }
  await shares.fill('5');
  await expect(dialog.locator('.field__error')).toHaveCount(0);
});

test('borrar dos operaciones seguidas no tumba la app: el segundo aviso sale con el diálogo ya cerrado', async ({ page, isMobile }) => {
  test.skip(isMobile, 'el Registro del escritorio abre la operación tocando su fila');
  await page.goto('/demo/cartera/registro');
  const before = await page.locator('.registro-table tbody').innerText();
  for (let i = 0; i < 2; i++) {
    await page.locator('tbody tr').first().locator('td').nth(2).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Borrar' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await expect(page.getByText('Algo ha fallado')).toHaveCount(0);
  await expect(page.locator('tbody tr').first()).toBeVisible();
  // Un solo aviso para las dos, y su «Deshacer» devuelve las dos.
  await expect(page.locator('.toast')).toHaveText(['2 operaciones borradas.Deshacer']);
  await page.locator('.toast').getByRole('button', { name: 'Deshacer' }).click();
  await expect.poll(() => page.locator('.registro-table tbody').innerText().then((t) => t.split('\n').sort().join())).toBe(before.split('\n').sort().join());
});

test('Intro justo después de escribir en el buscador elige el valor', async ({ page, isMobile }) => {
  await page.goto('/demo/lista/2');
  await add(page, isMobile);
  await search(page).fill('rep.mc');
  await search(page).press('Enter');
  await expect(dialogOf(page).locator('.item-id')).toContainText('Repsol');
});

test('al editar una venta no se ofrece «Vender todas», y guardar los cambios se puede deshacer', async ({ page, isMobile }) => {
  test.skip(isMobile, 'el Registro del escritorio abre la operación tocando su fila');
  await page.goto('/demo/cartera/registro');
  const sale = page.locator('.registro-table tbody tr').filter({ hasText: 'Venta' }).first();
  const before = await sale.innerText();
  await sale.locator('td').nth(2).click();
  const dialog = page.getByRole('dialog', { name: 'Editar operación' });
  await expect(dialog.getByRole('button', { name: 'Vender todas' })).toHaveCount(0);
  await dialog.locator('#op-amount').fill('999');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(sale).toContainText('999,00');
  await page.locator('.toast').getByRole('button', { name: 'Deshacer' }).click();
  await expect.poll(() => sale.innerText()).toBe(before);
});

import { expect, test, type Page } from '@playwright/test';
/// <reference lib="dom" />

/* Vigilar en la demo: avisos que abren su ficha desde cualquier sitio, «Visitados» y el buscador con el teclado. */
const sheet = (page: Page, name: string) => page.locator('.xp, dialog[open]').filter({ hasText: name }).first();
const bell = (page: Page) => page.locator('button[title="Avisos"]:visible').first();

for (const from of ['cartera', 'lista filtrada']) {
  test(`tocar un aviso del historial abre su ficha desde ${from}`, async ({ page, isMobile }) => {
    await page.goto(from === 'cartera' ? '/demo/cartera' : '/demo/lista/4');
    if (from === 'cartera') await expect(page.getByRole('tab', { name: 'Resumen' })).toBeVisible();
    else {
      if (isMobile) await page.getByRole('button', { name: 'Buscar en la lista' }).click();
      await page.getByRole('searchbox', { name: 'Buscar en la lista' }).fill('zzzz');
      await expect(page.locator('tr.row')).toHaveCount(0);
      await page.getByRole('searchbox', { name: 'Buscar en la lista' }).blur();
    }
    await bell(page).click();
    const alert = page.locator('button.alert-row').first();
    const name = (await alert.locator('.alert-row__name').innerText()).trim();
    await alert.click();
    await expect(sheet(page, name)).toBeVisible();
    await expect(page.locator('.xp')).toBeVisible();
  });
}

test('«Visitados» abre la ficha con «Añadir a…», sin columnas de precios que no se guardan', async ({ page, isMobile }) => {
  await page.goto('/demo/lista/visitados');
  const rows = page.locator('tr.row');
  await expect(rows.first()).toBeVisible();
  await expect(page.locator('.cell-add')).toHaveCount(0);
  await expect(page.locator('td.col-level0, td.col-sell0, td.col-shares, td.col-net, td.col-order')).toHaveCount(0);
  const names = await page.locator('.name-btn').allInnerTexts();
  await page.locator('.name-btn').first().click();
  const dialog = page.locator('dialog.dialog--preview');
  await expect(dialog).toContainText(names[0]!);
  await expect(dialog.getByRole('button', { name: /Añadir a / }).first()).toBeVisible();
  await expect(dialog.locator('[data-edit="l0"], .sheet__edit')).toHaveCount(0);
  if (isMobile) {
    // Deslizar la cabecera pasa al siguiente de la lista.
    expect(names.length).toBeGreaterThan(1);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x == null ? [] : [{ x, y: 28 }] });
    await touch('touchStart', 300);
    for (let x = 280; x >= 120; x -= 20) await touch('touchMove', x);
    await touch('touchEnd');
    await expect(dialog.locator('.xp__name')).toContainText(names[1]!);
    await dialog.getByRole('button', { name: 'Gráfico' }).click();
  }
  await expect(dialog.locator('.xp-candles')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('con las flechas, el resultado elegido del buscador siempre se ve', async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil no hay flechas');
  await page.setViewportSize({ width: 1440, height: 420 });
  await page.goto('/demo/lista/4');
  const box = page.locator('#buscar-cualquier-valor');
  await box.click();
  await box.fill('an');
  const list = page.locator('.combo__list');
  await expect(list.locator('[role="option"]').first()).toBeVisible();
  await list.evaluate((el) => { el.style.maxHeight = '80px'; });
  const options = await list.locator('[role="option"]').count();
  for (let i = 1; i < options; i++) await page.keyboard.press('ArrowDown');
  expect(options).toBeGreaterThan(2);
  const seen = () => list.evaluate((el) => {
    const a = el.querySelector('li.active')!.getBoundingClientRect(), l = el.getBoundingClientRect();
    return a.top >= l.top - 1 && a.bottom <= l.bottom + 1;
  });
  await expect.poll(seen).toBe(true);
});

test('«Deshacer» un precio desde otra lista no borra otro cambio posterior', async ({ page, isMobile }) => {
  test.skip(isMobile, 'los precios se escriben en la tabla en escritorio');
  await page.goto('/demo/lista/1');
  const row = page.locator('tr.row').filter({ has: page.locator('td.col-level1 .cell-edit') }).first();
  const name = (await row.locator('.name-btn').innerText()).trim();
  const price = (i: number) => page.locator('tr.row', { hasText: name }).first().locator(`td.col-level${i} .cell-edit`);
  const list = (await page.locator('.list-menu__open .tab__name').innerText()).trim();
  const before = (await price(0).innerText()).split('\n')[0]!;
  const edit = async (i: number, value: string) => {
    await price(i).click();
    await page.locator('.cell-input').fill(value);
    await page.locator('.cell-input').press('Enter');
    await expect(price(i)).toContainText(value);
  };
  await edit(0, '3,33');
  await edit(1, '2,22');
  await page.locator('.list-menu__toggle').click();
  await page.locator('.list-menu__item[aria-checked="false"]').first().click();
  await expect(page.locator('tr.row').first()).toBeVisible();
  await page.locator('.toast', { hasText: 'Compra 1 de' }).getByRole('button', { name: 'Deshacer' }).click();
  await expect(page.locator('.toast', { hasText: 'Compra 1 de' })).toHaveCount(0);
  await page.locator('.list-menu__toggle').click();
  await page.locator('.list-menu__item', { hasText: list }).click();
  await expect(price(0)).toContainText(before);
  await expect(price(1)).toContainText('2,22');
});

test('un aviso nuevo empieza en el precio, y borrar varios se deshace de una vez', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'el botón «Aviso» de la ficha es del móvil');
  await page.goto('/demo/lista/1');
  await page.locator('.name-btn').first().click();
  const open = page.locator('.xp').getByRole('button', { name: /^Aviso/ }).first();
  for (const price of ['1', '2', '3', '4']) {
    await open.click();
    await expect(page.locator('#price-alert-price')).toBeFocused();
    await page.keyboard.type(price);
    await page.keyboard.press('Enter');
    await expect(page.locator('#price-alert-price')).toHaveCount(0);
  }
  await open.click();
  const mine = page.locator('dialog[open] .price-alert__list li');
  const count = await mine.count();
  await mine.first().getByRole('button', { name: /^Borrar/ }).click();
  await expect(page.locator('.toast', { hasText: /^Aviso de .+ borrado\./ })).toBeVisible();
  for (let left = count - 1; left > count - 4; left--) {
    await expect(mine).toHaveCount(left);
    await mine.first().getByRole('button', { name: /^Borrar/ }).click();
  }
  await page.locator('.toast', { hasText: '4 avisos borrados.' }).getByRole('button', { name: 'Deshacer' }).click();
  await expect(mine).toHaveCount(count);
});

test('una nota no pasa de lo que admite el servidor, y su globo cabe en la pantalla', async ({ page, isMobile }) => {
  test.skip(isMobile, 'el globo es del ratón');
  await page.setViewportSize({ width: 1440, height: 600 });
  await page.goto('/demo/lista/1');
  await page.locator('tr.row .col-actions button').first().click();
  await page.locator('dialog[open] .op-more summary').click();
  await expect(page.locator('#notes')).toHaveAttribute('maxlength', '2000');
  await page.locator('#notes').fill('Mirar la deuda tras los resultados. '.repeat(55));
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.locator('tr.row .note-btn[aria-label="Ver nota"]').first().hover();
  await expect(page.locator('.note-pop:popover-open')).toBeInViewport({ ratio: 1 });
});

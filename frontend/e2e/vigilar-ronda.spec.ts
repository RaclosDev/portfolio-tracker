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

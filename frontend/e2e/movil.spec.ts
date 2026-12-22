import { expect, test, type Locator } from '@playwright/test';

/** Lo que solo pasa en el teléfono: la lista enseña los precios que tiene cada valor y la Cartera aprovecha la pantalla. */
test.skip(({ isMobile }) => !isMobile, 'solo en el móvil');

test('un valor con solo precios de venta los enseña, y no huecos de compra', async ({ page }) => {
  await page.goto('/demo/lista/1');
  const only = page.locator('tr.row').filter({ has: page.locator('td.col-mobile-buy', { hasText: 'V1' }) })
    .filter({ has: page.locator('td.col-mobile-buy', { hasText: 'V2' }) });
  await expect(only).toHaveCount(1);
  await expect(page.locator('th.col-mobile-buy').first()).toHaveText(/^Nivel 1/);
  await expect(only.locator('td.col-mobile-buy').first()).toBeVisible();
});

test('las secciones de la Cartera son pestañas y la abierta queda a la vista', async ({ page }) => {
  await page.goto('/demo/cartera/renta');
  const tab = page.getByRole('tab', { name: 'Renta' });
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(tab).toBeInViewport({ ratio: 1 });
  await page.getByRole('tab', { name: /Registro/ }).click();
  await expect(page).toHaveURL(/\/cartera\/registro$/);
  await expect(page.locator('.topbar__section')).toHaveText('Cartera');
});

test('«En cartera» enseña al menos siete valores sin bajar', async ({ page }) => {
  await page.goto('/demo/cartera/abiertas');
  await expect(page.locator('.cartera-open tr.row').nth(6)).toBeInViewport({ ratio: 0.9 });
});

test('la gráfica de Evolución asoma al abrir el Resumen', async ({ page }) => {
  await page.goto('/demo/cartera');
  await expect(page.locator('.portfolio-history__svg')).toBeInViewport({ ratio: 0.3 });
});

test('el «+» de la barra de abajo abre una operación aunque el botón de arriba no se vea', async ({ page }) => {
  await page.goto('/demo/cartera');
  await expect(page.locator('.cartera-add')).toBeHidden();
  await page.locator('.bottombar').getByRole('button', { name: 'Añadir' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('en el Registro, la pulsación larga empieza a elegir y tocar una fila la edita o la marca', async ({ page }) => {
  await page.goto('/demo/cartera/registro');
  await expect(page.locator('.registro-month').first()).toBeVisible();
  const rows = page.locator('.registro-table tr.row');
  await expect(rows.first().getByRole('checkbox')).toBeHidden();
  const box = (await rows.nth(1).boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const touch = await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await page.waitForTimeout(700);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(rows.nth(1).getByRole('checkbox')).toBeChecked();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await rows.nth(2).tap();
  await expect(page.getByText('2 seleccionadas')).toBeVisible();
  // La barra de la selección ocupa el sitio de la de navegación, también al bajar.
  await expect(page.locator('.bottombar')).toBeHidden();
  await page.evaluate('scrollTo(0, 1500)');
  await expect(page.locator('.bulkbar')).toBeInViewport({ ratio: 1 });
  await page.evaluate('scrollTo(0, 0)');
  await page.getByRole('button', { name: 'Quitar selección' }).click();
  await rows.nth(1).tap();
  await expect(page.getByRole('dialog')).toBeVisible();
});

/** Todos a la misma altura, dentro de la pantalla y con el texto entero. */
const inOneLine = async (buttons: Locator, width: number) => {
  await expect(buttons.first()).toBeVisible();
  const boxes = await buttons.evaluateAll((els) => els.map((e) => {
    const r = e.getBoundingClientRect();
    return { top: Math.round(r.top + r.height / 2), left: r.left, right: r.right, cut: e.scrollWidth > e.clientWidth + 1 };
  }));
  expect(boxes.length).toBeGreaterThan(1);
  expect(new Set(boxes.map((b) => b.top)).size).toBe(1);
  boxes.forEach((b, i) => {
    expect(b.cut).toBe(false);
    expect(b.left).toBeGreaterThanOrEqual(i ? boxes[i - 1]!.right - 0.5 : 0);
    expect(b.right).toBeLessThanOrEqual(width);
  });
};

test('la ficha enseña las acciones y los periodos del gráfico en una línea, también a 360 px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/demo/lista/2');
  await page.locator('tr.row .name-btn').first().click();
  const actions = page.locator('.xp__tools > .btn');
  await expect(actions).toHaveText(['Compra', 'Venta', 'Dividendo', 'Aviso']);
  await inOneLine(actions, 360);
  await page.locator('.xp__switch').getByText('Gráfico').click();
  await expect(page.locator('.xp-candles__periods button').first()).toBeVisible();
  await inOneLine(page.locator('.xp-candles__periods button'), 360);
  await page.getByRole('button', { name: 'Escala y fecha' }).click();
  const log = page.getByRole('menuitemradio', { name: 'Escala logarítmica' });
  await expect(log).toBeInViewport({ ratio: 1 });
  await log.click();
  await expect(log).toBeHidden();
  await page.getByRole('button', { name: 'Escala y fecha' }).click();
  await expect(log).toHaveAttribute('aria-checked', 'true');
});

test('Compra y Venta separan la lista, y la lupa abre la búsqueda en la misma línea', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/demo/lista/2');
  const bar = page.locator('.watchlist-toolbar');
  await inOneLine(bar.locator('button:visible'), 360);
  await bar.getByRole('button', { name: /^Venta/ }).click();
  await expect(page.locator('th.col-mobile-buy').first()).toHaveText(/^Venta 1/);
  await expect(page.locator('tr.row')).toHaveCount(6);
  await bar.getByRole('button', { name: /^Compra/ }).click();
  await expect(page.locator('th.col-mobile-buy').first()).toHaveText(/^Compra 1/);
  await bar.getByRole('button', { name: 'Buscar en la lista' }).click();
  await expect(bar.getByRole('searchbox')).toBeFocused();
  await page.keyboard.type('visa');
  await expect(page.locator('tr.row')).toHaveCount(1);
  await bar.getByRole('button', { name: 'Cerrar la búsqueda' }).click();
  await expect(page.locator('tr.row')).not.toHaveCount(1);
  await expect(bar.getByRole('button', { name: /^Compra/ })).toHaveAttribute('aria-pressed', 'true');
});

test('un nombre largo no pasa de dos líneas en la lista', async ({ page }) => {
  await page.goto('/demo/lista/2');
  const name = page.locator('.name-btn__text').first();
  const height = (text: string) => name.evaluate((e, t) => { e.textContent = t; return e.getBoundingClientRect().height; }, text);
  const one = await height('Visa');
  expect(await height('International Business Machines Corporation of America')).toBeLessThan(one * 2.2);
});

test('la ficha abierta con el teclado se queda con el foco, sin pasar a las filas que tapa', async ({ page }) => {
  await page.goto('/demo/lista/1');
  await page.locator('tr.row .name-btn').first().focus();
  await page.keyboard.press('Enter');
  const inside = () => page.evaluate(() => !!document.activeElement?.closest('.xp'));
  await expect.poll(inside).toBe(true);
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    expect(await inside()).toBe(true);
  }
});

import { expect, test } from '@playwright/test';

/** Lo que solo pasa en el teléfono: la lista enseña los precios que tiene cada valor y la Cartera aprovecha la pantalla. */
test.skip(({ isMobile }) => !isMobile, 'solo en el móvil');

test('un valor con solo precios de venta los enseña, y no huecos de compra', async ({ page }) => {
  await page.goto('/demo/lista/1');
  const only = page.locator('tr.row').filter({ has: page.locator('td.col-mobile-buy', { hasText: 'Venta 1:' }) })
    .filter({ has: page.locator('td.col-mobile-buy', { hasText: 'Venta 2:' }) });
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
  await page.getByRole('button', { name: 'Quitar selección' }).click();
  await rows.nth(1).tap();
  await expect(page.getByRole('dialog')).toBeVisible();
});

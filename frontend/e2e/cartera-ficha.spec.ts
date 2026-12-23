import { expect, test } from '@playwright/test';
import { addOperation } from './helpers';
import { mockServer } from './mockServer';

test('la ficha de la cartera tiene un solo nivel de pestañas y el detalle seguido', async ({ page, isMobile }) => {
  await page.goto('/demo/cartera/abiertas');
  await page.locator('.cartera-open tbody .name-btn').first().click();
  const ficha = page.locator('.xp--cartera');
  await expect(ficha.getByRole('tablist')).toHaveCount(1);
  for (const h of ['Posición', 'Cobros', 'Historial']) await expect(ficha.getByRole('heading', { name: h, exact: true })).toBeVisible();
  if (isMobile) {
    await ficha.getByRole('tab', { name: 'Gráfico' }).click();
    await expect(ficha.locator('.xp__visual')).toBeVisible();
    await expect(ficha.locator('.xp__data')).toBeHidden();
  }
  await ficha.getByRole('tab', { name: /^Lotes/ }).click();
  const wrap = ficha.getByRole('region', { name: 'Lotes abiertos' });
  await expect(wrap).toBeVisible();
  expect(await wrap.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await ficha.getByRole('tab', { name: 'Datos' }).click();
  await expect(ficha.getByLabel('Nombre')).toBeVisible();
});

test('una búsqueda sin resultados dice lo mismo en todas las pestañas', async ({ page, isMobile }) => {
  for (const tab of ['abiertas', 'exposicion', 'cerradas', 'registro']) {
    await page.goto(`/demo/cartera/${tab}`);
    if (isMobile) await page.getByRole('button', { name: 'Buscar en la cartera' }).click();
    await page.locator('.cartera .search').fill('zzz');
    await expect(page.getByText(tab === 'registro' ? 'Ninguna operación encaja con «zzz».' : 'Ningún valor de la cartera encaja con «zzz».')).toBeVisible();
    await expect(page.locator('#cartera-panel table')).toHaveCount(0);
  }
});

test('Evolución: las fechas salen con el calendario y la imagen es un icono de la cabecera', async ({ page }) => {
  await page.goto('/demo/cartera');
  const card = page.getByRole('region', { name: /Evolución/ });
  await expect(card.locator('.portfolio-history__svg')).toBeVisible();
  await expect(card.locator('.date-field')).toHaveCount(0);
  await card.getByRole('button', { name: 'Elegir fechas' }).click();
  for (const label of ['Desde', 'Hasta', 'Ver el día']) await expect(card.locator('label', { hasText: label })).toBeVisible();
  await expect(card.locator('.pcard__head').getByRole('button', { name: /imagen/ })).toBeVisible();
});

test('con la cartera vacía, el «+» de la barra de abajo abre una operación', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'la barra de abajo es del móvil');
  await mockServer(page);
  await page.goto('/cartera');
  await expect(page.getByText('Todavía no hay operaciones')).toBeVisible();
  await addOperation(page, true);
  await expect(page.getByRole('dialog', { name: 'Nueva operación' })).toBeVisible();
});

test('con el teclado, el foco entra en la ficha y vuelve al valor al cerrarla', async ({ page }) => {
  await page.goto('/demo/cartera/abiertas');
  const name = page.locator('tr.row .name-btn').first();
  await name.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.xp')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.xp')).toHaveCount(0);
  await expect(name).toBeFocused();
});

test('la guía de la cartera espera a que cargue y sale entera', async ({ page }) => {
  const s = await mockServer(page);
  await page.addInitScript(() => localStorage.removeItem('watchlist.cartera.tourSeen'));
  s.ops.push({ id: 1, version: 0, date: '2025-01-10', ticker: 'SAN', type: 'buy', shares: 10, price: 4, fees: 0, fxRate: 1, amountEur: 40, needsReview: false, source: 'manual', broker: null, notes: null });
  await page.goto('/cartera/registro');
  await expect(page.locator('.tour__footer')).toContainText('1 / 5');
});

test('desde Dividendos y Exposición se abre la misma ficha', async ({ page }) => {
  await page.goto('/demo/cartera/dividendos');
  await page.locator('.cartera-table .name-btn').first().click();
  await expect(page.locator('.xp--cartera').getByRole('tab', { name: /^Operaciones/ })).toBeVisible();
});

test('en el móvil, tocar una empresa en Exposición enseña de dónde sale', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'en escritorio es una columna');
  await page.goto('/demo/cartera/exposicion');
  await page.locator('.cartera-exposure .name-btn').first().click();
  await expect(page.locator('.exposure-open .exposure-part').first()).toBeVisible();
});

test('abrir una compra desde la ficha y cancelar no pregunta por cambios que no has hecho', async ({ page }) => {
  await page.goto('/demo/cartera/abiertas');
  await page.locator('tr.row .name-btn').first().click();
  await page.locator('.xp--cartera').getByRole('button', { name: 'Compra', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Nueva operación' });
  await expect(dialog.getByLabel(/Precio por unidad/)).not.toHaveValue('');
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('en Reparto por valor, tocar una fila abre su ficha; «Otros» y los demás repartos no responden', async ({ page, isMobile }) => {
  await page.goto('/demo/cartera');
  const legend = page.locator('.donut__legend');
  const name = legend.locator('th button').nth(2);
  await name.scrollIntoViewIfNeeded();
  const text = (await name.innerText()).trim();
  const y = await page.evaluate('scrollY');
  // En las cifras: la fila entera responde.
  await legend.locator('tr').nth(2).locator('td').first().click();
  const ficha = page.locator('.xp--cartera');
  await expect(ficha).toBeFocused();
  await expect(ficha.getByRole('heading', { name: `Detalle de ${text}` })).toBeAttached();
  if (isMobile) {
    await page.goBack();
    await expect(ficha).toHaveCount(0);
    await expect(name).toBeFocused();
    await expect.poll(() => page.evaluate('scrollY')).toBe(y);
    expect((await name.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  } else {
    await expect(page).toHaveURL(/\/cartera\/abiertas$/);
    // El primer «Atrás» cierra la ficha; el segundo vuelve al Resumen.
    await page.goBack();
    await expect(ficha).toHaveCount(0);
    await page.goBack();
    await expect(name).toBeVisible();
  }
  await expect(legend.locator('tr', { hasText: 'Otros' }).locator('button')).toHaveCount(0);
  const sector = page.getByRole('button', { name: 'Ver reparto por sector' });
  await sector.click();
  await expect(legend.locator('tr').first()).toBeVisible();
  await expect(legend.locator('button, .row--click')).toHaveCount(0);
});

test('abrir la ficha desde Reparto o Dividendos lleva el foco a ella y no quita un filtro que ya deja ver el valor', async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil la ficha sale encima');
  await page.goto('/demo/cartera');
  await page.getByRole('button', { name: 'Filtros' }).click();
  await page.getByRole('dialog', { name: 'Filtros' }).getByRole('button', { name: 'USD' }).click();
  await page.getByRole('button', { name: 'Listo' }).click();
  const first = page.locator('.donut__legend th button').first();
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.xp--cartera')).toBeFocused();
  await expect(page.getByRole('button', { name: 'Filtros (1)' })).toBeVisible();
  await page.goBack();
  await expect(page.locator('.xp--cartera')).toHaveCount(0);
  await page.goBack();
  await expect(first).toBeVisible();
  await expect(page.getByRole('button', { name: 'Filtros (1)' })).toBeVisible();
  await page.goto('/demo/cartera/dividendos');
  await page.locator('.cartera-table .name-btn').first().click();
  await expect(page.locator('.xp--cartera')).toBeFocused();
});

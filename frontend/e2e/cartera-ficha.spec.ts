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
    await expect(page.getByText('Ningún valor de la cartera encaja con «zzz».')).toBeVisible();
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

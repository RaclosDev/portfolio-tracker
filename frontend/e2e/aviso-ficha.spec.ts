import { expect, test, type Page } from '@playwright/test';
/// <reference lib="dom" />

/* Tocar una notificación lleva a la ficha del valor (la dirección la pone el servidor: AlertService.urlOf). */
const sheet = (page: Page, name: string) => page.locator('.xp, dialog[open]').filter({ hasText: name }).first();
/** Lo que manda el service worker al tocar el aviso con la app abierta. */
const tap = (page: Page, url: string) => page.evaluate((u) => {
  navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'notification-open', url: u } }));
}, url);

test('con la app cerrada abre la ficha en su lista; «Atrás» la cierra y recargar no la repite', async ({ page, isMobile }) => {
  await page.goto('/demo/lista/4?valor=ITX.MC');
  await expect(sheet(page, 'Inditex')).toBeVisible();
  await expect(page).toHaveURL(/\/demo\/lista\/4$/);
  if (isMobile) {
    await page.goBack();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page.locator('tr.row', { hasText: 'Inditex' })).toBeVisible();
    await expect(page).toHaveURL(/\/demo\/lista\/4$/);
  }
  await page.reload();
  await expect(page.locator('tr.row').first()).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('con la app abierta cambia de una ficha a otra, y el mismo aviso vale dos veces', async ({ page, isMobile }) => {
  await page.goto('/demo/cartera');
  await expect(page.getByRole('tab', { name: 'Resumen' })).toBeVisible();
  for (let i = 0; i < 2; i++) {
    await tap(page, '/demo/lista/4?valor=ITX.MC');
    await expect(sheet(page, 'Inditex')).toBeVisible();
    await expect(page).toHaveURL(/\/demo\/lista\/4$/);
    if (isMobile) { await page.goBack(); await expect(page.locator('dialog[open]')).toHaveCount(0); }
  }
  await tap(page, '/demo/lista/4?valor=ITX.MC');
  await expect(sheet(page, 'Inditex')).toBeVisible();
  // Un valor que no está en ninguna lista: su ficha previa, donde se estuviera.
  await tap(page, '/demo/lista/4?valor=%5EIBEX');
  await expect(page.locator('dialog[open]').filter({ hasText: 'IBEX' }).first()).toBeVisible();
});

test('con algo a medio escribir pregunta antes, y «Seguir editando» lo deja como estaba', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'la ficha es una ventana');
  await page.goto('/demo/lista/4?valor=ITX.MC');
  const form = page.locator('form.sheet');
  await form.getByRole('button', { name: /^Editar precios/ }).click();
  const input = form.locator('input[inputmode="decimal"]').first();
  await input.fill('12,34');
  await tap(page, '/demo/lista/4?valor=%5EIBEX');
  await page.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(input).toHaveValue('12,34');
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/demo\/lista\/4$/);
  await tap(page, '/demo/lista/4?valor=%5EIBEX');
  await page.getByRole('button', { name: 'Descartar', exact: true }).click();
  await expect(page.locator('dialog[open]').filter({ hasText: 'IBEX' }).first()).toBeVisible();
});

test('sin sesión, el valor sobrevive a entrar, y un símbolo raro se ignora', async ({ page }) => {
  await page.goto('/demo/lista/4?valor=%3Cb%3E');
  await expect(page.locator('tr.row').first()).toBeVisible();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.route('**/api/**', (route) => (route.request().url().endsWith('/api/auth/config')
    ? route.fulfill({ json: { googleClientId: null, registrationEnabled: true } })
    : route.fulfill({ status: 401, json: {} })));
  await page.goto('/lista/7?valor=SAN.MC');
  await expect(page).toHaveURL(/\/login\?next=%2Flista%2F7%3Fvalor%3DSAN\.MC$/);
});

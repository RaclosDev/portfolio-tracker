import { expect, test, type Page } from '@playwright/test';
import { mockServer } from './mockServer';

/* Versión nueva publicada con la app abierta: los trozos de la anterior ya no están en el servidor. */
const EXPIRED = /assets\/(SessionExpiredDialog|AuthPage)-.*\.js/;
const gone = (page: Page, chunks: RegExp) => page.route(chunks, (route) => route.fulfill({ status: 404, json: {} }));
const alive = (page: Page) => page.evaluate(() => 'viva' in window);

async function start(page: Page) {
  const server = await mockServer(page);
  let expired = false;
  server.intercept = async (route, path) => {
    if (!expired || path === '/api/auth/config') return false;
    await route.fulfill({ status: 401, json: { error: 'Tienes que iniciar sesión' } });
    return true;
  };
  return { expire: () => { expired = true; } };
}

async function writeOperation(page: Page) {
  await page.goto('/cartera/registro');
  await page.evaluate(() => Object.assign(window, { viva: true }));
  await page.getByRole('button', { name: 'Añadir operación' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Nueva operación' });
  await dialog.locator('summary').filter({ hasText: 'Más' }).click();
  await dialog.getByLabel('Ticker en tu cartera').fill('SAN');
  await dialog.getByLabel(/Guardar sin precio actualizado/).check();
  await dialog.getByLabel('Acciones', { exact: true }).fill('100');
  await dialog.getByLabel('Precio por unidad (€)').fill('5');
  return dialog;
}

test('el aviso de sesión caducada ya está bajado cuando hace falta', async ({ page }) => {
  const server = await start(page);
  const loaded = page.waitForResponse((r) => /SessionExpiredDialog-.*\.js/.test(r.url()));
  const dialog = await writeOperation(page);
  await loaded;
  await page.waitForLoadState('networkidle');
  await gone(page, EXPIRED);
  server.expire();
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Tu sesión ha caducado' }).getByLabel('Email', { exact: true })).toBeVisible();
  expect(await alive(page)).toBe(true);
});

test('sin poder bajarlo, lo escrito sigue y se ofrece recargar', async ({ page }) => {
  const server = await start(page);
  await gone(page, EXPIRED);
  const asked: string[] = [];
  page.on('dialog', (d) => { asked.push(d.type()); void d.dismiss(); });
  const dialog = await writeOperation(page);
  server.expire();
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  const notice = page.getByRole('alert').filter({ hasText: 'Tu sesión ha caducado. Recarga para volver a entrar.' });
  await expect(notice).toBeVisible();
  await expect(page.locator('.toast')).toHaveCount(1);
  await expect(page.locator('dialog[open]').getByLabel('Acciones', { exact: true })).toHaveValue('100');
  expect(await alive(page)).toBe(true);
  expect(asked).toEqual([]);
  // Recargar es decisión suya, y el navegador pregunta antes de perder lo escrito.
  await notice.getByRole('button', { name: 'Recargar' }).click();
  await expect.poll(() => asked).toEqual(['beforeunload']);
});

test('si al adelantarlo no se puede bajar, la pantalla no cambia', async ({ page }) => {
  await start(page);
  await gone(page, EXPIRED);
  const failed = page.waitForResponse((r) => EXPIRED.test(r.url()));
  await page.goto('/lista/1');
  await page.evaluate(() => Object.assign(window, { viva: true }));
  await failed;
  await page.waitForTimeout(500);
  expect(await alive(page)).toBe(true);
  await expect(page.locator('.toast')).toHaveCount(0);
});

test('sin nada a medias, recarga una vez y no entra en bucle', async ({ page }) => {
  await start(page);
  await gone(page, /assets\/AlertsDialog-.*\.js/);
  await page.goto('/lista/1');
  await page.evaluate(() => Object.assign(window, { viva: true }));
  const bell = page.getByRole('button', { name: /^Avisos/ }).first();
  await bell.click();
  await expect.poll(() => alive(page).catch(() => true)).toBe(false);
  await page.evaluate(() => Object.assign(window, { viva: true }));
  await bell.click();
  await expect(page.getByRole('alert').filter({ hasText: 'No se pudo abrir esta ventana.' })).toBeVisible();
  expect(await alive(page)).toBe(true);
});

test('si al abrir no se ha podido saber si hay otra versión, se vuelve a mirar y se ofrece una vez', async ({ page }) => {
  const server = await mockServer(page);
  let down = true;
  server.intercept = async (route, path) => {
    if (!down || path !== '/api/health') return false;
    await route.abort('connectionfailed');
    return true;
  };
  let asked = 0;
  await page.route((url) => url.pathname === '/', async (route) => {
    // Las comprobaciones de la app, no la página que se abre.
    if (route.request().isNavigationRequest()) return route.continue();
    asked++;
    if (asked === 1) return route.abort('connectionfailed');
    return route.fulfill({ contentType: 'text/html', body: '<script type="module" src="/assets/index-otra.js"></script>' });
  });
  await page.clock.install();
  const failed = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/api/health'));
  await page.goto('/lista/1');
  await failed;
  await page.waitForTimeout(300);
  down = false;
  await expect.poll(async () => { if (!asked) await page.clock.runFor(4_000); return asked; }, { intervals: [100], timeout: 30_000 }).toBe(1);
  await expect(page.locator('.update-banner')).toHaveCount(0);
  await page.clock.runFor(16_000);
  await expect(page.locator('.update-banner')).toHaveCount(1);
  await page.clock.runFor(10 * 60_000);
  expect(asked).toBe(2);
  await expect(page.locator('.update-banner')).toHaveCount(1);
});

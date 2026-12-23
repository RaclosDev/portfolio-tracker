import { expect, test, type Page } from '@playwright/test';
import { mockServer } from './mockServer';

/** La app con sesión; `down` corta el servidor entero. */
async function open(page: Page) {
  const s = await mockServer(page);
  const state = { down: false, badHistory: false };
  s.ops.push({ id: 1, version: 0, ticker: 'SAN', type: 'buy', date: '2026-01-05', shares: 10, price: 5, currency: 'EUR', fees: 0, taxes: 0 });
  s.intercept = async (route, path) => {
    if (!state.down && path === '/api/portfolio/history') {
      await route.fulfill({ json: state.badHistory ? {} : { points: [], missing: [], stale: false } });
      return true;
    }
    if (!state.down) return false;
    await route.fulfill({ status: 503, json: { error: 'x' } });
    return true;
  };
  return state;
}

test('con el servidor caído al volver, los datos guardados siguen a la vista', async ({ page }) => {
  test.setTimeout(75_000);
  const state = await open(page);
  await page.goto('/cartera');
  await expect(page.locator('#cartera-panel')).toBeVisible();
  // La copia se guarda un momento después de llegar los datos.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('watchlist.primeraPantalla') != null)).toBe(true);
  state.down = true;
  await page.reload();
  await expect(page.locator('#cartera-panel')).toBeVisible();
  await page.waitForTimeout(8000);
  await expect(page.locator('#cartera-panel')).toBeVisible();
  await expect(page.getByText('No se puede conectar con el servidor')).toHaveCount(0);
  const status = page.getByRole('button', { name: /Sin conexión con el servidor/ });
  await expect(status).toBeVisible();
  // Y cuando vuelve, se recupera solo.
  state.down = false;
  await expect(status).toHaveCount(0, { timeout: 40_000 });
});

test('sin nada guardado, el servidor caído sí lo dice en grande', async ({ page }) => {
  const state = await open(page);
  state.down = true;
  await page.goto('/cartera');
  await expect(page.getByText('No se puede conectar con el servidor')).toBeVisible({ timeout: 15_000 });
});

test('móvil: la barra de abajo se esconde al escribir y vuelve al dejarlo', async ({ page }, info) => {
  test.skip(info.project.name !== 'movil');
  await page.goto('/demo/lista/4');
  const bar = page.locator('.bottombar');
  await expect(bar).toBeVisible();
  await bar.locator('button, a').nth(3).click();
  await expect(page.locator('#buscar-cualquier-valor')).toBeFocused();
  await expect(bar).toBeHidden();
  await page.keyboard.press('Escape');
  await page.locator('h1, .topbar').first().click({ position: { x: 5, y: 5 } });
  await expect(bar).toBeVisible();
});

test('móvil: con la ficha abierta la página de detrás no se desliza, y al cerrarla sí', async ({ page }, info) => {
  test.skip(info.project.name !== 'movil');
  await page.goto('/demo/lista/4');
  await page.locator('.name-btn').first().click();
  await expect(page.locator('.row-expand .xp')).toBeVisible();
  const overflow = () => page.evaluate('getComputedStyle(document.documentElement).overflowY');
  await expect.poll(overflow).toBe('hidden');
  await page.keyboard.press('Escape');
  await expect(page.locator('.row-expand .xp')).toHaveCount(0);
  await expect.poll(overflow).not.toBe('hidden');
});

test('mientras llega el logo salen las iniciales, y con él desaparecen', async ({ page }) => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((done) => { release = done; });
  await page.route('**/api/public/logo/**', async (route) => {
    await gate;
    await route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>' });
  });
  await page.goto('/demo/lista/4');
  const logo = page.locator('.col-name .logo').first();
  await expect(logo).toHaveText(/^[A-ZÁÉÍÓÚ]{2}$/);
  release();
  await expect(logo).toHaveText('');
  await expect(logo.locator('img')).toBeVisible();
});

test('si una gráfica falla al pintarse, el resto del Resumen sigue', async ({ page }) => {
  const state = await open(page);
  state.badHistory = true;
  await page.goto('/cartera');
  await expect(page.getByText('No se pudo abrir la evolución.')).toBeVisible();
  await expect(page.getByLabel('Resumen de la cartera')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Ventas y cobros por año' })).toBeVisible();
});

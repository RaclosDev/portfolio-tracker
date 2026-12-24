import { expect, test, type Page } from '@playwright/test';

/*
 * La parte de abajo de la portada: la tabla de vigilancia, la demo incrustada y las funciones salen del servidor de la
 * demo que vive en el navegador. Sin servidor real: se corta la API (la demo sigue con sus precios de ejemplo).
 */
async function noApi(page: Page) {
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/config') return route.fulfill({ json: { googleClientId: null, registrationEnabled: true } });
    if (url.pathname === '/api/auth/session/refresh') return route.fulfill({ status: 401, json: { error: 'Sin sesión' } });
    return route.abort();
  });
}

test.beforeEach(async ({ page }) => {
  await noApi(page);
  await page.goto('/');
});

test('marca tu precio: la tabla de la app, y subir una compra hasta la cotización hace saltar el aviso', async ({ page }) => {
  const section = page.locator('#como-funciona');
  await section.scrollIntoViewIfNeeded();
  const table = section.locator('table.wl-table--watchlist');
  await expect(table.locator('tbody tr').first()).toBeVisible({ timeout: 15_000 });
  await expect(table.locator('tbody tr')).toHaveCount(7);
  // Una fila que aún no está en zona: su compra 1 se sube por encima de la cotización.
  // La última, con la parte de arriba de la tabla ya fuera de la pantalla.
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 500 });
  const row = table.locator('tbody tr').filter({ hasNot: page.locator('.pill--reached') }).last();
  const name = (await row.locator('.name').first().textContent())!.trim();
  // En escritorio es la columna «1»; en el móvil, «Compra 1».
  await row.locator('td.col-level0 button, td.col-mobile-buy button').locator('visible=true').first().click();
  const input = row.locator('input.cell-input');
  await input.fill('999999');
  await input.press('Enter');
  await expect(page.locator('.pd-push.is-on')).toContainText(`${name}: en zona de compra`);
  await expect(page.locator('.pd-push.is-on')).toBeInViewport({ ratio: 1 });
});

test('las pestañas de «Pruébalo» abren la demo de verdad', async ({ page }) => {
  await page.locator('#pruebalo').scrollIntoViewIfNeeded();
  await page.getByRole('tab', { name: 'Renta' }).click();
  await expect(page.locator('iframe[title="Demo de Portfolio Tracker: Renta"]')).toBeVisible();
});

test('las funciones enseñan las piezas de la app con datos de la demo', async ({ page }) => {
  const features = page.locator('#funciones');
  await features.scrollIntoViewIfNeeded();
  await expect(features.locator('.pd-targets').getByText('Compra 1')).toBeVisible({ timeout: 15_000 });
  await expect(features.getByText(/Ejercicio \d{4}/)).toBeVisible();
  await expect(features.locator('.pd-expo li').first()).toBeVisible();
  // Los nombres se leen también en el móvil y los tipos de operación van en español.
  expect((await features.locator('.pd-expo__name').first().boundingBox())!.width).toBeGreaterThan(100);
  await expect(features.locator('.pd-hist__kind').filter({ hasText: /^(Dividend|Buy|Sell)$/ })).toHaveCount(0);
});

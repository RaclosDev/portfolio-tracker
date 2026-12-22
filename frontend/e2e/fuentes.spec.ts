import { expect, test } from '@playwright/test';

/* Las mismas letras que en producción: sin ellas las capturas y las medidas salen con las de reserva del sistema. */
const loaded = (family: string) => [...(globalThis as unknown as { document: { fonts: Iterable<{ family: string; status: string }> } }).document.fonts]
  .some((f) => f.family.replace(/"/g, '') === family && f.status === 'loaded');

test('la app carga Inter', async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo/lista/1');
  await expect.poll(() => page.evaluate(loaded, 'Inter Variable')).toBe(true);
});

test('la portada carga Inter y Anton', async ({ page }) => {
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/config') return route.fulfill({ json: { googleClientId: null, registrationEnabled: true } });
    if (path === '/api/auth/session/refresh') return route.fulfill({ status: 401, json: {} });
    return route.abort();
  });
  await page.goto('/');
  await expect.poll(() => page.evaluate(loaded, 'Anton')).toBe(true);
  await expect.poll(() => page.evaluate(loaded, 'Inter Variable')).toBe(true);
});

/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';

/** La portada con el servidor lento o caído: `config` decide qué contesta `/api/auth/config`. */
async function open(page: Page, config: () => Promise<{ status: number; json: unknown }>) {
  await page.route('**/api/**', async (route) => {
    if (new URL(route.request().url()).pathname !== '/api/auth/config') return route.fulfill({ status: 503, json: {} });
    return route.fulfill(await config());
  });
  await page.goto('/');
}
const enter = (page: Page) => page.locator('header a[href="/login"]:visible, nav a[href="/login"]:visible').first();

test('la portada sale sin esperar al servidor, y al contestar no se remonta', async ({ page }) => {
  let answer = () => {};
  const wait = new Promise<void>((done) => { answer = done; });
  await open(page, async () => { await wait; return { status: 200, json: { googleClientId: null, registrationEnabled: true } }; });
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.evaluate(() => { (document.querySelector('h1') as HTMLElement & { marca?: number }).marca = 1; });
  await enter(page).click();
  const dialog = page.locator('dialog.auth-dialog');
  await expect(dialog).toContainText('Conectando…');
  answer();
  await expect(dialog.getByRole('textbox').first()).toBeVisible();
  await expect(dialog.locator('.fam-access__title')).toBeFocused();
  expect(await page.evaluate(() => (document.querySelector('h1') as HTMLElement & { marca?: number }).marca)).toBe(1);
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
});

test('con el servidor caído la portada sigue ahí y el error sale en el acceso, con «Reintentar»', async ({ page }) => {
  let up = false;
  await open(page, async () => (up ? { status: 200, json: { googleClientId: null, registrationEnabled: true } } : { status: 503, json: {} }));
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await enter(page).click();
  const dialog = page.locator('dialog.auth-dialog');
  await expect(dialog).toContainText('No se puede conectar con el servidor.', { timeout: 15_000 });
  up = true;
  await dialog.getByRole('button', { name: 'Reintentar' }).click();
  await expect(dialog.getByRole('textbox').first()).toBeVisible();
});

test('con el registro cerrado, los botones pasan a «Entrar» cuando se sabe', async ({ page }) => {
  let answer: () => void = () => undefined;
  const gate = new Promise<void>((go) => { answer = go; });
  await open(page, async () => { await gate; return { status: 200, json: { googleClientId: null, registrationEnabled: false } }; });
  await expect(page.getByRole('link', { name: 'Crear mi cuenta gratis' })).toBeVisible();
  answer();
  await expect(page.getByRole('link', { name: 'Crear mi cuenta gratis' })).toHaveCount(0);
});

test('con una sesión apuntada no se enseña la portada mientras se comprueba', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('cartera.session', '1'); });
  await open(page, async () => { await new Promise((r) => setTimeout(r, 2_000)); return { status: 200, json: { googleClientId: null, registrationEnabled: true } }; });
  await page.waitForTimeout(1_200);
  await expect(page.locator('.fam-cta-row')).toHaveCount(0);
});

test('un enlace con ancla baja a su sección', async ({ page }) => {
  await open(page, async () => ({ status: 200, json: { googleClientId: null, registrationEnabled: true } }));
  await page.goto('/?x=1#funciones');
  await expect(page.locator('#funciones h2')).toBeInViewport();
});

test('pulsar un enlace a una sección nada más cargar llega a ella aunque la demo de encima crezca', async ({ page }) => {
  await open(page, async () => ({ status: 200, json: { googleClientId: null, registrationEnabled: true } }));
  await page.evaluate(() => { window.location.hash = 'pruebalo'; });
  await expect(page.locator('#como-funciona .wl-table')).toBeVisible();
  await page.waitForTimeout(1_000);
  const top = await page.locator('#pruebalo').evaluate((e) => e.getBoundingClientRect().y);
  const margin = await page.locator('#pruebalo').evaluate((e) => parseFloat(getComputedStyle(e).scrollMarginTop) + parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop || '0') || 0);
  expect(Math.abs(top - margin)).toBeLessThan(4);
});

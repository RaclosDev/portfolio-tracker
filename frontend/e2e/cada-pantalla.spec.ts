/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';

/* Lista y Cartera se abren por donde se dejaron al pasar de una a otra con los botones de navegación. */
const nav = (page: Page, name: 'Lista' | 'Cartera', isMobile: boolean) => (isMobile
  ? page.locator('.bottombar').getByRole('button', { name, exact: true })
  : name === 'Cartera' ? page.locator('.tabs [data-tour="portfolio"]') : page.locator('.list-menu__open'));
const y = (page: Page) => page.evaluate(() => Math.round(window.scrollY));
const barHidden = (page: Page) => page.evaluate(() => document.documentElement.classList.contains('topbar-hidden'));
/** Baja como una persona, en varios pasos, y espera a que se asiente. */
async function down(page: Page, to: number) {
  await page.evaluate((top) => window.scrollTo({ top: top / 2, behavior: 'instant' }), to);
  await page.waitForTimeout(60);
  await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), to);
  await page.waitForTimeout(100);
  expect(await y(page)).toBe(to);
}
async function open(page: Page) {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 420 });
  await page.goto('/demo/lista/4');
  await expect(page.locator('tr.row').first()).toBeVisible();
}
const inCartera = (page: Page) => expect(page.locator('.portfolio-history__svg')).toBeVisible();

test('ida y vuelta: la primera vez arriba y después donde estaba, con la cabecera a la vista', async ({ page, isMobile }) => {
  await open(page);
  await down(page, 300);
  await nav(page, 'Cartera', isMobile).click();
  await inCartera(page);
  expect(await y(page)).toBe(0);
  await down(page, 500);
  await nav(page, 'Lista', isMobile).click();
  await expect(page.locator('tr.row').first()).toBeAttached();
  await expect.poll(() => y(page)).toBe(300);
  await page.waitForTimeout(300);
  expect(await y(page)).toBe(300);
  expect(await barHidden(page)).toBe(false);
  await expect(nav(page, 'Lista', isMobile)).toBeFocused();
  await nav(page, 'Cartera', isMobile).click();
  await expect.poll(() => y(page)).toBe(500);
  expect(await barHidden(page)).toBe(false);
  if (!isMobile) return;
  // Bajar después la sigue escondiendo, y el icono de la pantalla abierta sube al principio.
  await page.evaluate(() => window.scrollTo({ top: 600, behavior: 'instant' }));
  await expect.poll(() => barHidden(page)).toBe(true);
  await nav(page, 'Cartera', isMobile).click();
  await expect.poll(() => y(page)).toBe(0);
});

test('otra lista no hereda la posición, y las pestañas de Cartera y «Atrás» siguen como estaban', async ({ page, isMobile }) => {
  await open(page);
  await down(page, 300);
  await nav(page, 'Cartera', isMobile).click();
  await inCartera(page);
  await page.goBack();
  await expect(page.locator('tr.row').first()).toBeAttached();
  await expect.poll(() => y(page)).toBe(300);
  if (isMobile) return;
  await nav(page, 'Cartera', isMobile).click();
  await inCartera(page);
  await down(page, 200);
  await page.getByRole('button', { name: 'Otras listas' }).click();
  await page.locator('.list-menu__item:not([aria-checked="true"])[role="menuitemradio"]').first().click();
  await expect(page).not.toHaveURL(/cartera|lista\/4$/);
  await expect.poll(() => y(page)).toBe(0);
});

test('tras volver a la lista, cerrar una ficha la deja donde estaba', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'en escritorio la ficha se abre en su fila');
  await open(page);
  await down(page, 300);
  await nav(page, 'Cartera', isMobile).click();
  await inCartera(page);
  await nav(page, 'Lista', isMobile).click();
  await expect.poll(() => y(page)).toBe(300);
  const index = await page.locator('tr.row').evaluateAll((rows) => rows.findIndex((r) => r.getBoundingClientRect().top > 130));
  await page.locator('tr.row').nth(index).locator('.name-btn').click();
  await expect(page.locator('.xp')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window.history.state as { dlg?: number }).dlg)).toBe(1);
  await page.goBack();
  await expect(page.locator('.xp')).toHaveCount(0);
  await expect.poll(() => y(page)).toBe(300);
});

test('un aviso manda sobre la posición recordada', async ({ page, isMobile }) => {
  await open(page);
  const symbolRow = page.locator('tr.row', { hasText: 'Inditex' });
  const end = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  await down(page, end);
  await nav(page, 'Cartera', isMobile).click();
  await inCartera(page);
  await down(page, 400);
  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'notification-open', url: '/demo/lista/4?valor=ITX.MC' } })));
  await expect(page.locator('.xp, dialog[open]').filter({ hasText: 'Inditex' }).first()).toBeVisible();
  await expect(page).toHaveURL(/\/demo\/lista\/4$/);
  if (isMobile) return expect(symbolRow.first()).toBeInViewport();
  // En escritorio la ficha llena la pantalla bajo su fila.
  await page.waitForTimeout(1200);
  await expect(page.locator('.xp')).toBeInViewport({ ratio: 0.5 });
});

/** Deja la lista como si sus datos aún no hubieran llegado: sin altura y con el esqueleto. */
const stall = (page: Page) => page.evaluate(() => {
  const style = document.createElement('style');
  style.id = 'sin-datos';
  style.textContent = '#contenido > * { display: none !important; }';
  document.head.append(style);
  document.getElementById('contenido')!.append(Object.assign(document.createElement('i'), { className: 'skel', id: 'hueso' }));
});
const arrive = (page: Page) => page.evaluate(() => { document.getElementById('sin-datos')!.remove(); document.getElementById('hueso')!.remove(); });

test('si los datos tardan, espera un poco a colocarse; si la persona ya ha tocado, no la mueve', async ({ page, isMobile }) => {
  await open(page);
  await down(page, 300);
  for (const touched of [false, true]) {
    await nav(page, 'Cartera', isMobile).click();
    await inCartera(page);
    await stall(page);
    await nav(page, 'Lista', isMobile).click();
    await page.waitForTimeout(150);
    expect(await y(page)).toBe(0);
    if (touched) await page.keyboard.press('Tab');
    await arrive(page);
    await page.waitForTimeout(300);
    expect(await y(page)).toBe(touched ? 0 : 300);
  }
});

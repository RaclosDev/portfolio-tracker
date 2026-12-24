import { expect, test, type Page } from '@playwright/test';
import { mockServer, SETTINGS } from './mockServer';

/* Ajustes: lo que no deja guardar, la guía con cambios, el modo privado y la regla de los umbrales. */
const dialog = (page: Page) => page.locator('dialog.dialog--settings');
async function settings(page: Page, section: string) {
  await page.getByRole('button', { name: 'Ajustes', exact: true }).first().click();
  await go(page, section);
}
async function go(page: Page, section: string) {
  const back = dialog(page).getByRole('button', { name: 'Volver', exact: true });
  if (await back.isVisible()) await back.click();
  await dialog(page).locator(`[data-section="${section}"]`).click();
}
const save = (page: Page) => dialog(page).getByRole('button', { name: 'Guardar', exact: true }).click();

test('un importe de 0 o una hora vacía se dice claro, en su apartado y con el foco en el campo', async ({ page }) => {
  const s = await mockServer(page);
  await page.goto('/');
  await settings(page, 'general');
  await dialog(page).getByLabel('Importe por defecto').fill('0');
  await go(page, 'tema');
  await save(page);
  await expect(dialog(page).getByRole('alert')).toHaveText('El importe por defecto tiene que ser mayor que cero.');
  await expect(dialog(page).getByLabel('Importe por defecto')).toBeFocused();
  await dialog(page).getByLabel('Importe por defecto').fill('3000');

  for (const [label, message, on] of [
    ['Silencio desde', 'Falta la hora a la que empieza el silencio.', 'Horas de silencio'],
    ['Silencio hasta', 'Falta la hora a la que acaba el silencio.', 'Horas de silencio'],
    ['Hora del resumen', 'Falta la hora del resumen diario.', 'Resumen diario'],
  ] as const) {
    await go(page, 'notificaciones');
    await dialog(page).getByLabel(label, { exact: true }).fill('');
    await go(page, 'tema');
    await save(page);
    await expect(dialog(page).getByRole('alert')).toHaveText(message);
    await expect(dialog(page).getByLabel(label, { exact: true })).toBeFocused();
    expect(s.calls.some((c) => c.path === '/api/settings' && c.method !== 'GET')).toBe(false);
    // Con el interruptor apagado no hace falta: vuelve la guardada.
    if (label === 'Silencio desde') await dialog(page).getByLabel(label, { exact: true }).fill('21:00');
    else await dialog(page).getByRole('switch', { name: on }).uncheck({ force: true });
  }
  await save(page);
  await expect(dialog(page)).toHaveCount(0);
  const sent = s.calls.find((c) => c.path === '/api/settings' && c.method !== 'GET')!.body as typeof SETTINGS;
  expect(sent.defaultInvest).toBe(3000);
  // Solo lo que cambia: las horas vaciadas con su interruptor apagado no van, y se quedan las guardadas.
  expect(sent.notifications).toEqual({ quietHours: false, quietFrom: '21:00', dailySummary: false });
});

test('«Ver la guía» con cambios sin guardar pregunta antes de perderlos', async ({ page }) => {
  await mockServer(page);
  await page.goto('/');
  await settings(page, 'general');
  await dialog(page).getByLabel('Importe por defecto').fill('3000');
  await dialog(page).getByRole('button', { name: 'Ver la guía' }).click();
  await page.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(dialog(page).getByLabel('Importe por defecto')).toHaveValue('3000');
  await dialog(page).getByRole('button', { name: 'Ver la guía' }).click();
  await page.getByRole('button', { name: 'Descartar', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
});

test('el resultado de «Comprobar ahora» queda a la vista, junto al botón', async ({ page }) => {
  await mockServer(page);
  await page.goto('/');
  await settings(page, 'notificaciones');
  const button = dialog(page).getByRole('button', { name: 'Comprobar ahora' });
  await button.click();
  const result = dialog(page).getByText('Comprobado: nada nuevo que avisar.');
  await expect(result).toBeInViewport({ ratio: 0.95 });
  const [a, b] = [(await button.boundingBox())!, (await result.boundingBox())!];
  expect(b.y - (a.y + a.height)).toBeLessThan(40);
});

test('la regla de umbrales aguanta la letra muy grande y los límites juntos, y se arrastra', async ({ page }) => {
  const s = await mockServer(page);
  const mine = { ...SETTINGS, fontSize: 'xlarge', bands: { veryNear: 5, near: 5, far: 6 } };
  s.intercept = async (route, path) => {
    if (path === '/api/settings') { await route.fulfill({ json: mine }); return true; }
    if (path !== '/api/bootstrap') return false;
    const list = { id: 1, name: 'Mi lista', itemCount: 0 };
    await route.fulfill({ json: { settings: mine, lists: [list], visited: [], touchedOrders: [], listId: 1, prefs: {},
      watchlist: { list, rows: [], fx: {}, settings: mine, generatedAt: new Date().toISOString() },
      portfolio: { operations: [], quotes: {}, fx: { EUR: 1 }, fxStale: [], instruments: [], generatedAt: new Date().toISOString() } } });
    return true;
  };
  await page.goto('/');
  await settings(page, 'estados');
  const knob = page.locator('.bands__knob');
  for (let i = 0; i < 3; i++) expect(await knob.nth(i).evaluate((e: HTMLElement) => [e.offsetWidth, e.offsetHeight])).toEqual([16, 16]);
  await expect(page.locator('.bands__value:visible')).toHaveCount(1);
  // «Muy cerca» está debajo de «Cerca»: tirando hacia la izquierda se mueve el primero; hacia la derecha, el segundo.
  const drag = async (i: number, dx: number) => {
    const b = (await knob.nth(i).boundingBox())!;
    await page.mouse.move(b.x + 8, b.y + 8);
    await page.mouse.down();
    await page.mouse.move(b.x + 8 + dx, b.y + 8, { steps: 5 });
    await page.mouse.up();
  };
  const at = async (i: number) => Number(await page.getByRole('slider').nth(i).getAttribute('aria-valuenow'));
  await drag(0, -30);
  expect(await at(0)).toBeLessThan(5);
  expect(await at(1)).toBe(5);
  await expect(page.locator('[data-edge="veryNear"] .bands__value')).toBeVisible();
  await page.getByRole('slider').nth(2).press('PageUp');
  expect(await at(2)).toBe(11);
});

test('con el modo privado, editar un valor no enseña el importe ni las acciones, y llega a la otra pestaña', async ({ page, context, isMobile }) => {
  test.skip(isMobile, 'el formulario es el mismo');
  await page.goto('/demo/lista/2');
  const other = await context.newPage();
  await other.goto('/demo/lista/2');
  const net = other.locator('tbody tr.row .col-net .num');
  await expect(net.filter({ hasText: /\d/ })).not.toHaveCount(0);
  await page.getByRole('button', { name: /^Modo privado/ }).click();
  await expect(net.filter({ hasText: /\d/ })).toHaveCount(0);
  expect(await other.locator('.col-shares [title]').count()).toBe(0);

  await other.locator('tbody tr.row').first().getByRole('button', { name: /^Editar/ }).click();
  const more = other.locator('dialog[open] summary').first();
  if (!(await other.locator('#inv').isVisible())) await more.click();
  for (const id of ['#inv', '#sh']) {
    await expect(other.locator(id)).toHaveAttribute('data-private', 'true');
    await expect(other.locator(id)).not.toHaveAttribute('placeholder', /\d/);
  }
  await expect(other.locator('.field:has(#sh) .field__help')).toHaveText('Automático');
});

test('al borrar la cuenta en la app de Android, el widget se desconecta', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'solo en la app');
  const s = await mockServer(page);
  s.intercept = async (route, path) => {
    if (path !== '/api/users/me/delete') return false;
    await route.fulfill({ status: 204 });
    return true;
  };
  await page.addInitScript(() => {
    sessionStorage.setItem('watchlist.androidApp', '1');
    localStorage.setItem('watchlist.androidAppVersion', '9999');
  });
  const intents: string[] = [];
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.enable');
  cdp.on('Page.frameRequestedNavigation', (e) => intents.push(e.url));
  await page.goto('/');
  await settings(page, 'cuenta');
  await page.getByRole('button', { name: 'Borrar cuenta…' }).click();
  await page.locator('#delete-account-password').fill('la-de-siempre-larga');
  await page.getByRole('button', { name: 'Borrar definitivamente' }).click();
  await expect.poll(() => intents.some((u) => u.startsWith('intent://widget?desconectar=1'))).toBe(true);
});

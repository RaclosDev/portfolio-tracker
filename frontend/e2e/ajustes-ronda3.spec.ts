import { expect, test, type Page } from '@playwright/test';
import { mockServer, SETTINGS, USER, type Server } from './mockServer';

/* Cerrar sesión con algo a medio escribir o sin que el servidor conteste, y lo que se ve tras guardar los ajustes. */
const dialog = (page: Page) => page.locator('dialog.dialog--settings');
const confirm = (page: Page) => page.locator('dialog[open]').last();
const button = (page: Page, name: string | RegExp) => dialog(page).getByRole('button', { name, exact: true });
const did = (s: Server, method: string, path: string) => s.calls.filter((c) => c.method === method && c.path === path).length;

/** Lo que pregunta el navegador al irse: se cancela siempre, que es lo que dejaba la app a la vista. */
function cancelLeaving(page: Page) {
  const asked: string[] = [];
  page.on('dialog', (d) => { asked.push(d.type()); void d.dismiss(); });
  return asked;
}
async function open(page: Page, section: string) {
  await page.getByRole('button', { name: 'Ajustes', exact: true }).first().click();
  await go(page, section);
}
async function go(page: Page, section: string) {
  const back = button(page, 'Volver');
  if (await back.isVisible()) await back.click();
  // La cuenta: arriba con el correo en el escritorio, un apartado más en el móvil.
  await (section === 'cuenta' ? dialog(page).getByRole('button', { name: /cuenta$/i }) : dialog(page).locator(`[data-section="${section}"]`)).click();
}
async function writeSomething(page: Page) {
  await open(page, 'general');
  await dialog(page).getByLabel('Importe por defecto').fill('9');
}

test('bloqueada y con algo a medias, cerrar sesión no destapa la app en ningún momento', async ({ page }) => {
  const s = await mockServer(page);
  const asked = cancelLeaving(page);
  await page.goto('/');
  await writeSomething(page);
  await page.evaluate((account) => {
    localStorage.setItem('cartera.bloqueo', JSON.stringify({ credentialId: 'AAAA', account, minutes: 0 }));
    document.dispatchEvent(new Event('visibilitychange'));
  }, USER.id);
  const lock = page.locator('.app-lock');
  await expect(lock).toBeVisible();
  // La página nueva tarda en llegar, y mientras tanto la propia página apunta si se ha visto algo (Playwright no puede
  // mirarla durante una navegación).
  await page.evaluate(() => window.setInterval(() => {
    const covered = !!document.querySelector('.app-lock[open]') && getComputedStyle(document.getElementById('root')!).visibility === 'hidden';
    const key = covered ? 'prueba.tapada' : 'prueba.destapada';
    localStorage.setItem(key, String(Number(localStorage.getItem(key) ?? 0) + 1));
  }, 20));
  let release = () => {};
  const wait = new Promise<void>((done) => { release = done; });
  await page.route((url) => url.pathname === '/', async (route) => { await wait; await route.fallback(); });
  await lock.getByRole('button', { name: 'Cerrar sesión' }).click();
  // Con algo a medias avisa antes.
  await lock.getByRole('button', { name: 'Cerrar sesión sin guardar' }).click();
  await expect.poll(() => did(s, 'POST', '/api/auth/session/logout')).toBe(1);
  await page.waitForTimeout(800);
  s.intercept = async (route, path) => {
    if (path !== '/api/auth/session/refresh') return false;
    await route.fulfill({ status: 401, json: {} });
    return true;
  };
  release();
  // Ya en la entrada, no queda el bloqueo de la cuenta de antes.
  await expect(lock).toHaveCount(0);
  await expect(async () => expect(await page.evaluate(() => localStorage.getItem('cartera.bloqueo'))).toBeNull()).toPass();
  const seen = await page.evaluate(() => [localStorage.getItem('prueba.destapada'), Number(localStorage.getItem('prueba.tapada'))] as const);
  expect(seen[0]).toBeNull();
  expect(seen[1]).toBeGreaterThan(20);
  expect(asked).toEqual([]);
});

for (const [name, accept] of [['Cerrar sesión', 'Cerrar sesión'], ['Cerrar todas', 'Cerrar todas']] as const) {
  test(`«${name}» con cambios sin guardar pregunta una vez y antes de cerrarla`, async ({ page }) => {
    const s = await mockServer(page);
    const asked = cancelLeaving(page);
    await page.goto('/');
    await writeSomething(page);
    await go(page, 'cuenta');
    await button(page, name).click();
    await expect(confirm(page).getByRole('heading')).toHaveText('¿Descartar los cambios?');
    await confirm(page).getByRole('button', { name: 'Seguir editando' }).click();
    await page.waitForTimeout(200);
    expect(did(s, 'POST', '/api/auth/session/logout')).toBe(0);
    await expect(button(page, 'Guardar')).toBeVisible();

    await button(page, name).click();
    await confirm(page).getByRole('button', { name: accept, exact: true }).click();
    await expect.poll(() => did(s, 'POST', '/api/auth/session/logout')).toBe(1);
    await expect(dialog(page)).toHaveCount(0);
    expect(asked).toEqual([]);
  });
}

test('borrar la cuenta con cambios sin guardar tampoco deja la pantalla puesta', async ({ page }) => {
  const s = await mockServer(page);
  const asked = cancelLeaving(page);
  await page.goto('/');
  await writeSomething(page);
  await go(page, 'cuenta');
  await button(page, 'Borrar cuenta…').click();
  await page.getByLabel('Tu contraseña, para confirmar').fill('la-de-siempre-larga');
  await page.getByRole('button', { name: 'Borrar definitivamente' }).click();
  await expect.poll(() => did(s, 'POST', '/api/users/me/delete')).toBe(1);
  await expect(dialog(page)).toHaveCount(0);
  expect(asked).toEqual([]);
});

test('lo guardado se queda aunque la petición siguiente falle', async ({ page }) => {
  const s = await mockServer(page);
  let down = false;
  s.intercept = async (route, path, method) => {
    if (path !== '/api/settings' || (method === 'GET' && !down)) return false;
    if (method === 'PATCH') { down = true; await route.fulfill({ json: { ...SETTINGS, ...route.request().postDataJSON() } }); }
    else await route.fulfill({ status: 500, json: {} });
    return true;
  };
  await page.goto('/');
  await open(page, 'tema');
  await dialog(page).getByLabel('Tema', { exact: true }).selectOption('dark');
  await button(page, 'Guardar').click();
  await expect(dialog(page)).toHaveCount(0);
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  expect(await theme()).toBe('dark');
  await open(page, 'tema');
  await expect(dialog(page).getByLabel('Tema', { exact: true })).toHaveValue('dark');
  await expect(button(page, 'Guardar')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  expect(await theme()).toBe('dark');
});

test('si la sesión no se puede cerrar, este navegador sigue recibiendo los avisos', async ({ page }) => {
  const s = await mockServer(page);
  let registered = true;
  s.intercept = async (route, path) => {
    const json = async (data: unknown, status = 200) => { await route.fulfill({ status, json: data }); return true; };
    if (path === '/api/push/key') return json({ publicKey: 'BAAA', enabled: true, nativeEnabled: false });
    if (path === '/api/push/devices/here') return json({ id: registered ? 1 : null });
    if (path === '/api/push/unsubscribe') { registered = false; return json({ ok: true }); }
    if (path === '/api/push/subscribe') { registered = true; return json({ ok: true }, 201); }
    if (path === '/api/auth/session/logout') return json({ error: 'No' }, 503);
    return false;
  };
  await page.addInitScript(() => {
    let endpoint: string | null = 'https://push.example/1';
    const sub = () => endpoint && { endpoint, toJSON: () => ({ endpoint, keys: { p256dh: 'a', auth: 'b' } }), unsubscribe: async () => { endpoint = null; return true; } };
    const registration = { pushManager: { getSubscription: async () => sub() }, getNotifications: async () => [] };
    Object.defineProperties(navigator.serviceWorker, {
      getRegistration: { value: async () => registration }, register: { value: async () => registration }, ready: { value: Promise.resolve(registration) },
    });
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
  });
  await page.goto('/');
  await open(page, 'cuenta');
  await button(page, 'Cerrar sesión').click();
  await confirm(page).getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  expect(did(s, 'POST', '/api/push/unsubscribe')).toBe(1);
  expect(registered).toBe(true);
  await go(page, 'notificaciones');
  await expect(button(page, 'Desactivar en este dispositivo')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('watchlist.avisos.reactivar'))).toBeNull();
});

test('en tableta, ni las llaves de acceso ni los umbrales se aprietan', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Es de anchos de tableta');
  const s = await mockServer(page);
  let fontSize = 'normal';
  s.intercept = async (route, path) => {
    if (path === '/api/users/me/passkeys') { await route.fulfill({ json: [{ id: 1, name: 'Windows Hello', createdAt: '2026-12-01T10:00:00Z', lastUsedAt: null }] }); return true; }
    if (path === '/api/settings') { await route.fulfill({ json: { ...SETTINGS, fontSize } }); return true; }
    return false;
  };
  await page.setViewportSize({ width: 768, height: 1024 });
  for (fontSize of ['normal', 'large', 'xlarge']) {
    await page.goto('/');
    await open(page, 'cuenta');
    if (fontSize !== 'normal') await expect(page.locator('html')).toHaveAttribute('data-font', fontSize);
    const keys = dialog(page).locator('.setting-row').filter({ hasText: 'Llaves de acceso' }).locator('.setting-row__label');
    await expect(dialog(page).locator('.passkeys__list')).toBeVisible();
    expect((await keys.boundingBox())!.width).toBeGreaterThan(300);
    if (fontSize === 'normal') continue;
    await go(page, 'estados');
    const lines = await dialog(page).locator('.bands__range-text').evaluateAll((els) => els.map((e) => {
      const range = document.createRange();
      range.selectNodeContents(e);
      return new Set(Array.from(range.getClientRects(), (r) => Math.round(r.top))).size;
    }));
    expect(lines).toEqual(lines.map(() => 1));
  }
});

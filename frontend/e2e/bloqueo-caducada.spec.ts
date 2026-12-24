/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { mockServer, USER } from './mockServer';

/* La app bloqueada y la sesión caducada a la vez: el bloqueo responde siempre y el aviso espera a que se desbloquee. */
async function start(page: Page) {
  const s = await mockServer(page);
  let signedIn = true;
  s.intercept = async (route, path) => {
    if (path === '/api/auth/password/login') signedIn = true;
    if (signedIn || path === '/api/auth/config' || path.endsWith('/logout')) return false;
    await route.fulfill({ status: 401, json: { error: 'Tienes que iniciar sesión' } });
    return true;
  };
  await page.goto('/cartera/registro');
  await expect(page.getByRole('button', { name: 'Añadir operación' }).first()).toBeVisible();
  await page.evaluate(() => {
    const data = new Uint8Array(37);
    data[32] = 5;
    Object.defineProperty(navigator.credentials, 'get', { configurable: true, value: () => ('huella' in window
      ? Promise.resolve({ response: { authenticatorData: data.buffer } })
      : Promise.reject(new DOMException('x', 'NotAllowedError'))) });
    // Bloqueada, nada de la app a la vista en ningún momento.
    window.setInterval(() => {
      if (!document.querySelector('.app-lock')) return;
      const seen = getComputedStyle(document.getElementById('root')!).visibility !== 'hidden'
        || Array.from(document.querySelectorAll('dialog[open]:not(.app-lock)')).some((d) => getComputedStyle(d).visibility !== 'hidden');
      if (seen) Object.assign(window, { destapada: true });
    }, 20);
  });
  return { s, expire: () => { signedIn = false; } };
}
const lockIt = (page: Page) => page.evaluate((account) => {
  localStorage.setItem('cartera.bloqueo', JSON.stringify({ credentialId: 'AAAA', minutes: 5, account }));
  sessionStorage.setItem('cartera.bloqueo.visto', String(Date.now() - 3_600_000));
  document.dispatchEvent(new Event('visibilitychange'));
}, USER.id);
/** Algo pide datos y el servidor dice que ya no hay sesión. */
const lose = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('watchlist:sin-sesion')));
async function write(page: Page) {
  await page.getByRole('button', { name: 'Añadir operación' }).first().click();
  const form = page.locator('dialog[open]');
  await form.locator('summary').filter({ hasText: 'Más' }).click();
  await form.getByLabel('Acciones', { exact: true }).fill('123');
}
const lockOf = (page: Page) => page.locator('.app-lock');
const expiredOf = (page: Page) => page.locator('.dialog--expired');

for (const order of ['antes', 'después']) test(`caduca ${order} de bloquearse con un formulario a medias: se desbloquea, se entra y sigue escrito`, async ({ page }) => {
  const { expire } = await start(page);
  await write(page);
  if (order === 'antes') {
    expire();
    await lose(page);
    await expect(expiredOf(page)).toBeVisible();
    await lockIt(page);
  } else {
    await lockIt(page);
    await expect(lockOf(page)).toBeVisible();
    expire();
    await lose(page);
  }
  await expect(lockOf(page).getByRole('status')).toContainText('No se ha podido desbloquear');
  await page.waitForTimeout(800);
  await expect(expiredOf(page)).toHaveCount(0);
  await page.evaluate(() => Object.assign(window, { huella: true }));
  await lockOf(page).getByRole('button', { name: 'Desbloquear' }).click({ timeout: 5_000 });
  await expect(lockOf(page)).toHaveCount(0);
  const expired = expiredOf(page);
  await expired.getByLabel('Email', { exact: true }).fill(USER.email);
  await expired.getByLabel('Contraseña', { exact: true }).fill('la-de-siempre-larga');
  await expired.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(expired).toHaveCount(0);
  await expect(page.locator('dialog[open]').getByLabel('Acciones', { exact: true })).toHaveValue('123');
  expect(await page.evaluate(() => 'destapada' in window)).toBe(false);
});

test('bloqueada con un formulario a medias, «Atrás» no pregunta encima ni lo cierra', async ({ page }) => {
  await start(page);
  await write(page);
  await lockIt(page);
  await expect(lockOf(page).getByRole('status')).toContainText('No se ha podido desbloquear');
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => window.history.back());
    await page.waitForTimeout(400);
    expect(await page.locator('dialog[open]').count()).toBe(2);
  }
  await page.evaluate(() => Object.assign(window, { huella: true }));
  await lockOf(page).getByRole('button', { name: 'Desbloquear' }).click({ timeout: 5_000 });
  await expect(lockOf(page)).toHaveCount(0);
  await expect(page.locator('dialog[open]').getByLabel('Acciones', { exact: true })).toHaveValue('123');
  await page.evaluate(() => window.history.back());
  await expect(page.getByText('¿Descartar los cambios?')).toBeVisible();
});

test('bloqueada, caducada y con algo a medias, «Cerrar sesión» responde', async ({ page }) => {
  const { s, expire } = await start(page);
  await write(page);
  await lockIt(page);
  expire();
  await lose(page);
  await page.waitForTimeout(800);
  await lockOf(page).getByRole('button', { name: 'Cerrar sesión' }).click({ timeout: 5_000 });
  await expect(lockOf(page).getByRole('status')).toHaveText('Hay cambios sin guardar que se perderán.');
  expect(s.calls.some((c) => c.path === '/api/auth/session/logout')).toBe(false);
  await lockOf(page).getByRole('button', { name: 'Cerrar sesión sin guardar' }).click();
  await expect.poll(() => s.calls.some((c) => c.path === '/api/auth/session/logout')).toBe(true);
});

test('bloqueada y sin nada a medias, al caducar sale la entrada; al volver a entrar pide la huella', async ({ page }) => {
  const { expire } = await start(page);
  await lockIt(page);
  await expect(lockOf(page)).toBeVisible();
  expire();
  await lose(page);
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.getByLabel('Email', { exact: true }).fill(USER.email);
  await page.getByLabel('Contraseña', { exact: true }).fill('la-de-siempre-larga');
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(lockOf(page)).toBeVisible();
  await expect(page.locator('#root')).toBeHidden();
});

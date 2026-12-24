/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS, USER } from './mockServer';

/* Lo que aún no se ha guardado no se pierde al caducar la sesión, y al cerrarla se avisa. */
const KEY = 'watchlist.cartera.orden.abiertas';
const buy = (id: number, ticker: string, price: number) => ({
  id, date: '2026-01-02', ticker, type: 'buy', shares: 10, price, fees: 0, fxRate: 1, amountEur: -10 * price, withholdingEs: null, withholdingForeign: null,
  splitRatio: null, broker: 'ING', notes: null, needsReview: false, source: 'manual', sourceRef: null, lotRef: null, dayOrder: null, version: 0,
});

async function start(page: Page) {
  const account = { prefs: { [KEY]: { id: 'latente', dir: 'desc' } } as Record<string, unknown>, signedIn: true, failing: false };
  const s = await mockServer(page);
  s.ops.push(buy(1, 'AAA', 5) as never, buy(2, 'BBB', 9) as never);
  s.intercept = async (route, path, method) => {
    if (path === '/api/auth/password/login') account.signedIn = true;
    if (!account.signedIn && path !== '/api/auth/config') { await route.fulfill({ status: 401, json: { error: 'Tienes que iniciar sesión' } }); return true; }
    if (path === '/api/bootstrap') {
      const list = { id: 1, name: 'Mi lista', itemCount: 0 };
      await route.fulfill({ json: { settings: SETTINGS, lists: [list], visited: [], touchedOrders: [], listId: 1,
        watchlist: { list, rows: [], fx: {}, settings: SETTINGS, generatedAt: new Date().toISOString() }, portfolio: portfolio(s), prefs: account.prefs } });
      return true;
    }
    if (path !== '/api/prefs') return false;
    if (method === 'PATCH' && account.failing) { await route.fulfill({ status: 429, json: { error: 'Espera' } }); return true; }
    if (method === 'PATCH') Object.assign(account.prefs, route.request().postDataJSON());
    await route.fulfill({ json: account.prefs });
    return true;
  };
  await page.goto('/cartera/abiertas');
  await expect(page.locator('th button').first()).toBeVisible();
  await page.evaluate(() => Object.assign(window, { viva: true }));
  return { account, s };
}
const saved = (account: { prefs: Record<string, unknown> }) => JSON.stringify(account.prefs[KEY]);
async function signIn(page: Page) {
  const expired = page.getByRole('dialog', { name: 'Tu sesión ha caducado' });
  await expect(expired).toBeVisible({ timeout: 15_000 });
  await expired.getByLabel('Email', { exact: true }).fill(USER.email);
  await expired.getByLabel('Contraseña', { exact: true }).fill('la-de-siempre-larga');
  await expired.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(expired).toBeHidden();
}
async function openAccount(page: Page) {
  await page.getByRole('button', { name: 'Ajustes' }).first().click();
  const settings = page.locator('.dialog--settings');
  await settings.getByRole('button', { name: /cuenta$/i }).click();
  return settings;
}

test('la sesión caduca con algo sin guardar: se vuelve a entrar encima y se guarda', async ({ page }) => {
  const { account } = await start(page);
  account.signedIn = false;
  await page.locator('th button').first().click();
  await signIn(page);
  await expect.poll(() => saved(account), { timeout: 15_000 }).not.toContain('latente');
  expect(await page.evaluate(() => 'viva' in window)).toBe(true);
});

test('si otra pestaña ve antes que la sesión ha caducado, esta no se recarga y acaba guardando', async ({ page }) => {
  const { account } = await start(page);
  account.failing = true;
  await page.locator('th button').first().click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('watchlist.preferencias.pendientes') ?? '')).toContain('orden.abiertas');
  account.signedIn = false;
  await page.evaluate(() => {
    const key = 'watchlist.auth-changed';
    for (const k of ['cartera.session', 'watchlist.preferencias.pendientes']) localStorage.removeItem(k);
    localStorage.setItem(key, 'anonymous');
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue: 'u-1', newValue: 'anonymous' }));
  });
  account.failing = false;
  await signIn(page);
  expect(await page.evaluate(() => 'viva' in window)).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem('watchlist.auth-changed'))).toBe('u-1');
  await expect.poll(async () => { await page.evaluate(() => window.dispatchEvent(new Event('online'))); return saved(account); }, { timeout: 15_000 }).not.toContain('latente');
});

test('cerrar sesión avisa de lo que se perdería; si se guarda a tiempo, no', async ({ page }) => {
  const { account, s } = await start(page);
  account.failing = true;
  await page.locator('th button').first().click();
  const settings = await openAccount(page);
  await settings.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
  const ask = page.getByRole('dialog', { name: '¿Descartar los cambios?' });
  await expect(ask).toContainText('Hay cambios sin guardar que se perderán.', { timeout: 10_000 });
  await expect(page.getByText('Tus datos se quedan guardados')).toHaveCount(0);
  await ask.getByRole('button', { name: 'Seguir editando' }).click();
  account.failing = false;
  await settings.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
  const normal = page.getByRole('dialog', { name: 'Cerrar sesión' });
  await expect(normal).toContainText('Tus datos se quedan guardados', { timeout: 10_000 });
  expect(saved(account)).not.toContain('latente');
  await normal.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect.poll(() => s.calls.some((c) => c.path === '/api/auth/session/logout')).toBe(true);
});

test('desde la pantalla de bloqueo también avisa antes de perderlo', async ({ page }) => {
  const { account, s } = await start(page);
  account.failing = true;
  await page.locator('th button').first().click();
  await page.evaluate(() => {
    localStorage.setItem('cartera.bloqueo', JSON.stringify({ credentialId: 'AAAA', minutes: 5, account: 'u-1' }));
    sessionStorage.setItem('cartera.bloqueo.visto', String(Date.now() - 3_600_000));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const lock = page.locator('.app-lock');
  await lock.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(lock.getByRole('status')).toHaveText('Hay cambios sin guardar que se perderán.', { timeout: 10_000 });
  expect(s.calls.some((c) => c.path === '/api/auth/session/logout')).toBe(false);
  await lock.getByRole('button', { name: 'Cerrar sesión sin guardar' }).click();
  await expect.poll(() => s.calls.some((c) => c.path === '/api/auth/session/logout')).toBe(true);
});

test('cerrar sesión sin red no la cierra, y lo dice', async ({ page, context }) => {
  const { s } = await start(page);
  const settings = await openAccount(page);
  const answer = s.intercept!;
  s.intercept = async (route) => { await route.abort('internetdisconnected'); return true; };
  await context.setOffline(true);
  await settings.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
  await page.getByRole('dialog', { name: 'Cerrar sesión' }).getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(settings.getByRole('alert')).toContainText('No se pudo cerrar la sesión');
  expect(await page.evaluate(() => 'viva' in window)).toBe(true);
  s.intercept = answer;
  await context.setOffline(false);
  // Sigue abierta: al volver la red, la app sigue con sus datos, también al recargar.
  await page.reload();
  await expect(page.locator('th button').first()).toBeVisible({ timeout: 15_000 });
});

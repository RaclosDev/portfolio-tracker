/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS, type Server, USER } from './mockServer';

/** Se va de la app y vuelve al cabo de `ms`. */
async function leaveFor(page: Page, ms: number) {
  await page.evaluate((away) => {
    const w = window as unknown as { __hidden: boolean; __skew: number };
    const set = (hidden: boolean) => { w.__hidden = hidden; document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); };
    set(true);
    w.__skew += away;
    set(false);
  }, ms);
}

async function open(page: Page): Promise<Server> {
  await page.addInitScript(() => {
    const w = window as unknown as { __hidden: boolean; __skew: number };
    w.__hidden = false;
    w.__skew = 0;
    const now = Date.now.bind(Date);
    Date.now = () => now() + w.__skew;
    Object.defineProperty(document, 'visibilityState', { get: () => (w.__hidden ? 'hidden' : 'visible') });
    Object.defineProperty(document, 'hidden', { get: () => w.__hidden });
  });
  const s = await mockServer(page);
  await page.goto('/lista/1');
  await expect(page.getByText('Apunta a qué precio quieres comprar o vender')).toBeVisible();
  await page.waitForTimeout(1500);
  s.calls.length = 0;
  return s;
}
const first = (s: Server, name: string) => {
  const list = { id: 1, name, itemCount: 0 };
  return { settings: SETTINGS, lists: [list], visited: [], touchedOrders: [], listId: 1, watchlist: { list, rows: [], fx: {}, settings: SETTINGS, generatedAt: new Date().toISOString() }, portfolio: portfolio(s), prefs: {} };
};
const APART = ['/api/settings', '/api/lists', '/api/prefs', '/api/visited', '/api/portfolio', '/api/lists/1/watchlist'];
const count = (s: Server, path: string) => s.calls.filter((c) => c.method === 'GET' && c.path === path).length;

test('volver tras un rato pide la pantalla de una vez y enseña lo nuevo', async ({ page }) => {
  const s = await open(page);
  s.intercept = async (route, path) => {
    if (path !== '/api/bootstrap') return false;
    await new Promise((r) => setTimeout(r, 700));
    await route.fulfill({ json: first(s, 'Cambiada en el móvil') });
    return true;
  };
  await leaveFor(page, 3600_000);
  await page.waitForTimeout(600);
  // Mientras llega, nada más pide lo mismo.
  expect(APART.filter((p) => count(s, p))).toEqual([]);
  await expect(page.getByText('Cambiada en el móvil').first()).toBeVisible();
  expect(count(s, '/api/bootstrap')).toBe(1);
  expect(['/api/settings', '/api/lists', '/api/prefs', '/api/visited', '/api/portfolio'].filter((p) => count(s, p))).toEqual([]);
});

test('volver enseguida no repite los ajustes ni las listas', async ({ page }) => {
  const s = await open(page);
  await leaveFor(page, 10_000);
  await expect.poll(() => count(s, '/api/lists/1/watchlist')).toBeGreaterThan(0);
  expect(count(s, '/api/bootstrap') + count(s, '/api/settings') + count(s, '/api/lists')).toBe(0);
});

test('si la petición conjunta falla, cada cosa se pide por su cuenta', async ({ page }) => {
  const s = await open(page);
  s.intercept = async (route, path) => {
    if (path !== '/api/bootstrap') return false;
    await route.fulfill({ status: 503, json: {} });
    return true;
  };
  await leaveFor(page, 3600_000);
  await expect.poll(() => count(s, '/api/lists')).toBe(1);
  await expect.poll(() => count(s, '/api/portfolio')).toBeGreaterThan(0);
});

test('un guardado hecho mientras tanto no lo pisa la respuesta anterior', async ({ page }) => {
  const s = await open(page);
  let answer = () => {};
  s.intercept = async (route, path) => {
    if (path !== '/api/bootstrap') return false;
    await new Promise<void>((go) => { answer = go; });
    await route.fulfill({ json: first(s, 'De antes de guardar') });
    return true;
  };
  await leaveFor(page, 3600_000);
  await expect.poll(() => count(s, '/api/bootstrap')).toBe(1);
  // Una preferencia de la cuenta, como cualquier otro guardado.
  await page.getByRole('button', { name: 'Ajustes' }).first().click();
  const dialog = page.locator('dialog.dialog--settings');
  await dialog.locator('[data-section="general"]').click();
  await dialog.getByRole('switch', { name: 'Patrimonio' }).dispatchEvent('click');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect.poll(() => s.calls.some((c) => c.method !== 'GET' && c.path === '/api/settings')).toBe(true);
  answer();
  await page.waitForTimeout(700);
  await expect(page.getByText('De antes de guardar')).toHaveCount(0);
});

test('si al volver la sesión ya es de otra cuenta, no se enseña lo suyo con la de antes', async ({ page }) => {
  const s = await open(page);
  s.intercept = async (route, path) => {
    if (path === '/api/users/me') { await route.fulfill({ json: { ...USER, id: 'u-2', email: 'otra@example.com' } }); return true; }
    if (path === '/api/bootstrap') { await route.fulfill({ json: first(s, 'Lista de otra cuenta') }); return true; }
    return false;
  };
  const reloaded = page.waitForEvent('framenavigated');
  const seen = page.evaluate(() => localStorage.getItem('watchlist.primeraPantalla') ?? '');
  expect(await seen).not.toContain('Lista de otra cuenta');
  await leaveFor(page, 3600_000).catch(() => undefined);
  await reloaded;
  expect(await page.evaluate(() => localStorage.getItem('watchlist.auth-changed'))).toBeTruthy();
});

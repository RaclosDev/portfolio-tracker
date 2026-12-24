/// <reference lib="dom" />
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS } from './mockServer';

/* Abrir la app sin conexión: el service worker da la página guardada y la app, los últimos datos de la cuenta. */
test.use({ serviceWorkers: 'allow' });

const lists = [{ id: 1, name: 'Mi lista', itemCount: 0 }, { id: 2, name: 'Bancos', itemCount: 0 }];

async function visit(page: Page) {
  const s = await mockServer(page);
  s.intercept = async (route, path) => {
    const view = (id: number) => ({ list: lists[id - 1], rows: [], fx: {}, settings: SETTINGS, generatedAt: new Date().toISOString() });
    const id = Number(/^\/api\/lists\/(\d+)\/watchlist$/.exec(path)?.[1]);
    if (id) { await route.fulfill({ json: view(id) }); return true; }
    if (path === '/api/lists') { await route.fulfill({ json: lists }); return true; }
    if (path !== '/api/bootstrap') return false;
    await route.fulfill({ json: { settings: SETTINGS, lists, visited: [], touchedOrders: [], listId: 1, watchlist: view(1), portfolio: portfolio(s), prefs: {} } });
    return true;
  };
  await page.goto('/lista/1');
  await expect(page.getByText('Apunta a qué precio quieres comprar o vender')).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  return s;
}
/** Se deja la app: es cuando pide guardarse. */
async function leave(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => page.evaluate(async () => !!(await (await caches.open('app-sin-conexion')).match('/')))).toBe(true);
}
async function cutNetwork(page: Page, context: BrowserContext) {
  await page.unroute('**/api/**');
  await page.route('**/api/**', (route) => route.abort('internetdisconnected'));
  // Ni de la caché del navegador: los ficheros tienen que salir de lo guardado.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.clearBrowserCache');
  await context.setOffline(true);
}

test('sin conexión se abre con los últimos datos, también tras cambiar de lista', async ({ page, context }) => {
  await visit(page);
  await page.goto('/lista/2');
  await expect(page).toHaveTitle(/Bancos/);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('watchlist.primeraPantalla')?.includes('"listId":2'))).toBe(true);
  await leave(page);
  await cutNetwork(page, context);
  const other = await context.newPage();
  await other.route('**/api/**', (route) => route.abort('internetdisconnected'));
  await other.goto('/?app=android');
  await expect(other.getByText('Sin conexión').first()).toBeVisible();
  await expect(other).toHaveTitle(/Bancos/);
  await expect(other.getByText('Apunta a qué precio quieres comprar o vender')).toBeVisible();
});

test('elegir sin conexión una lista que no se había abierto no deja la app sin abrir después', async ({ page, context }) => {
  await visit(page);
  await leave(page);
  await cutNetwork(page, context);
  const other = await context.newPage();
  await other.route('**/api/**', (route) => route.abort('internetdisconnected'));
  await other.goto('/lista/2');
  await expect(other).toHaveTitle(/Bancos/);
  await expect(other.getByText('No se pudo cargar la lista.')).toBeVisible();
  await other.goto('/cartera');
  await expect(other).toHaveTitle(/Cartera/);
  await expect(other.getByText('No se puede conectar con el servidor')).toHaveCount(0);
});

test('con red, abrir otra lista no enseña antes la de la copia', async ({ page }) => {
  const s = await visit(page);
  const answer = s.intercept!;
  s.intercept = async (route, path, method) => {
    if (/bootstrap|watchlist$/.test(path)) await new Promise((go) => { setTimeout(go, 800); });
    return answer(route, path, method);
  };
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { titulos: seen });
    new MutationObserver(() => { if (seen.at(-1) !== document.title) seen.push(document.title); }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.goto('/lista/2');
  await expect(page.getByText('Apunta a qué precio quieres comprar o vender')).toBeVisible();
  await expect(page).toHaveTitle(/Bancos/);
  expect((await page.evaluate(() => (window as unknown as { titulos: string[] }).titulos)).join()).not.toContain('Mi lista');
});

test('sin cuenta abierta, sin conexión sale el aviso de siempre', async ({ page, context }) => {
  await visit(page);
  await leave(page);
  await page.evaluate(() => new Promise<void>((done) => {
    const open = indexedDB.open('cartera-push', 1);
    open.onsuccess = () => { const tx = open.result.transaction('account', 'readwrite'); tx.objectStore('account').delete('accountId'); tx.oncomplete = () => { open.result.close(); done(); }; };
  }));
  await cutNetwork(page, context);
  const other = await context.newPage();
  await other.goto('/cartera').catch(() => undefined);
  await expect(other.getByRole('button', { name: 'Reintentar' })).toBeVisible();
  await expect(other.locator('#root')).toHaveCount(0);
});

test('la página de una wifi que pide entrar no se guarda como si fuera la app', async ({ page, context }) => {
  await context.route('**/', (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Bienvenido a la wifi</h1>' }));
  await visit(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(1500);
  expect(await page.evaluate(async () => (await (await caches.open('app-sin-conexion')).match('/'))?.text() ?? '')).not.toContain('wifi');
});

test('sin conexión, cada pantalla se abre y se reabre, con su icono', async ({ page, context }) => {
  test.slow();
  await visit(page);
  await page.goto('/cartera');
  await expect(page).toHaveTitle(/Cartera/);
  await leave(page);
  await cutNetwork(page, context);
  const other = await context.newPage();
  const errors: string[] = [];
  other.on('pageerror', (e) => errors.push(e.message));
  await other.route('**/api/**', (route) => route.abort('internetdisconnected'));
  for (const path of ['/lista/1', '/lista/visitados', '/cartera', '/cartera/abiertas', '/cartera/exposicion', '/cartera/dividendos', '/cartera/cerradas', '/cartera/registro', '/cartera/renta']) {
    for (const again of [false, true]) {
      if (again) await other.reload(); else await other.goto(path);
      await expect(other.locator('.topbar'), path).toBeVisible();
      await expect(other.getByText('Sin conexión').first(), path).toBeAttached();
      await expect(other.getByText('Algo ha fallado'), path).toHaveCount(0);
      expect(new URL(other.url()).pathname).toBe(path);
    }
  }
  const icon = await other.locator('.topbar .brand img').evaluate((img: HTMLImageElement) => ({ ok: img.complete && img.naturalWidth > 0, inside: img.src.startsWith('data:') }));
  expect(icon).toEqual({ ok: true, inside: true });
  expect(errors).toEqual([]);
});

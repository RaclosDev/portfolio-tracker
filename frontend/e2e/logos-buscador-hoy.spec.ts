import { expect, test, type Page } from '@playwright/test';
import { mockServer } from './mockServer';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>';

test('los logos de la lista llegan en una sola petición y a la siguiente visita ya están', async ({ page }) => {
  const asked: string[] = [];
  let single = 0;
  await page.route('**/api/public/logos?*', async (route) => {
    const isins = new URL(route.request().url()).searchParams.get('isin')!.split(',');
    asked.push(...isins);
    await route.fulfill({ json: Object.fromEntries(isins.map((i) => [i, SVG])) });
  });
  await page.route('**/api/public/logo/**', (route) => { single++; return route.fulfill({ status: 404 }); });
  await page.goto('/demo/lista/4');
  await expect(page.locator('.col-name .logo img').first()).toBeVisible();
  await expect(page.locator('.col-name .logo--initials')).toHaveCount(0);
  expect(asked.length).toBeGreaterThan(5);
  expect(new Set(asked).size).toBe(asked.length);
  expect(single).toBe(0);
});

/** Cartera con dos valores vinculados: uno sube hoy y el otro baja. */
async function withQuotes(page: Page, times: Record<string, string> = {}) {
  const s = await mockServer(page);
  const op = (id: number, ticker: string) => ({ id, version: 0, ticker, type: 'buy', date: '2026-01-05', shares: 10, price: 5, currency: 'EUR', fees: 0, taxes: 0 });
  const quote = (symbol: string, name: string, price: number, changePct: number) => ({
    symbol, name, currency: 'EUR', price, changePct, previousClose: price / (1 + changePct), low52: null, high52: null, quoteType: 'EQUITY', exchange: 'BME', isin: null,
    priceTime: times[symbol], fetchedAt: new Date().toISOString(), marketTime: new Date().toISOString(), stale: false, source: 'x' });
  const quotes = { 'SAN.MC': quote('SAN.MC', 'Banco Santander', 10, 0.01), 'TEF.MC': quote('TEF.MC', 'Telefónica', 4, 0.05) };
  const portfolio = {
    operations: [op(1, 'SAN'), op(2, 'TEF')], quotes, fx: { EUR: 1 }, fxStale: [], generatedAt: new Date().toISOString(),
    instruments: [['SAN', 'SAN.MC', 'Banco Santander'], ['TEF', 'TEF.MC', 'Telefónica']].map(([ticker, symbol, name]) => ({ ticker, symbol, name, sector: null, currency: 'EUR', isin: null, notes: null, kind: 'EQUITY' })),
  };
  s.intercept = async (route, path) => {
    if (path === '/api/portfolio/history') { await route.fulfill({ json: { points: [], missing: [], stale: false } }); return true; }
    if (path === '/api/portfolio') { await route.fulfill({ json: portfolio }); return true; }
    if (path === '/api/portfolio/quotes') { await route.fulfill({ json: { quotes, fx: { EUR: 1 }, generatedAt: new Date().toISOString() } }); return true; }
    if (path === '/api/bootstrap') { await route.fulfill({ status: 503, json: {} }); return true; }
    // El buscador del servidor, colgado: los tuyos no lo esperan.
    if (path === '/api/market/search' || path === '/api/market/instruments') { await new Promise((done) => setTimeout(done, 20_000)); return true; }
    return false;
  };
  return s;
}

test('«Variación de hoy» abre En cartera por lo que más ha movido el día, sin tocar el orden guardado', async ({ page }) => {
  const s = await withQuotes(page);
  await page.goto('/cartera');
  const names = page.locator('.cartera-open .name-btn__text');
  await page.getByRole('button', { name: /^(Variación de hoy|Última sesión)/ }).click();
  await expect(page).toHaveURL(/\/cartera\/abiertas$/);
  await expect(names).toHaveText(['Telefónica', 'Banco Santander']);
  await expect(page.locator('.cartera-open th.col-day')).toHaveAttribute('aria-sort', 'descending');
  // Recargar no vuelve a imponerlo: ya manda el orden guardado (por valor).
  await page.reload();
  await expect(names).toHaveText(['Banco Santander', 'Telefónica']);
  // «Atrás» vuelve al Resumen; entrando por la pestaña, el orden de siempre (por valor).
  await page.goBack();
  await page.getByRole('tab', { name: /^En cartera/ }).click();
  await expect(names).toHaveText(['Banco Santander', 'Telefónica']);
  expect(s.calls.filter((c) => c.path === '/api/prefs' && c.method !== 'GET')).toHaveLength(0);
});

test('con un valor aún en la sesión de ayer, ninguna suma dice que es de hoy', async ({ page }, info) => {
  const yesterday = new Date(Date.now() - 86_400_000).toISOString();
  await withQuotes(page, { 'TEF.MC': yesterday });
  await page.goto('/cartera');
  await expect(page.getByRole('button', { name: /^Última sesión/ })).toBeVisible();
  await expect(page.getByText('Variación de hoy')).toHaveCount(0);
  await page.getByRole('button', { name: /^Última sesión/ }).click();
  await expect(page.locator('.cartera-open th.col-day')).toContainText('Última sesión');
  if (info.project.name === 'movil') await expect(page.locator('.cartera-open__pick button')).toHaveText(['Latente', 'Última sesión', 'Total']);
  // En la ficha manda su propia fila.
  for (const [name, label, other] of [['Telefónica', 'Última sesión', 'Hoy'], ['Banco Santander', 'Hoy', 'Última sesión']] as const) {
    await page.locator('.cartera-open').getByRole('button', { name, exact: true }).click();
    await expect(page.locator('.sheet-kpis').getByText(label, { exact: true })).toBeVisible();
    await expect(page.locator('.sheet-kpis').getByText(other, { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Cerrar el detalle' }).click();
  }
});

test('el buscador ofrece los tuyos al momento, aunque el servidor no conteste', async ({ page }, info) => {
  const s = await withQuotes(page);
  await page.goto('/cartera');
  await expect(page.locator('#cartera-panel')).toBeVisible();
  if (info.project.name === 'movil') await page.locator('.bottombar').getByRole('button', { name: 'Buscar' }).click();
  await page.locator('#buscar-cualquier-valor').fill('telef');
  const option = page.getByRole('option', { name: /Telefónica/ });
  await expect(option).toBeVisible({ timeout: 1000 });
  await page.keyboard.press('Enter');
  // Intro elige la fila marcada, la tuya, sin esperar a la búsqueda.
  await expect.poll(() => s.calls.find((c) => c.path === '/api/visited' && c.method === 'POST')?.body?.symbol).toBe('TEF.MC');
});

test('el logo de la cabecera del gráfico mide lo suyo', async ({ page }, info) => {
  test.skip(info.project.name !== 'escritorio');
  await page.route('**/api/public/logos?*', (route) => {
    const isins = new URL(route.request().url()).searchParams.get('isin')!.split(',');
    return route.fulfill({ json: Object.fromEntries(isins.map((i) => [i, SVG])) });
  });
  await page.goto('/demo/lista/4');
  await page.locator('.name-btn').first().click();
  const logo = page.locator('.xp-candles__logo');
  await expect(logo.locator('img')).toBeVisible();
  expect(await logo.evaluate((e) => { const el = e as HTMLElement; return [el.offsetWidth, el.offsetHeight]; })).toEqual([18, 18]);
});

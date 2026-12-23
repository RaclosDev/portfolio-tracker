/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { mockServer, TODAY, type Server } from './mockServer';

const DAY = 86_400_000;
const history = (value: number) => ({
  from: '', to: TODAY, stale: false, missing: [], available: null,
  points: Array.from({ length: 60 }, (_, i) => ({
    date: new Date(Date.parse(TODAY) - (59 - i) * DAY).toISOString().slice(0, 10), valueEur: 1000 + i * value, resultEur: i * value,
    constantFxEur: 1000 + i * value, flowEur: 0, missing: [],
  })),
});

/** Cartera con una compra; el histórico lo contesta la prueba. */
async function open(page: Page, answer: () => Promise<{ status?: number; json: unknown }>): Promise<Server> {
  const s = await mockServer(page);
  s.ops.push({ id: 1, version: 0, ticker: 'SAN', type: 'buy', date: new Date(Date.parse(TODAY) - 59 * DAY).toISOString().slice(0, 10), shares: 10, price: 100, currency: 'EUR', fees: 0, taxes: 0 });
  s.intercept = async (route, path) => {
    if (path !== '/api/portfolio/history') return false;
    await route.fulfill(await answer());
    return true;
  };
  return s;
}

const chart = (page: Page) => page.locator('.portfolio-history__svg');
const heading = (page: Page) => page.locator('#portfolio-chart-title');

test('al volver, la Evolución de la última vez sale sin esperar y se cambia por la de ahora', async ({ page }) => {
  let release: () => void = () => undefined;
  let gate = Promise.resolve();
  let value = 1;
  const s = await open(page, async () => { await gate; return { json: history(value) }; });
  await page.goto('/cartera');
  await expect(chart(page)).toBeVisible();
  await expect(heading(page)).toContainText('resultado del periodo');
  // Los splits de esta primera carga, para no contarlos en la siguiente.
  await expect.poll(() => s.calls.some((c) => c.path === '/api/portfolio/splits')).toBe(true);

  gate = new Promise((done) => { release = done; });
  value = 2;
  s.calls.length = 0;
  await page.reload();
  await expect(chart(page)).toBeVisible();
  await expect(heading(page)).toContainText('actualizando');
  // Los splits esperan a la gráfica: a la vez se repartían el procesador del servidor.
  await page.waitForTimeout(1500);
  expect(s.calls.some((c) => c.path === '/api/portfolio/splits')).toBe(false);
  const before = await page.locator('.portfolio-charts').innerText();
  release();
  await expect(heading(page)).toContainText('resultado del periodo');
  expect(await page.locator('.portfolio-charts').innerText()).not.toBe(before);
  await expect.poll(() => s.calls.some((c) => c.path === '/api/portfolio/splits')).toBe(true);
});

test('si la de ahora no llega, se queda la guardada y lo dice', async ({ page }) => {
  let fail = false;
  await open(page, () => Promise.resolve(fail ? { status: 500, json: { error: 'x' } } : { json: history(1) }));
  await page.goto('/cartera');
  await expect(chart(page)).toBeVisible();
  fail = true;
  await page.reload();
  await expect(page.getByText('No se han podido actualizar todos los históricos')).toBeVisible();
  await expect(chart(page)).toBeVisible();
});

test('en una pestaña sin gráfica los splits se miran igual', async ({ page }) => {
  const s = await open(page, () => Promise.resolve({ json: history(1) }));
  await page.goto('/cartera/registro');
  await expect.poll(() => s.calls.some((c) => c.path === '/api/portfolio/splits')).toBe(true);
});

test('la gráfica guardada no se enseña con otras operaciones: la compra saldría como ganancia', async ({ page }) => {
  let release: () => void = () => undefined;
  let gate = Promise.resolve();
  const s = await open(page, async () => { await gate; return { json: history(1) }; });
  await page.goto('/cartera');
  await expect(chart(page)).toBeVisible();

  // Otro dispositivo apunta una compra grande: la gráfica guardada es de otro registro y no se enseña.
  gate = new Promise((done) => { release = done; });
  s.ops.push({ ...s.ops[0]!, id: 2, date: TODAY, shares: 1000 });
  await page.reload();
  await expect(page.locator('.portfolio-charts')).toBeVisible();
  await expect(chart(page)).toHaveCount(0);
  release();
  await expect(chart(page)).toBeVisible();
});

test('tras guardar una compra se pide otra vez el histórico y la de antes no suma el precio de ahora', async ({ page }) => {
  let release: () => void = () => undefined;
  let gate = Promise.resolve();
  let asked = 0;
  const s = await open(page, async () => { asked += 1; await gate; return { json: history(asked) }; });
  await page.goto('/cartera');
  await expect(chart(page)).toBeVisible();
  const total = page.locator('.portfolio-charts');
  const before = await total.innerText();
  gate = new Promise((done) => { release = done; });
  s.ops.push({ ...s.ops[0]!, id: 2, date: TODAY, shares: 1000 });
  // Volver a la pestaña trae la cartera nueva, como al guardar.
  await page.waitForTimeout(5500);
  await page.evaluate("window.dispatchEvent(new Event('visibilitychange'))");
  await expect(heading(page)).toContainText('actualizando');
  expect(asked).toBe(2);
  expect((await total.innerText()).replace('actualizando…', 'resultado del periodo')).toBe(before);
  release();
  await expect(heading(page)).toContainText('resultado del periodo');
});

test('un fallo suelto al pedir la gráfica por adelantado se reintenta solo, y se pide una vez', async ({ page }) => {
  let asked = 0;
  await open(page, () => Promise.resolve(++asked === 1 ? { status: 503, json: {} } : { json: history(1) }));
  await page.goto('/cartera');
  await expect(chart(page)).toBeVisible();
  await page.waitForTimeout(1500);
  expect(asked).toBe(2);
});

test('desde Vigilar, la gráfica ya está pedida al entrar en Cartera', async ({ page }) => {
  let asked = 0;
  await open(page, () => { asked++; return Promise.resolve({ json: history(1) }); });
  await page.goto('/lista/1');
  await expect.poll(() => asked, { timeout: 10_000 }).toBe(1);
  await page.getByRole('link', { name: 'Cartera' }).or(page.getByRole('button', { name: 'Cartera' })).first().click();
  await expect(chart(page)).toBeVisible();
  expect(asked).toBe(1);
});

test('con un filtro guardado, al volver también sale la gráfica de la última vez', async ({ page }) => {
  let release: () => void = () => undefined;
  let gate = Promise.resolve();
  const s = await open(page, async () => { await gate; return { json: history(1) }; });
  await page.addInitScript(() => localStorage.setItem('cartera.filtros', JSON.stringify({ type: 'all', currency: 'EUR' })));
  const asked: boolean[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/portfolio/history')) asked.push(r.url().includes('tickers=')); });
  await page.goto('/cartera');
  await expect(heading(page)).toContainText('resultado del periodo');
  await expect.poll(() => asked.includes(true)).toBe(true);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('watchlist.evolucion.filtrada') !== null)).toBe(true);
  gate = new Promise((done) => { release = done; });
  await page.reload();
  await expect(chart(page)).toBeVisible();
  await expect(heading(page)).toContainText('actualizando');
  release();
  await expect(heading(page)).toContainText('resultado del periodo');
  expect(s.ops).toHaveLength(1);
});

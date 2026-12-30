/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS, TODAY, type Server } from './mockServer';

const DAY = 86_400_000;
const history = (value: number) => ({
  from: '', to: TODAY, stale: false, missing: [], available: null,
  points: Array.from({ length: 60 }, (_, i) => ({
    date: new Date(Date.parse(TODAY) - (59 - i) * DAY).toISOString().slice(0, 10), valueEur: 1000 + i * value, resultEur: i * value,
    constantFxEur: 1000 + i * value, startingValueEur: 1000, purchasesEur: 0, salesEur: 0, incomeEur: 0, missing: [],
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

const pressed = (page: Page) => page.locator('.portfolio-charts button[aria-pressed="true"]').allInnerTexts();
/** Va a otra pestaña de Cartera y vuelve al Resumen. */
async function leaveAndBack(page: Page) {
  await page.getByRole('tab', { name: /Registro/ }).click();
  await expect(chart(page)).toHaveCount(0);
  await page.getByRole('tab', { name: 'Resumen' }).click();
  await expect(chart(page)).toBeVisible();
}

test('Evolución conserva la gráfica y el periodo; al arrancar, la gráfica sale puesta desde el primer momento y el periodo vuelve a 1A', async ({ page }) => {
  const s = await open(page, () => Promise.resolve({ json: history(1) }));
  await page.goto('/cartera');
  await expect(chart(page)).toBeVisible();
  await page.getByRole('button', { name: 'Valor', exact: true }).click();
  await page.getByRole('button', { name: 'Todo', exact: true }).click();
  await leaveAndBack(page);
  expect(await pressed(page)).toEqual(['Valor', 'Todo']);
  await expect(heading(page)).toContainText('capital en acciones');
  await expect.poll(() => s.calls.find((c) => c.path === '/api/prefs' && c.method === 'PATCH')?.body).toEqual({ 'watchlist.cartera.evolucion': 'value' });

  // Lo que se ve en cada cambio de la página, desde que aparece la tarjeta.
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __seen: string[] }).__seen = seen;
    new MutationObserver(() => {
      const card = document.querySelector('.portfolio-charts');
      if (card) seen.push(Array.from(card.querySelectorAll('button[aria-pressed="true"]'), (b) => b.textContent).join(' '));
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  await page.reload();
  await expect(chart(page)).toBeVisible();
  await expect(heading(page)).toContainText('capital en acciones');
  expect(new Set(await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen))).toEqual(new Set(['Valor 1A']));
});

test('«vs índice» y el periodo se recuerdan solo con la app abierta', async ({ page }) => {
  await open(page, () => Promise.resolve({ json: history(1) }));
  await page.goto('/cartera');
  await expect(chart(page)).toBeVisible();
  await page.getByRole('button', { name: 'vs índice' }).click();
  await page.getByRole('button', { name: '3M', exact: true }).click();
  await leaveAndBack(page);
  expect((await pressed(page)).filter((t) => ['vs índice', '3M'].includes(t))).toEqual(['vs índice', '3M']);
  await page.reload();
  await expect(chart(page)).toBeVisible();
  expect(await pressed(page)).toEqual(['Resultado', '1A']);
});

test('una gráfica guardada que no existe se queda en Resultado', async ({ page }) => {
  await open(page, () => Promise.resolve({ json: history(1) }));
  await page.addInitScript(() => localStorage.setItem('watchlist.cartera.evolucion', JSON.stringify('otra')));
  await page.goto('/cartera');
  await expect(chart(page)).toBeVisible();
  expect(await pressed(page)).toEqual(['Resultado', '1A']);
});

test('con ganancias de céntimos, el eje no repite cifras', async ({ page }) => {
  await open(page, () => Promise.resolve({ json: history(0.0025) }));
  await page.goto('/cartera');
  await expect(chart(page)).toBeVisible();
  const axis = async () => (await chart(page).locator('g > text').allTextContents());
  const labels = await axis();
  expect(labels.length).toBeGreaterThan(2);
  expect(new Set(labels).size).toBe(labels.length);
  // El modo privado sigue quitando las cifras al momento.
  await page.getByRole('button', { name: 'Modo privado: ocultar mis importes' }).click();
  expect(new Set(await axis())).toEqual(new Set(['']));
});

test('«vs índice» con un solo día (el 1 de enero) enseña su punto, y un cero no va en verde', async ({ page }) => {
  await open(page, () => Promise.resolve({ json: { ...history(0), points: history(0).points.slice(-1) } }));
  await page.goto('/cartera');
  await page.getByRole('button', { name: 'vs índice' }).click();
  await expect(chart(page).locator('circle').last()).toBeVisible();
  const mine = page.locator('.portfolio-history__readout strong').first();
  await expect(mine).toHaveText(/^0,00\s%$/);
  await expect(mine).not.toHaveClass(/up|down/);
});

test('«vs índice» de una cartera más vieja que las velas recientes pide las de toda la historia, y solo entonces', async ({ page }) => {
  const day = (ago: number) => new Date(Date.parse(TODAY) - ago * DAY).toISOString().slice(0, 10);
  let release: () => void = () => undefined;
  const gate = new Promise<void>((done) => { release = done; });
  const s = await open(page, () => Promise.resolve({ json: history(1) }));
  const answer = s.intercept!;
  const asked: string[] = [];
  let firstRecent = 90;
  s.intercept = async (route, path, method) => {
    if (!path.startsWith('/api/market/candles/')) return answer(route, path, method);
    const all = route.request().url().includes('range=max');
    asked.push(all ? 'max' : '5y');
    if (all) await gate;
    // Del cierre anterior al periodo (100) a hoy (110).
    const days = all ? [60, 30, 0] : [firstRecent, 60, 30, 0].filter((d) => d <= firstRecent);
    await route.fulfill({ json: { candles: days.map((d) => ({ t: day(d), o: 100, h: 110, l: 100, c: d ? 100 : 110, v: 1 })), stale: false } });
    return true;
  };
  await page.goto('/cartera');
  const index = page.locator('.twr__bench');
  await page.getByRole('button', { name: 'vs índice' }).click();
  await expect(index).toHaveText(/^\+10,00\s%$/);
  expect(asked).not.toContain('max');

  firstRecent = 30;
  await page.reload();
  await page.getByRole('button', { name: 'vs índice' }).click();
  await expect.poll(() => asked.includes('max')).toBe(true);
  await expect(index).toHaveText('…');
  release();
  await expect(index).toHaveText(/^\+10,00\s%$/);
});

test('«vs índice» con la página abierta: el índice se renueva con la cartera, y no si la pestaña está oculta', async ({ page }) => {
  const day = (ago: number) => new Date(Date.parse(TODAY) - ago * DAY).toISOString().slice(0, 10);
  await page.clock.install();
  const s = await open(page, () => Promise.resolve({ json: history(1) }));
  const answer = s.intercept!;
  let close = 110;
  let asked = 0;
  s.intercept = async (route, path, method) => {
    if (['/api/portfolio', '/api/portfolio/quotes', '/api/bootstrap'].includes(path)) {
      const p = portfolio(s);
      const view = { ...p, instruments: p.instruments.map((i) => ({ ...i, symbol: 'SAN.MC' })),
        quotes: { 'SAN.MC': { symbol: 'SAN.MC', name: 'Santander', price: 106, currency: 'EUR', quoteType: 'EQUITY', marketState: 'REGULAR', fetchedAt: new Date().toISOString(), stale: false } } };
      await route.fulfill({ json: path !== '/api/bootstrap' ? view : { settings: SETTINGS, lists: [], visited: [], touchedOrders: [], listId: null, watchlist: null, portfolio: view, prefs: {} } });
      return true;
    }
    if (!path.startsWith('/api/market/candles/')) return answer(route, path, method);
    asked++;
    await route.fulfill({ json: { candles: [90, 60, 30, 0].map((d) => ({ t: day(d), o: 100, h: 120, l: 100, c: d ? 100 : close, v: 1 })), stale: false } });
    return true;
  };
  await page.goto('/cartera');
  await page.getByRole('button', { name: 'vs índice' }).click();
  const index = page.locator('.twr__bench');
  await expect(index).toHaveText(/^\+10,00\s%$/);
  close = 115;
  await page.clock.runFor(61_000);
  await expect(index).toHaveText(/^\+15,00\s%$/);
  // Una por minuto, no al ritmo de los precios.
  expect(asked).toBeLessThanOrEqual(3);

  const show = (state: string) => page.evaluate((v) => {
    Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  }, state);
  await show('hidden');
  const before = asked;
  await page.clock.runFor(180_000);
  expect(asked).toBe(before);
});

for (const [how, answer] of [['falla', { status: 500, json: {} }], ['llega vacía', { json: { candles: [], stale: true } }]] as const) {
  test(`«vs índice»: si la historia completa ${how}, se dice solo donde hace falta y al volver se pide otra vez`, async ({ page }) => {
    const day = (ago: number) => new Date(Date.parse(TODAY) - ago * DAY).toISOString().slice(0, 10);
    const s = await open(page, () => Promise.resolve({ json: history(1) }));
    const others = s.intercept!;
    // Con «Todo» el histórico empieza el mismo día que las velas recientes: solo ese periodo necesita las antiguas.
    let down = true;
    let asked = 0;
    s.intercept = async (route, path, method) => {
      const url = new URL(route.request().url());
      if (path.startsWith('/api/portfolio/history')) {
        const all = history(1);
        const short = url.searchParams.get('from')! > day(20);
        await route.fulfill({ json: short ? { ...all, points: all.points.slice(-3) } : all });
        return true;
      }
      if (!path.startsWith('/api/market/candles/')) return others(route, path, method);
      const max = url.searchParams.get('range') === 'max';
      if (max) asked++;
      if (max && down) await route.fulfill(answer);
      else await route.fulfill({ json: { candles: (max ? [60, 30, 0] : [30, 25, 20, 15, 10, 5, 0]).map((d) => ({ t: day(d), o: 100, h: 110, l: 100, c: d ? 100 : 110, v: 1 })), stale: false } });
      return true;
    };
    await page.goto('/cartera');
    const index = page.locator('.twr__bench');
    const notice = page.getByText('No se han podido cargar los precios de MSCI World.');
    const period = (name: string) => page.getByRole('button', { name, exact: true }).click();
    await period('vs índice');
    await expect(notice).toBeVisible();
    await period('1S');
    await expect(index).toHaveText(/^\+10,00\s%$/);
    await expect(notice).toBeHidden();
    down = false;
    const before = asked;
    await period('1A');
    await expect(index).toHaveText(/^\+10,00\s%$/);
    expect(asked).toBeGreaterThan(before);
  });
}

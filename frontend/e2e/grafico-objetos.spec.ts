/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS } from './mockServer';

/* Panel «Objetos», ajustes de un indicador e indicadores sobre otro, con ratón y con el dedo. */
const days: string[] = [];
for (let d = Date.now() - 86_400_000; days.length < 300; d -= 86_400_000) if (new Date(d).getUTCDay() % 6) days.unshift(new Date(d).toISOString().slice(0, 10));
const candles = days.map((t, i) => {
  const p = 10 + Math.sin(i / 9);
  return { t, o: p, h: p + 0.1, l: p - 0.1, c: p + 0.05, v: 1_000_000 };
});
const INDICATORS = [
  { id: 'v', kind: 'volume', params: { n: 20 }, color: '#2962FF' },
  { id: 'r', kind: 'rsi', params: { n: 14, ma: 14, src: 0 }, color: '#7E57C2' },
  { id: 's', kind: 'sma', params: { n: 5, src: 0, off: 0 }, color: '#e040fb', on: 'r', pane: 'r' },
];

const ITEM = { id: 9, listId: 1, position: 0, version: 0, symbol: 'SAN.MC', ticker: 'SAN', isin: null, name: 'Banco Santander', buyPrices: [10], sellPrices: [], brokerTarget: null, brokerName: null, investAmount: null, sharesOverride: null, notes: null, muted: false, orderActive: false, orderPrice: null, orderUntil: null, sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null };

/** `listed`: el valor está en la lista y su ficha se abre en la tabla; si no, en un diálogo. */
async function open(page: Page, listed = false, indicators: object[] = INDICATORS) {
  const s = await mockServer(page);
  const prefs: Record<string, unknown> = { 'watchlist.velas.indicadores': indicators, 'watchlist.velas.volumenPuesto': true, 'watchlist.ficha.movil': 'grafico' };
  const saved = { drawings: ['a', 'b', 'c'].map((id, i) => ({ id, type: 'text', text: `Un texto muy largo que no cabe en el panel ${id}`, points: [{ t: days.at(-9 * (i + 1))!, p: 10 }] })) as Record<string, unknown>[] };
  s.intercept = async (route, path, method) => {
    const json = async (data: unknown) => { await route.fulfill({ json: data }); return true; };
    if (listed && (path === '/api/bootstrap' || path.endsWith('/watchlist'))) {
      const list = { id: 1, name: 'Mi lista', itemCount: 1 };
      const quote = { symbol: 'SAN.MC', name: 'Banco Santander', price: 11.15, currency: 'EUR', quoteType: 'EQUITY' };
      const watchlist = { list, rows: [{ item: ITEM, quote, metrics: { levels: [], sellLevels: [] } }], fx: {}, settings: SETTINGS, generatedAt: new Date().toISOString() };
      return json(path === '/api/bootstrap' ? { settings: SETTINGS, lists: [list], visited: [], touchedOrders: [], listId: 1, watchlist, portfolio: portfolio(s), prefs } : watchlist);
    }
    if (path === '/api/prefs') {
      if (method !== 'GET') Object.assign(prefs, route.request().postDataJSON());
      return json(prefs);
    }
    if (path.startsWith('/api/market/candles/')) return json({ candles, stale: false });
    if (path.startsWith('/api/market/dividends/')) return json({ dividends: [], stale: false });
    if (path.includes('/drawings')) {
      if (method !== 'GET') {
        const body = route.request().postDataJSON() as typeof saved.drawings | typeof saved;
        saved.drawings = Array.isArray(body) ? body : body.drawings;
      }
      return json(saved.drawings);
    }
    return false;
  };
  await page.goto('/?valor=SAN.MC');
  const chart = page.locator('.xp-candles').first();
  const tab = page.getByRole('tab', { name: 'Gráfico' }).or(page.getByRole('button', { name: 'Gráfico', exact: true })).first();
  await expect(chart.locator('canvas').first().or(tab).first()).toBeVisible();
  if (!(await chart.isVisible())) await tab.click();
  await expect(chart.getByRole('button', { name: 'RSI 14 14: acciones' })).toBeVisible();
  return { chart, saved, ids: () => saved.drawings.map((d) => d.id).join('') };
}

async function objects(page: Page, chart: ReturnType<Page['locator']>) {
  await chart.getByRole('button', { name: 'Más opciones', exact: true }).click();
  await page.getByText('Objetos', { exact: true }).first().click();
  return chart.locator('.xp-side__row').nth(1);
}

test('«Objetos»: las cinco acciones del dibujo, y ningún toque hace algo que no se ve', async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 360, height: 780 });
  const { chart, saved, ids } = await open(page);
  const row = await objects(page, chart);
  if (isMobile) {
    const box = (await row.boundingBox())!;
    for (let x = 60; x < box.width - 52; x += 20) await page.touchscreen.tap(box.x + x, box.y + box.height / 2);
    await page.waitForTimeout(300);
    expect(ids()).toBe('abc');
    expect(saved.drawings.every((d) => !d.locked && !d.hideOn)).toBe(true);
    await row.getByRole('button', { name: /^Acciones de/ }).tap();
  } else await row.hover();
  await expect(row.locator('.xp-side__acts button')).toHaveCount(5);
  for (const b of await row.locator('.xp-side__acts button').all()) await expect(b).toBeInViewport({ ratio: 1 });
  await row.getByRole('button', { name: 'Bloquear' }).click();
  await expect.poll(() => saved.drawings[1]!.locked).toBe(true);
  await row.getByRole('button', { name: 'Ocultar' }).click();
  await expect.poll(() => !!saved.drawings[1]!.hideOn).toBe(true);
  await row.getByRole('button', { name: /^Bajar/ }).click();
  await expect.poll(ids).toBe('bac');
});

test('ordenador con pantalla táctil: un toque en el hueco de la fila no borra el dibujo', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'el móvil, en la prueba de arriba');
  const { chart, ids } = await open(page);
  const row = await objects(page, chart);
  const trash = (await row.getByRole('button', { name: 'Eliminar' }).boundingBox())!;
  await page.mouse.move(5, 5);
  const cdp = await page.context().newCDPSession(page);
  const tap = async () => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: trash.x + trash.width / 2, y: trash.y + trash.height / 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await tap();
  await page.waitForTimeout(300);
  expect(ids()).toBe('abc');
  // Ya a la vista, el siguiente sí.
  await expect(row.locator('.xp-side__acts')).toHaveCSS('opacity', '1');
  await tap();
  await expect.poll(ids).toBe('ac');
});

test('«Objetos» con el teclado: las acciones se alcanzan con Tab y se ven', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'con teclado');
  const { chart, ids } = await open(page);
  const row = await objects(page, chart);
  await row.locator('.xp-side__name').focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
  await expect(row.getByRole('button', { name: 'Eliminar' })).toBeFocused();
  await expect(row.locator('.xp-side__acts')).toHaveCSS('opacity', '1');
  await page.keyboard.press('Enter');
  await expect.poll(ids).toBe('ac');
});

test('paneles plegados: cada uno con su leyenda y sus botones a la vista, sin tapar las fechas, y se despliegan', async ({ page, isMobile }) => {
  const { chart } = await open(page, false, [
    ...INDICATORS,
    { id: 'm', kind: 'macd', params: { fast: 12, slow: 26, signal: 9, src: 0 }, color: '#2962FF' },
    { id: 'a', kind: 'atr', params: { n: 14 }, color: '#B71C1C' },
    { id: 'c', kind: 'cci', params: { n: 20 }, color: '#2962FF' },
  ]);
  const bar = (n: number) => chart.getByRole('toolbar', { name: `Panel ${n}`, exact: true });
  const press = async (n: number, name: string) => {
    if (isMobile && (await bar(n).getByRole('button', { name: 'Opciones del panel' }).getAttribute('aria-expanded')) === 'false') await bar(n).getByRole('button', { name: 'Opciones del panel' }).click();
    // Un clic de verdad en su sitio: Playwright falla si otra barra lo recibe.
    await bar(n).getByRole('button', { name }).click();
  };
  const tops = () => chart.locator('.xp-candles__panebar').evaluateAll((l) => l.map((e) => Math.round(e.getBoundingClientRect().top)));
  await expect(bar(5)).toBeAttached();
  const before = await tops();
  for (const n of [2, 3, 4, 5]) {
    await press(n, 'Plegar el panel');
    await expect(bar(n).getByRole('button', { name: 'Desplegar el panel' })).toBeAttached();
  }
  const crossed = () => chart.evaluate((el) => {
    const boxes = (s: string) => Array.from(el.querySelectorAll<HTMLElement>(s)).filter((e) => e.offsetWidth).map((e) => e.getBoundingClientRect());
    const dates = Array.from(el.querySelectorAll('.xp-candles__chart tr')).at(-1)!.getBoundingClientRect().top;
    const bars = boxes('.xp-candles__panebar').sort((a, b) => a.top - b.top), names = boxes('.xp-candles__legend-ind.is-sub').sort((a, b) => a.top - b.top);
    const over = (l: DOMRect[]) => l.filter((b, i) => b.bottom > (l[i + 1]?.top ?? dates) + 1).length;
    return [names.length, over(bars), over(names)];
  });
  await expect.poll(crossed).toEqual([4, 0, 0]);
  for (const n of [2, 3, 4, 5]) await press(n, 'Desplegar el panel');
  await expect.poll(tops).toEqual(before);
});

test('«Aceptar» cabe en los ajustes de un indicador, también a 360 px', async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 360, height: 780 });
  const { chart } = await open(page);
  const name = chart.getByRole('button', { name: 'RSI 14 14: acciones' });
  await (isMobile ? name.click() : name.hover());
  await chart.getByRole('button', { name: 'Ajustes de RSI 14 14' }).click();
  const box = (await page.locator('.xp-inddlg').boundingBox())!;
  const ok = (await page.getByRole('button', { name: 'Aceptar' }).boundingBox())!;
  const cancel = (await page.getByRole('button', { name: 'Cancelar' }).boundingBox())!;
  expect(ok.x + ok.width).toBeLessThanOrEqual(box.x + box.width);
  expect(ok.y).toBe(cancel.y);
});

test('ocultar la base no cambia las cifras del de encima, y al quitarla se van los dos y se deshace', async ({ page, isMobile }) => {
  const { chart } = await open(page);
  const rsi = chart.getByRole('button', { name: 'RSI 14 14: acciones' });
  const sma = chart.locator('.xp-candles__legend-ind').filter({ hasText: 'SMA 5' });
  const act = async (what: string) => {
    if (!isMobile) await rsi.hover();
    else if ((await rsi.getAttribute('aria-expanded')) !== 'true') await rsi.click();
    await chart.getByRole('button', { name: `${what} RSI 14 14` }).click();
    await page.mouse.move(2, 2);
  };
  await page.mouse.move(2, 2);
  const before = await sma.locator('b').innerText();
  await act('Ocultar');
  await expect(chart.getByRole('button', { name: 'Mostrar RSI 14 14' })).toHaveCount(1);
  await expect(sma.locator('b')).toHaveText(before);
  await act('Quitar');
  await expect(sma).toHaveCount(0);
  await page.getByRole('button', { name: 'Deshacer' }).last().click();
  await expect(rsi).toBeVisible();
  await expect(sma.locator('b')).toHaveText(before);
});

test('a pantalla completa, «Deshacer» se puede pulsar', async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil es el mismo camino');
  const { chart } = await open(page, true);
  await chart.getByRole('button', { name: /^Pantalla completa/ }).click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  const rsi = chart.getByRole('button', { name: 'RSI 14 14: acciones' });
  await rsi.hover();
  await chart.getByRole('button', { name: 'Quitar RSI 14 14' }).click();
  await expect(rsi).toHaveCount(0);
  // Por posición, como una persona: lo que queda fuera del gráfico se pinta encima, pero no recibe el toque.
  const undo = page.locator('.toast__action');
  await expect(undo).toBeVisible();
  await expect.poll(() => undo.evaluate((b) => {
    const { x, y, width, height } = b.getBoundingClientRect();
    return document.elementFromPoint(x + width / 2, y + height / 2) === b;
  }), { timeout: 3_000 }).toBe(true);
  await undo.click();
  await expect(rsi).toBeVisible();
});

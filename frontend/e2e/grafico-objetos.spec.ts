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
const hours = days.slice(-40).flatMap((t) => [8, 9, 10, 11, 12, 13, 14, 15].map((h) => ({ t: `${t}T${String(h).padStart(2, '0')}:00Z`, o: 11, h: 11.1, l: 10.9, c: 11.05, v: 100_000 })));
const INDICATORS = [
  { id: 'v', kind: 'volume', params: { n: 20 }, color: '#2962FF' },
  { id: 'r', kind: 'rsi', params: { n: 14, ma: 14, src: 0 }, color: '#7E57C2' },
  { id: 's', kind: 'sma', params: { n: 5, src: 0, off: 0 }, color: '#e040fb', on: 'r', pane: 'r' },
];

const ITEM = { id: 9, listId: 1, position: 0, version: 0, symbol: 'SAN.MC', ticker: 'SAN', isin: null, name: 'Banco Santander', buyPrices: [10], sellPrices: [], brokerTarget: null, brokerName: null, investAmount: null, sharesOverride: null, notes: null, muted: false, orderActive: false, orderPrice: null, orderUntil: null, sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null };

/** `listed`: el valor está en la lista y su ficha se abre en la tabla; si no, en un diálogo. */
async function open(page: Page, listed = false, indicators: object[] = INDICATORS, extra: Record<string, unknown> = {}) {
  const s = await mockServer(page);
  const prefs: Record<string, unknown> = { 'watchlist.velas.indicadores': indicators, 'watchlist.velas.volumenPuesto': true, 'watchlist.ficha.movil': 'grafico', ...extra };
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
    if (path.startsWith('/api/market/candles/')) return json({ candles: route.request().url().includes('interval=') ? hours : candles, stale: false });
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
  return { chart, saved, prefs, ids: () => saved.drawings.map((d) => d.id).join('') };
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

const MACD = { id: 'm', kind: 'macd', params: { fast: 12, slow: 26, signal: 9, src: 0 }, color: '#2962FF' };
const ATR = { id: 'a', kind: 'atr', params: { n: 14 }, color: '#B71C1C' };
const RSI = INDICATORS[1]!;

test('los altos arrastrados se guardan siempre, y los paneles plegados y ocultos conservan el suyo', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'Los separadores se arrastran con ratón.');
  await page.setViewportSize({ width: 1280, height: 1000 });
  const { chart, prefs } = await open(page, false, [RSI, MACD, ATR], { 'watchlist.velas.alturas': { r: 0.5, m: 0.4, a: 0.4 } });
  const heights = () => prefs['watchlist.velas.alturas'] as Record<string, number>;
  const bar = (n: number) => chart.getByRole('toolbar', { name: `Panel ${n}`, exact: true });
  const panes = () => chart.evaluate((el) => Array.from(el.querySelectorAll<HTMLElement>('.xp-candles__chart tr')).filter((e) => e.offsetHeight > 12 && e.querySelector('canvas')).map((e) => { const b = e.getBoundingClientRect(); return { x: b.x, top: b.top, h: b.height }; }));
  const drag = async (n: number, dy: number) => {
    const p = (await panes())[n - 1]!;
    await page.mouse.move(p.x + 200, p.top - 1);
    await page.mouse.down();
    await page.mouse.move(p.x + 200, p.top - 1 + dy, { steps: 6 });
    await page.mouse.up();
  };
  await expect(bar(4)).toBeAttached();
  // Con el RSI plegado se guardan los de los otros, el suyo no cambia, y tirar de su borde no lo abre.
  await bar(2).getByRole('button', { name: 'Plegar el panel' }).click();
  await drag(4, -40);
  await expect.poll(() => heights().a).toBeGreaterThan(0.45);
  expect(heights().r).toBe(0.5);
  const strip = async () => (await panes())[1]!.h;
  await drag(2, -60);
  await expect.poll(strip).toBeLessThan(32);
  expect(heights().r).toBe(0.5);
  // Maximizar y plegar llevan iconos distintos.
  const icons = await bar(2).locator('button svg').evaluateAll((l) => l.map((e) => e.innerHTML));
  expect(new Set(icons).size).toBe(icons.length);
  // Oculto, conserva el suyo.
  const legend = chart.locator('.xp-candles__legend-ind', { hasText: 'RSI' });
  await legend.getByRole('button', { name: 'RSI 14 14: acciones' }).click();
  await legend.getByRole('button', { name: /^Ocultar/ }).click();
  await expect(bar(4)).toHaveCount(0);
  let before = heights().m!;
  await drag(2, -40);
  await expect.poll(() => heights().m).toBeGreaterThan(before);
  expect(heights().r).toBe(0.5);
  // Quitar el maximizado: los demás se siguen guardando y el suyo se olvida.
  await bar(2).getByRole('button', { name: 'Maximizar el panel' }).click();
  await bar(2).getByRole('button', { name: 'Quitar el panel' }).click();
  await expect(bar(3)).toHaveCount(0);
  before = heights().a!;
  await drag(2, -40);
  await expect.poll(() => heights().a).toBeGreaterThan(before);
  expect(Object.keys(heights()).sort()).toEqual(['a', 'r']);
});

test('con un panel maximizado no queda nada de los demás, ni en pantalla ni en la imagen', async ({ page, isMobile }) => {
  const { chart } = await open(page, false, [RSI, MACD, { id: 'e', kind: 'sma', params: { n: 5, src: 0, off: 0 }, color: '#e040fb' }]);
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    const write = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...a) { seen.push(a[0]); return write.apply(this, a); };
  });
  const bar = chart.getByRole('toolbar', { name: 'Panel 3', exact: true });
  if (isMobile) await bar.getByRole('button', { name: 'Opciones del panel' }).click();
  const shown = () => chart.evaluate((el) => {
    const rows = Array.from(el.querySelectorAll<HTMLElement>('.xp-candles__chart tr')).filter((e) => e.offsetHeight);
    return rows.filter((e) => getComputedStyle(e).visibility === 'visible').length;
  });
  const all = await shown();
  await bar.getByRole('button', { name: 'Maximizar el panel' }).click();
  await expect.poll(shown).toBe(2); // el panel y las fechas
  const texts = async () => {
    await page.evaluate(() => { (window as unknown as { seen: string[] }).seen.length = 0; });
    const down = page.waitForEvent('download');
    await chart.getByRole('button', { name: 'Más opciones', exact: true }).click();
    await page.getByText('Descargar imagen', { exact: true }).click();
    await down;
    return page.evaluate(() => (window as unknown as { seen: string[] }).seen.join('|'));
  };
  const alone = await texts();
  expect(alone).toContain('MACD 12 26 9');
  expect(alone).not.toMatch(/RSI|SMA/);
  await bar.getByRole('button', { name: 'Restaurar el panel' }).click();
  await expect.poll(shown).toBe(all);
  expect(await texts()).toMatch(/SMA[^]*RSI|RSI[^]*SMA/);
});

test('con un panel maximizado las fechas no se cortan, y añadir un indicador o poner una plantilla lo suelta', async ({ page, isMobile }) => {
  const SMA = { id: 'e', kind: 'sma', params: { n: 5, src: 0, off: 0 }, color: '#e040fb' };
  const { chart } = await open(page, false, [RSI, MACD, ATR], { 'watchlist.velas.plantillas': [{ name: 'Limpia', indicators: [SMA] }, { name: 'Semanal', indicators: [RSI, MACD] }] });
  const layout = () => chart.evaluate((el) => {
    const rows = Array.from(el.querySelectorAll<HTMLElement>('.xp-candles__chart tr')).filter((r) => r.offsetHeight && r.querySelector('canvas') && getComputedStyle(r).visibility === 'visible');
    return { rows: rows.length, out: Math.round(rows.at(-1)!.getBoundingClientRect().bottom - el.querySelector('.xp-candles__chart')!.getBoundingClientRect().bottom) };
  });
  const maximize = async () => {
    const bar = chart.getByRole('toolbar', { name: 'Panel 2', exact: true });
    const more = bar.getByRole('button', { name: 'Opciones del panel' });
    if (isMobile && (await more.getAttribute('aria-expanded')) === 'false') await more.click();
    await bar.getByRole('button', { name: 'Maximizar el panel' }).click();
    await expect.poll(async () => (await layout()).rows).toBe(2);
  };
  const template = async (name: string) => {
    await chart.getByRole('button', { name: 'Más opciones', exact: true }).click();
    await page.getByText('Plantillas de indicadores', { exact: true }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  };
  await expect.poll(async () => (await layout()).rows).toBe(5);
  await maximize();
  expect((await layout()).out).toBeLessThanOrEqual(2);
  // Un indicador nuevo sobre el precio quedaría detrás: vuelven todos.
  await chart.getByRole('button', { name: /^Indicadores/ }).click();
  await page.getByText('Media exponencial', { exact: true }).click();
  await expect.poll(async () => (await layout()).rows).toBe(5);
  await page.keyboard.press('Escape');
  await maximize();
  await template('Limpia');
  await expect.poll(async () => (await layout()).rows).toBe(2); // el precio y las fechas
  await template('Semanal');
  await expect.poll(async () => (await layout()).rows).toBe(4);
});

test('un panel maximizado sigue así al pasar a un intervalo sin cargar, y la repetición se empieza desde él', async ({ page, isMobile }) => {
  const { chart } = await open(page, false, [INDICATORS[0]!, RSI, MACD]);
  const rows = () => chart.evaluate((el) => Array.from(el.querySelectorAll<HTMLElement>('.xp-candles__chart tr')).filter((r) => r.offsetHeight && r.querySelector('canvas')).length);
  const bar = chart.getByRole('toolbar', { name: 'Panel 2', exact: true });
  if (isMobile) await bar.getByRole('button', { name: 'Opciones del panel' }).click();
  await bar.getByRole('button', { name: 'Maximizar el panel' }).click();
  await expect.poll(rows).toBe(2);
  const loaded = page.waitForResponse((r) => r.url().includes('interval='));
  await chart.focus();
  await page.keyboard.press('1');
  await page.keyboard.type('h');
  await page.keyboard.press('Enter');
  await loaded;
  await page.waitForTimeout(600);
  expect(await rows()).toBe(2);
  await expect(bar.getByRole('button', { name: 'Restaurar el panel' })).toBeVisible();
  await chart.getByRole('button', { name: 'Más opciones', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Repetición de barras' }).click();
  const box = (await chart.locator('.xp-candles__chart').boundingBox())!;
  const at = [box.x + box.width / 3, box.y + box.height / 2] as const;
  await (isMobile ? page.touchscreen.tap(...at) : page.mouse.click(...at));
  await expect(chart.locator('.xp-candles__replay')).toBeVisible();
});

test('el menú de un oscilador no da precios; el del panel del precio, sí', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'Es el menú del botón derecho.');
  const { chart } = await open(page, false, [RSI]);
  const menu = page.getByRole('menu', { name: 'Opciones del gráfico' });
  const items = async (n: number) => {
    const b = (await chart.locator('.xp-candles__chart tr:has(canvas)').nth(n).boundingBox())!;
    await page.mouse.click(b.x + 200, b.y + b.height / 2, { button: 'right' });
    const texts = (await menu.innerText()).replace(/\s+/g, ' ');
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    return texts;
  };
  expect(await items(0)).toMatch(/Copiar precio 1\d,.*Aviso de precio en 1\d,/);
  const sub = await items(1);
  expect(sub).not.toMatch(/precio/i);
  expect(sub).toMatch(/Acercar.*Añadir indicador.*Descargar imagen/);
});

test('con un panel plegado entre dos, tirar de cualquiera de sus bordes cambia el alto del siguiente', async ({ page, isMobile }) => {
  await page.setViewportSize({ width: isMobile ? 412 : 1280, height: 1000 });
  const { chart, prefs } = await open(page, false, [RSI, MACD]);
  const bar = chart.getByRole('toolbar', { name: 'Panel 2', exact: true });
  if (isMobile) await bar.getByRole('button', { name: 'Opciones del panel' }).click();
  await bar.getByRole('button', { name: 'Plegar el panel' }).click();
  const panes = () => chart.evaluate((el) => Array.from(el.querySelectorAll<HTMLElement>('.xp-candles__chart tr')).filter((e) => e.offsetHeight > 12 && e.querySelector('canvas')).map((e) => { const b = e.getBoundingClientRect(); return { x: b.x, top: b.top, h: b.height }; }));
  await expect.poll(async () => (await panes())[1]!.h).toBeLessThan(40);
  const touch = isMobile ? await page.context().newCDPSession(page) : null;
  const drag = async (n: number, dy: number) => {
    const p = (await panes())[n]!;
    const [x, y] = [p.x + 150, p.top - 1];
    if (touch) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let i = 1; i <= 6; i++) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (dy * i) / 6 }] });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      return;
    }
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + dy, { steps: 6 });
    await page.mouse.up();
  };
  for (const [n, dy] of [[2, -40], [2, 20], [1, -30]] as const) {
    const before = await panes();
    await drag(n, dy);
    await expect.poll(async () => Math.abs((await panes())[2]!.h - before[2]!.h + dy)).toBeLessThanOrEqual(2);
    expect(Math.abs((await panes())[1]!.h - before[1]!.h)).toBeLessThanOrEqual(1);
  }
  await expect.poll(() => (prefs['watchlist.velas.alturas'] as Record<string, number> | undefined)?.m).toBeGreaterThan(0.35);
  expect(prefs['watchlist.velas.alturas']).not.toHaveProperty('r');
});

test('lo comparado se vuelve a pedir cada minuto, como el valor, y no durante la repetición', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'Es la misma consulta en los dos.');
  await page.clock.install();
  const asked: string[] = [];
  page.on('request', (r) => { const m = /\/market\/candles\/([^?]+)/.exec(r.url()); if (m) asked.push(decodeURIComponent(m[1]!)); });
  const { chart } = await open(page, false, INDICATORS, { 'watchlist.velas.comparar': [{ symbol: 'BBVA.MC', name: 'BBVA' }] });
  await expect.poll(() => asked).toContain('BBVA.MC');
  await page.clock.runFor(5_000);
  const minute = async () => {
    asked.length = 0;
    await page.clock.runFor(61_000);
    await expect.poll(() => asked).toContain('SAN.MC');
    return asked.filter((s) => s === 'BBVA.MC').length;
  };
  expect(await minute()).toBe(1);
  await chart.getByRole('button', { name: 'Más opciones', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Repetición de barras' }).click();
  const box = (await chart.locator('.xp-candles__chart').boundingBox())!;
  await page.mouse.click(box.x + 300, box.y + 200);
  await expect(chart.locator('.xp-candles__replay')).toBeVisible();
  expect(await minute()).toBe(0);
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
  await page.mouse.move(2, 2); // el aviso flota sobre el gráfico: el ratón daría la cifra de esa vela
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

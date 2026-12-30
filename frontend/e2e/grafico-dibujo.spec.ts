/// <reference lib="dom" />
import { expect, test, type BrowserContext, type Locator, type Page, type Route } from '@playwright/test';
import { mockServer, portfolio, SETTINGS } from './mockServer';

/* Dibujos, marcas y teclado del gráfico de la ficha, contra un servidor simulado que guarda lo dibujado. */
type Drawing = { id: string; type: string; text?: string; levels?: number[]; points: { t: string; p: number }[] };
type Alert = { id: string; symbol: string; name: string; op: string; price: number; note: null; createdAt: string };
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const days = (() => {
  const out: string[] = [];
  for (let d = Date.now() - 86_400_000; out.length < 700; d -= 86_400_000) if (new Date(d).getUTCDay() % 6) out.push(day(d));
  return out.reverse();
})();
const candles = days.map((t, i) => {
  const p = 10 + Math.sin(i / 25) + i / 700;
  return { t, o: p, h: p + 0.1, l: p - 0.1, c: p + 0.05, v: 1_000_000 };
});

async function open(page: Page, { dividends = [] as string[], drawings = [] as Drawing[], prefs = {} as Record<string, unknown>, intraday = 0, alerts = [] as Alert[] } = {}) {
  const s = await mockServer(page);
  const saved = { drawings };
  s.intercept = async (route, path, method) => {
    const json = async (data: unknown) => { await route.fulfill({ json: data }); return true; };
    if (path === '/api/prefs') {
      if (method !== 'GET') Object.assign(prefs, route.request().postDataJSON());
      return json(prefs);
    }
    if (path.startsWith('/api/market/candles/')) {
      const step = new URL(route.request().url()).searchParams.get('interval');
      if (!intraday || !step || step === '1d') return json({ candles, stale: false });
      const hours = days.slice(-intraday).flatMap((d) => Array.from({ length: 8 }, (_, h) => ({ ...candles[0]!, t: `${d}T${String(8 + h).padStart(2, '0')}:00Z` })));
      return json({ candles: hours, stale: false });
    }
    if (alerts.length && path.startsWith('/api/settings')) {
      if (method === 'PUT') {
        const next = route.request().postDataJSON() as Alert;
        alerts = alerts.map((a) => (a.id === next.id ? next : a));
      }
      return json({ ...SETTINGS, priceAlerts: alerts });
    }
    if (alerts.length && path === '/api/bootstrap') {
      const list = { id: 1, name: 'Mi lista', itemCount: 0 };
      const settings = { ...SETTINGS, priceAlerts: alerts };
      return json({ settings, lists: [list], visited: [], touchedOrders: [], listId: 1, watchlist: { list, rows: [], fx: {}, settings, generatedAt: new Date().toISOString() }, portfolio: portfolio(s), prefs });
    }
    if (path.startsWith('/api/market/dividends/')) return json({ dividends: dividends.map((date) => ({ date, amount: 0.1 })), stale: false });
    if (path.includes('/drawings')) {
      if (method !== 'GET') {
        const body = route.request().postDataJSON() as Drawing[] | { drawings: Drawing[] };
        saved.drawings = Array.isArray(body) ? body : body.drawings;
      }
      return json(saved.drawings);
    }
    return false;
  };
  await page.goto('/?valor=SAN.MC');
  // En el móvil la ficha se abre por los datos, y el gráfico no lleva la línea de precios.
  const phone = test.info().project.name === 'movil';
  if (phone) await page.locator('.xp__switch').getByText('Gráfico').tap();
  const chart = page.locator('.xp-candles').first();
  await expect(chart.locator('canvas').first()).toBeVisible();
  if (!phone) await expect(chart.locator('.xp-candles__ohlc')).toBeVisible();
  await expect(chart.locator('.xp-candles__drawnote')).toHaveCount(0);
  const box = (await chart.locator('.xp-candles__chart').boundingBox())!;
  const at = (x: number, y: number) => [box.x + x, box.y + y] as const;
  const more = async (group: string, tool: string) => {
    await chart.getByRole('button', { name: `Más herramientas: ${group}`, exact: true }).click();
    await chart.getByRole('menuitemradio', { name: new RegExp(`^${tool}`) }).first().click();
  };
  const line = async () => {
    await chart.getByRole('button', { name: /^Línea de tendencia/ }).first().click();
    await page.mouse.click(...at(200, 250));
    await page.mouse.click(...at(330, 200));
    await expect.poll(() => saved.drawings.length).toBeGreaterThan(0);
  };
  return { chart, saved, at, more, line, alerts: () => alerts };
}

test.beforeEach(({ isMobile }, info) => { test.skip(!!isMobile && !info.tags.includes('@movil'), 'con ratón y teclado; el código es el mismo con el dedo'); });

test('arrastrar un texto recién escrito, sin pulsar Intro, no lo pierde', async ({ page }) => {
  const { chart, saved, at, more } = await open(page);
  await more('Texto y notas', 'Texto');
  await page.mouse.click(...at(250, 250));
  await expect(chart.getByRole('textbox', { name: 'Texto' })).toBeFocused();
  await page.keyboard.type('Soporte clave');
  await expect.poll(() => saved.drawings.length).toBe(1);
  const before = saved.drawings[0]!.points[0]!;
  await page.mouse.move(...at(262, 245));
  await page.mouse.down();
  await page.mouse.move(...at(290, 260));
  await page.mouse.move(...at(330, 290), { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => saved.drawings[0]!.points[0]!.t).not.toBe(before.t);
  expect(saved.drawings).toHaveLength(1);
  expect(saved.drawings[0]!.text).toBe('Soporte clave');
});

test('las «D» de los dividendos siguen al pasar de diario a semanal y a mensual', async ({ page }) => {
  const { chart } = await open(page, { dividends: [days.at(-20)!, days.at(-60)!, days.at(-90)!] });
  // Puntos del azul de las «D», sin contar otras cosas del mismo color: la diferencia con las «D» apagadas.
  const blue = () => chart.locator('.xp-candles__chart').evaluate((box) => {
    let n = 0;
    for (const c of Array.from(box.querySelectorAll('canvas'))) {
      const { data } = c.getContext('2d')!.getImageData(0, 0, c.width || 1, c.height || 1);
      for (let i = 0; i < data.length; i += 4) if (data[i] === 41 && data[i + 1] === 98 && data[i + 2] === 255 && data[i + 3] === 255) n++;
    }
    return n;
  });
  for (const [step, label] of [['Diario', '1D'], ['Semanal', '1S'], ['Mensual', '1M']] as const) {
    await chart.getByRole('button', { name: 'Todos los intervalos' }).click();
    await chart.getByRole('menuitemradio', { name: step, exact: true }).click();
    await expect(chart.locator('.xp-candles__ohlc')).toContainText(`· ${label} ·`);
    await page.mouse.move(5, 5);
    await expect.poll(blue, { message: step }).toBeGreaterThan(60);
  }
});

test('Escape tras elegir una herramienta de un submenú la suelta, y otra vez cierra la ficha', async ({ page }) => {
  const { chart, more } = await open(page);
  await more('Líneas', 'Rayo');
  await expect(chart.locator('.is-drawing')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(chart.locator('.is-drawing')).toHaveCount(0);
  await expect(chart).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(chart).toHaveCount(0);
});

test('Escape tras elegir un valor en «Comparar» cierra esa ventana, no la ficha', async ({ page }) => {
  const { chart } = await open(page);
  await chart.getByRole('button', { name: 'Comparar o añadir símbolo' }).first().click();
  const modal = page.getByRole('dialog', { name: 'Comparar' });
  await modal.getByText(/^MSCI World/).first().click();
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(chart).toBeVisible();
});

test('Escape tras quitar un indicador en su ventana la cierra, no la ficha', async ({ page }) => {
  const { chart } = await open(page);
  await chart.getByRole('button', { name: 'Indicadores', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Indicadores' });
  await modal.getByRole('searchbox').fill('fuerza relativa');
  await modal.locator('.xp-indmodal__row').first().click();
  await modal.getByRole('searchbox').fill('');
  await modal.getByRole('button', { name: /^En el gráfico/ }).click();
  await modal.getByRole('button', { name: /^Quitar RSI/ }).click();
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(chart).toBeVisible();
});

test('Ctrl+Z recupera un dibujo justo después de borrarlo, con su papelera o con la de todos', async ({ page }) => {
  const { chart, saved, line } = await open(page);
  await line();
  await chart.getByRole('toolbar', { name: 'Dibujo seleccionado' }).getByRole('button', { name: 'Eliminar' }).click();
  await expect.poll(() => saved.drawings.length).toBe(0);
  await page.keyboard.press('Control+z');
  await expect.poll(() => saved.drawings.length).toBe(1);
  await chart.getByRole('button', { name: 'Eliminar dibujos' }).click();
  await page.locator('dialog[open]').getByRole('button', { name: 'Borrar' }).click();
  await expect.poll(() => saved.drawings.length).toBe(0);
  await page.keyboard.press('Control+z');
  await expect.poll(() => saved.drawings.length).toBe(1);
});

test('la repetición con «Ruptura de línea» empieza en la vela elegida', async ({ page }) => {
  const { chart, at } = await open(page, { prefs: { 'watchlist.velas.tipo': 'linebreak' } });
  await chart.getByRole('button', { name: 'Más opciones', exact: true }).first().click();
  await page.getByRole('menuitemcheckbox', { name: 'Repetición de barras' }).click();
  await page.mouse.move(...at(400, 250));
  const legend = chart.locator('.xp-candles__ohlc');
  // Una línea de ruptura no tiene mechas: el máximo y el mínimo son la apertura y el cierre.
  await expect(legend).toHaveText(/A (\S+) M (?:\1 m (\S+) C \2|(\S+) m \1 C \3) /, { useInnerText: true });
  const picked = await legend.innerText();
  await page.mouse.click(...at(400, 250));
  await expect(chart.getByRole('toolbar', { name: 'Repetición de barras' })).toBeVisible();
  await page.mouse.move(5, 5);
  // Sin el ratón encima, la leyenda es la de la última vela a la vista: la pulsada.
  await expect(legend).toHaveText(picked, { useInnerText: true });
});

test('varios gráficos guardados se ven también al abrir la ficha por su enlace', async ({ page }) => {
  await open(page, { prefs: { 'watchlist.velas.disposicion': '2' } });
  const grid = page.getByRole('group', { name: 'Disposición de 2 gráficos' });
  await expect(grid.locator('.xp-grid__cell canvas').first()).toBeVisible();
  // Lo que hay de verdad encima, en las dos mitades de la ventana, es la rejilla.
  const { width, height } = page.viewportSize()!;
  for (const x of [width / 4, (width * 3) / 4]) {
    expect(await page.evaluate(([px, py]) => !!document.elementFromPoint(px!, py!)?.closest('.xp-grid'), [x, height / 2])).toBe(true);
  }
  const box = (await grid.boundingBox())!;
  expect([box.x, box.y, box.width, box.height]).toEqual([0, 0, width, height]);
  // El buscador de la segunda celda se cierra solo él, y el foco vuelve a su botón.
  const second = grid.locator('.xp-grid__cell').nth(1);
  const button = second.locator('.xp-candles__sym');
  for (const close of [() => page.keyboard.press('Escape'), () => second.getByRole('button', { name: 'Cerrar', exact: true }).click()]) {
    await button.click();
    const picker = page.getByRole('dialog', { name: 'Cambiar el símbolo de este gráfico' });
    await expect(picker).toBeVisible();
    await close();
    await expect(picker).toHaveCount(0);
    await expect(grid).toBeVisible();
    await expect(button).toBeFocused();
  }
});

test('un dividendo en el primer día cargado no tira la ficha en intradía', async ({ page }) => {
  const { chart } = await open(page, { dividends: [days.at(-3)!], intraday: 3 });
  await chart.getByRole('button', { name: '1h', exact: true }).click();
  await expect(chart.locator('.xp-candles__ohlc')).toBeVisible();
  await expect(chart.getByRole('button', { name: '1h', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(500);
  await expect(chart).toBeVisible();
});

test('clonar y pegar apartan la copia y la dejan elegida', async ({ page }) => {
  const { chart, saved, line } = await open(page);
  await line();
  const bar = chart.getByRole('toolbar', { name: 'Dibujo seleccionado' });
  await bar.getByRole('button', { name: 'Más opciones del dibujo' }).click();
  await page.getByRole('menuitem', { name: 'Clonar' }).click();
  await expect.poll(() => saved.drawings.length).toBe(2);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await page.keyboard.press('Control+v');
  await expect.poll(() => saved.drawings.length).toBe(4);
  const first = saved.drawings.map((d) => d.points[0]!);
  for (let i = 1; i < 4; i++) {
    expect(first[i]!.t > first[i - 1]!.t).toBe(true);
    expect(first[i]!.p).toBeLessThan(first[i - 1]!.p);
  }
  // Se elige la copia: borrar se lleva la última.
  await page.keyboard.press('Delete');
  await expect.poll(() => saved.drawings.length).toBe(3);
  expect(saved.drawings.map((d) => d.points[0])).toEqual(first.slice(0, 3));
});

test('varios textos anclados elegidos se mueven juntos y no se salen por abajo', async ({ page }) => {
  const pinned = (id: string, k: number): Drawing => ({ id, type: 'anchoredtext', text: 'Mi nota', levels: [k, k], points: [{ t: days.at(-30)!, p: 10 }] });
  const { chart, saved } = await open(page, { drawings: [pinned('a', 0.2), pinned('b', 0.4)] });
  const pane = await chart.locator('.xp-candles__chart').evaluate((box) => {
    const r = Array.from(box.querySelectorAll('canvas')).map((c) => c.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0]!;
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const at = (k: number) => [pane.x + k * pane.w + 15, pane.y + k * pane.h + 10] as const;
  await page.mouse.click(...at(0.2));
  await page.keyboard.down('Control');
  await page.mouse.click(...at(0.4));
  await page.keyboard.up('Control');
  await expect(chart.getByText('2 dibujos')).toBeVisible();
  await page.mouse.move(...at(0.4));
  await page.mouse.down();
  await page.mouse.move(at(0.4)[0] + 80, at(0.4)[1] + 60, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => saved.drawings.map((d) => d.levels![0]! * pane.w)).toEqual([expect.closeTo(0.2 * pane.w + 80, 0), expect.closeTo(0.4 * pane.w + 80, 0)]);
  await page.mouse.move(at(0.4)[0] + 80, at(0.4)[1] + 60);
  await page.mouse.down();
  await page.mouse.move(at(0.4)[0] + 80, pane.y + pane.h - 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => saved.drawings[1]!.levels![1]! * pane.h).toBeCloseTo(pane.h - 24, 0);
});

test.describe('con el dedo', () => {
  test.use({ hasTouch: true });
  test('un toque con temblor pone y elige un dibujo; un deslizamiento, no', async ({ page }) => {
    const { chart, saved, more } = await open(page);
    await chart.getByRole('button', { name: 'Herramientas de dibujo' }).first().click();
    const box = (await chart.locator('.xp-candles__chart').boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const tap = async (x: number, y: number, shake: number) => {
      const [px, py] = [box.x + x, box.y + y];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: px, y: py }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: px + shake, y: py }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const bar = chart.getByRole('toolbar', { name: 'Dibujo seleccionado' });
    await more('Líneas', 'Línea horizontal');
    await tap(300, 250, 30);
    await page.waitForTimeout(300);
    expect(saved.drawings).toHaveLength(0);
    await tap(300, 250, 8);
    await expect.poll(() => saved.drawings.length).toBe(1);
    await tap(300, 120, 0);
    await expect(bar).toHaveCount(0);
    await tap(300, 250, 8);
    await expect(bar).toBeVisible();
    // La trayectoria se termina tocando cerca del último punto.
    await more('Formas', 'Trayectoria');
    for (const [x, y] of [[200, 300], [260, 200], [320, 270], [328, 273]] as const) await tap(x, y, 0);
    await expect.poll(() => saved.drawings.length).toBe(2);
    expect(saved.drawings[1]!.points).toHaveLength(3);
  });
});

const PENDING = 'watchlist.dibujos.pendientes';
const pending = (page: Page) => page.evaluate((key) => localStorage.getItem(key), PENDING);

/** Cierra la app sin red y la reabre con ella: lo dibujado tiene que llegar solo. */
async function closeAndReopen(page: Page, context: BrowserContext, chart: Locator, saved: { drawings: Drawing[] }, draw: () => Promise<void>) {
  const down = (route: Route) => route.abort('internetdisconnected');
  await page.route('**/api/**', down);
  await context.setOffline(true);
  await draw();
  await expect(chart.locator('.xp-candles__unsaved')).toContainText('Se reintenta solo, también al reabrir.');
  expect(saved.drawings).toHaveLength(0);
  await context.setOffline(false);
  await page.goto('/privacidad.html');
  await page.unroute('**/api/**', down);
  expect(saved.drawings).toHaveLength(0);
  await page.goto('/cartera');
  await expect.poll(() => saved.drawings.length, { timeout: 15_000 }).toBe(1);
  await expect.poll(() => pending(page)).toMatch(/^\{"account":"u-1","record":"[^"]+","symbols":\{\}\}$/);
}

test('lo dibujado sin red sobrevive a cerrar la app: se envía al reabrirla, sin abrir el gráfico', async ({ page, context }) => {
  const { chart, saved, at } = await open(page);
  await closeAndReopen(page, context, chart, saved, async () => {
    await chart.getByRole('button', { name: /^Línea de tendencia/ }).first().click();
    await page.mouse.click(...at(200, 250));
    await page.mouse.click(...at(330, 200));
  });
});

test('cerrar sesión borra del navegador los dibujos pendientes', async ({ page }) => {
  const { chart, saved, at } = await open(page);
  await page.route('**/api/drawings/**', (route) => (route.request().method() === 'GET' ? route.fallback() : route.fulfill({ status: 503, json: { error: 'Ahora no' } })));
  await chart.getByRole('button', { name: /^Línea de tendencia/ }).first().click();
  await page.mouse.click(...at(200, 250));
  await page.mouse.click(...at(330, 200));
  await expect(chart.locator('.xp-candles__unsaved')).toBeVisible();
  expect(await pending(page)).toContain('"SAN.MC"');
  await page.getByRole('button', { name: 'Cerrar el detalle' }).first().click();
  await page.getByRole('button', { name: 'Ajustes' }).first().click();
  const settings = page.locator('.dialog--settings');
  await settings.getByRole('button', { name: /cuenta$/i }).click();
  await settings.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
  const ask = page.getByRole('dialog', { name: '¿Descartar los cambios?' });
  await expect(ask).toContainText('Hay cambios sin guardar que se perderán.', { timeout: 10_000 });
  await ask.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect.poll(() => pending(page).catch(() => 'cargando'), { timeout: 10_000 }).toBeNull();
  await page.waitForLoadState();
  await page.waitForTimeout(1000);
  expect(await pending(page)).toBeNull();
  expect(saved.drawings).toHaveLength(0);
});

test('en el móvil, lo dibujado con el dedo sin red también llega al reabrir', { tag: '@movil' }, async ({ page, context, isMobile }) => {
  test.skip(!isMobile, 'con ratón lo cubre la anterior');
  const { chart, saved, more } = await open(page);
  await closeAndReopen(page, context, chart, saved, async () => {
    await chart.getByRole('button', { name: 'Herramientas de dibujo' }).first().tap();
    await more('Líneas', 'Línea de tendencia');
    const box = (await chart.locator('.xp-candles__chart').boundingBox())!;
    await page.touchscreen.tap(box.x + 80, box.y + 160);
    await page.touchscreen.tap(box.x + 200, box.y + 110);
  });
});

test.describe('una horizontal con un aviso a su mismo precio', () => {
  const p = 11;
  const setup = (page: Page, extra: Alert[] = []) => {
    const alert = (id: string, price: number): Alert => ({ id, symbol: 'SAN.MC', name: 'Banco Santander', op: 'above', price, note: null, createdAt: '2026-12-01T10:00:00Z' });
    return open(page, { drawings: [{ id: 'l', type: 'hline', points: [{ t: days.at(-20)!, p }] }], alerts: [alert('a', p), alert('b', p), ...extra] });
  };
  /** Altura de la línea dentro del gráfico, por donde el cursor la encuentra. */
  const find = async (page: Page, at: (x: number, y: number) => readonly [number, number]) => {
    for (let y = 60; y < 420; y += 3) {
      await page.mouse.move(...at(90, y));
      if (await page.locator('.xp-candles__chart').first().getAttribute('data-hover') === 'drawing') return y + 3;
    }
    throw new Error('sin línea');
  };

  test('se elige, y al arrastrarla van con ella; deshacer los devuelve, y borrarla los deja', async ({ page }) => {
    const { chart, saved, alerts, at } = await setup(page);
    const y = await find(page, at);
    await page.mouse.click(...at(90, y));
    await expect(chart.getByRole('button', { name: 'Eliminar', exact: true })).toBeVisible();
    await page.mouse.move(...at(90, y));
    await page.mouse.down();
    await page.mouse.move(...at(90, y + 20));
    await page.mouse.move(...at(90, y + 45));
    await page.mouse.up();
    await expect.poll(() => saved.drawings[0]!.points[0]!.p).toBeLessThan(p);
    const to = Number(saved.drawings[0]!.points[0]!.p.toFixed(saved.drawings[0]!.points[0]!.p >= 10 ? 2 : 3));
    await expect.poll(() => alerts().map((a) => a.price)).toEqual([to, to]);
    await page.keyboard.press('Control+z');
    await expect.poll(() => alerts().map((a) => a.price)).toEqual([p, p]);
    await page.mouse.click(...at(90, y));
    await page.keyboard.press('Delete');
    await expect.poll(() => saved.drawings.length).toBe(0);
    expect(alerts().map((a) => a.price)).toEqual([p, p]);
  });

  test('con el dedo se elige y se arrastra igual', { tag: '@movil' }, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'con el dedo');
    const { chart, saved, alerts, at } = await setup(page);
    const y = await find(page, at);
    await page.touchscreen.tap(...at(90, y));
    await expect(chart.locator('.xp-candles__bottom').getByRole('button', { name: 'Eliminar', exact: true })).toBeVisible();
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', dy?: number) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: dy == null ? [] : [{ x: at(90, y)[0], y: at(90, y)[1] + dy }] });
    await touch('touchStart', 0);
    for (const dy of [10, 25, 45]) await touch('touchMove', dy);
    await touch('touchEnd');
    await expect.poll(() => saved.drawings[0]!.points[0]!.p).toBeLessThan(p);
    await expect.poll(() => alerts().every((a) => a.price < p)).toBe(true);
  });
});

test('en la repetición, las fechas a la vista avanzan con las velas', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'en el móvil no salen');
  const { chart, at } = await open(page);
  await chart.getByRole('button', { name: 'Más opciones', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Repetición de barras' }).click();
  await page.mouse.click(...at(300, 250));
  const day = async () => (await chart.locator('.xp-candles__replay .num').innerText()).trim().replace(/^0/, '').replaceAll("'", '');
  const range = () => chart.locator('.xp-candles__range').getAttribute('title');
  await expect.poll(range).toContain(`– ${await day()}`);
  const first = await day();
  // Más de lo que tarda en olvidarse el clic de la persona.
  await page.waitForTimeout(800);
  for (let i = 0; i < 5; i++) await chart.getByRole('button', { name: 'Siguiente vela' }).click();
  expect(await day()).not.toBe(first);
  await expect.poll(range).toContain(`– ${await day()}`);
});

test('la imagen de la repetición lleva la fecha de la vela que enseña', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __texts: string[] };
    w.__texts = [];
    const fill = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args) { w.__texts.push(args[0]); return fill.apply(this, args); };
  });
  const { chart, at } = await open(page);
  await chart.getByRole('button', { name: 'Más opciones', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Repetición de barras' }).click();
  await page.mouse.click(...at(300, 250));
  await expect(chart.getByRole('toolbar', { name: 'Repetición de barras' })).toBeVisible();
  const shown = (await chart.locator('.xp-candles__replay .num').innerText()).trim();
  await chart.getByRole('button', { name: 'Más opciones', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Descargar imagen' }).click();
  const title = () => page.evaluate(() => (window as unknown as { __texts: string[] }).__texts.find((t) => t.startsWith('SAN.MC ·')) ?? '');
  await expect.poll(title).toContain('SAN.MC');
  // «05 nov '26» en la barra, «5 nov 2026» en la imagen.
  expect(await title()).toContain(shown.replace(/^0/, '').replaceAll("'", '20'));
});

for (const [layout, width] of [['1', 768], ['2', 1366], ['4', 1440], ['4', 1024]] as const) {
  test(`mover la vista no cambia el alto del gráfico: disposición ${layout} a ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const { chart } = await open(page, { prefs: { 'watchlist.velas.disposicion': layout } });
    if (layout !== '1') await expect(page.locator('.xp-grid__cell .xp-candles__ohlc')).toHaveCount(Number(layout));
    const canvas = chart.locator('.xp-candles__chart');
    const box = (await canvas.boundingBox())!;
    const buttons = await chart.locator('.xp-candles__bottom button').count();
    await page.mouse.move(box.x + 150, box.y + 100);
    await page.mouse.down();
    await page.mouse.move(box.x + 220, box.y + 100, { steps: 4 });
    await page.mouse.up();
    const range = chart.locator('.xp-candles__range');
    await expect(range).toContainText('–');
    expect((await canvas.boundingBox())!.height).toBe(box.height);
    expect(await chart.locator('.xp-candles__bottom button').count()).toBe(buttons);
    // Lo que se lee, entero; ningún texto de los tres pide más sitio del que le da su medida.
    const cut = await range.evaluate((el) => Array.from(el.children).map((s, i) => {
      const c = s.cloneNode(true) as HTMLElement;
      c.textContent = ['28 sept 25 – 28 sept 26', '28 sept – 30 sept', 'sept – sept'][i]!;
      Object.assign(c.style, { display: 'inline', position: 'fixed' });
      el.append(c);
      const w = c.getBoundingClientRect().width;
      c.remove();
      return [w, [142, 108, 64][i]!] as const;
    }).filter(([w, room]) => w > room));
    expect(cut).toEqual([]);
  });
}

test('la horizontal del «+» del eje sale con la plantilla predeterminada, como con el atajo', async ({ page }) => {
  const style = { color: '#e53935', width: 3, style: 'dashed' };
  const { chart, saved, at } = await open(page, { prefs: { 'watchlist.velas.plantillasDibujo': [{ id: 't', name: 'Soporte', type: 'hline', def: true, ...style }] } });
  await page.mouse.move(...at(250, 150));
  await chart.getByRole('button', { name: 'Añadir a este precio' }).click();
  await page.getByRole('menuitem', { name: /^Línea horizontal en/ }).click();
  await expect.poll(() => saved.drawings.length).toBe(1);
  await expect(chart.getByRole('button', { name: 'Eliminar', exact: true })).toBeVisible();
  await page.keyboard.press('Alt+h');
  await page.mouse.click(...at(250, 220));
  await expect.poll(() => saved.drawings.length).toBe(2);
  for (const d of saved.drawings) expect(d).toMatchObject({ type: 'hline', ...style });
});

test('al imprimir con varios gráficos sale la página de detrás, no su marco vacío', async ({ page }) => {
  await open(page, { prefs: { 'watchlist.velas.disposicion': '4' } });
  await expect(page.locator('.xp-grid')).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.xp-grid')).toBeHidden();
});

test.describe('con otro dispositivo', () => {
  const flat = (id: string, p: number): Drawing => ({ id, type: 'hline', points: [{ t: days.at(-30)!, p }] });
  /** Se vuelve a la app hasta que se cumpla: lo leído hace menos de cinco segundos no se vuelve a pedir. */
  const back = (page: Page, check: () => Promise<void>) => expect(async () => {
    await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); });
    await check();
  }).toPass({ timeout: 15_000, intervals: [500] });

  test('al volver se ve lo que ha dibujado y lo que ha borrado, y «Deshacer» no lo devuelve', async ({ page }) => {
    const { chart, saved, line } = await open(page);
    const trash = chart.getByRole('button', { name: 'Eliminar dibujos' });
    const undo = chart.getByRole('button', { name: 'Deshacer', exact: true }).first();
    await line();
    saved.drawings = [];
    await back(page, () => expect(trash).toBeDisabled({ timeout: 400 }));
    await undo.click();
    await expect(undo).toBeDisabled();
    await expect(trash).toBeDisabled();
    expect(saved.drawings).toEqual([]);
    saved.drawings = [flat('otro', 10)];
    await back(page, () => expect(trash).toBeEnabled({ timeout: 400 }));
  });

  test('lo suyo no entra a mitad de un arrastre, y al soltar quedan los dos', async ({ page }) => {
    const { chart, saved, at, line } = await open(page);
    await line();
    const mine = saved.drawings[0]!;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(5_200);
    await page.mouse.move(...at(265, 225));
    await page.mouse.down();
    await page.mouse.move(...at(275, 235), { steps: 3 });
    saved.drawings = [mine, flat('otro', 10)];
    const read = page.waitForResponse((r) => r.url().includes('/drawings') && r.request().method() === 'GET');
    await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); });
    await read;
    await page.mouse.move(...at(300, 260), { steps: 3 });
    await page.mouse.up();
    await expect.poll(() => saved.drawings.find((d) => d.id === mine.id)?.points[0]!.p).not.toBe(mine.points[0]!.p);
    expect(saved.drawings.map((d) => d.id)).toEqual([mine.id, 'otro']);
    await expect(chart.getByRole('button', { name: 'Eliminar dibujos' })).toBeEnabled();
  });
});

test('el aviso de una línea dice dónde está con los decimales de una cotización', async ({ page }) => {
  const { chart, line } = await open(page);
  await line();
  await chart.getByRole('button', { name: 'Más opciones del dibujo' }).click();
  await page.getByText('Aviso al cruzar la línea').click();
  await expect(page.getByRole('dialog', { name: /^Aviso en la línea/ })).toContainText(/La línea está ahora en \d+,\d{2,3}\s/);
});

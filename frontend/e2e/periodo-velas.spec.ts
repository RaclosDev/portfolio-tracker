/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mockServer } from './mockServer';

/* El periodo de abajo va con el tamaño de la vela, y el botón marcado es lo que se ve. */
const DAY = 86_400_000;
const MIN: Record<string, number> = { '1m': 1, '5m': 5, '15m': 15, '30m': 30, '1h': 60, '4h': 240 };
const days = (n: number) => {
  const out: number[] = [];
  for (let d = Math.floor(Date.now() / DAY) * DAY - DAY; out.length < n; d -= DAY) if (new Date(d).getUTCDay() % 6) out.push(d);
  return out.reverse();
};
const bars = (ts: number[], daily: boolean) => ts.map((t, i) => {
  const p = 10 + (i % 7) / 10;
  return { t: daily ? new Date(t).toISOString().slice(0, 10) : `${new Date(t).toISOString().slice(0, 16)}Z`, o: p, h: p + 0.1, l: p - 0.1, c: p, v: 100 };
});

async function open(page: Page, isMobile: boolean, prefs: Record<string, unknown> = {}, history = 1400) {
  const s = await mockServer(page);
  s.intercept = async (route, path, method) => {
    if (path === '/api/prefs') {
      if (method !== 'GET') Object.assign(prefs, route.request().postDataJSON());
      await route.fulfill({ json: prefs });
      return true;
    }
    if (!path.startsWith('/api/market/candles/')) return false;
    const url = new URL(route.request().url());
    const step = MIN[url.searchParams.get('interval') ?? ''];
    const ts = step
      ? days(Math.min(history, step === 1 ? 6 : step < 60 ? 25 : 130)).flatMap((d) => Array.from({ length: Math.ceil(510 / step) }, (_, i) => d + (480 + i * step) * 60_000))
      : days(history);
    await route.fulfill({ json: { candles: bars(ts, !step), stale: false } });
    return true;
  };
  await page.goto('/?valor=SAN.MC');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  if (isMobile) await dialog.getByText('Gráfico', { exact: true }).first().click();
  const chart = page.locator('.xp-candles').first();
  await expect(chart.locator('canvas').first()).toBeVisible();
  const pick = async (_value: string, title: string) => {
    await chart.getByRole('button', { name: isMobile ? 'Intervalo' : 'Todos los intervalos', exact: true }).click();
    await chart.getByRole('menuitemradio', { name: title, exact: true }).click();
  };
  const on = chart.locator('.xp-candles__periods button[aria-pressed="true"]');
  return { chart, pick, on, prefs };
}

test('cada tamaño de vela abre con su periodo, y lo elegido a mano se recuerda solo en el suyo', async ({ page, isMobile }) => {
  // El periodo único de antes no pasa a ninguno.
  const { chart, pick, on, prefs } = await open(page, isMobile, { 'watchlist.velas.periodo': '1y' });
  await expect(on).toHaveText('6M');
  await pick('1m', '1 minuto');
  await expect(on).toHaveText('1D');
  await pick('5m', '5 minutos');
  await expect(on).toHaveText('1D');
  await pick('1h', '1 hora');
  await expect(on).toHaveText('1M');
  await chart.locator('.xp-candles__periods').getByRole('button', { name: '5D', exact: true }).click();
  await expect(on).toHaveText('5D');
  await pick('D', 'Diario');
  await expect(on).toHaveText('6M');
  await pick('1h', '1 hora');
  await expect(on).toHaveText('5D');
  await expect.poll(() => prefs['watchlist.velas.periodos']).toEqual({ '1h': '5d' });
});

test('con poca historia se marca «Todo», que es lo que se ve', async ({ page, isMobile }) => {
  const { chart, on } = await open(page, isMobile, {}, 30);
  await expect(on).toHaveText('Todo');
  await expect(chart.locator('.xp-candles__periods').getByRole('button', { name: '5A', exact: true })).toBeDisabled();
});

test('lo movido a mano no lo recoloca la llegada de velas, y sin marcar ningún periodo', async ({ page, isMobile }) => {
  test.skip(isMobile, 'la rueda es de escritorio; el código es el mismo');
  const { chart, pick, on } = await open(page, isMobile);
  await pick('5m', '5 minutos');
  await expect(on).toHaveText('1D');
  const box = (await chart.locator('.xp-candles__chart').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 80);
  await page.mouse.wheel(0, 400);
  await expect(on).toHaveCount(0);
  const range = chart.locator('.xp-candles__range');
  await expect(range).toBeVisible();
  const before = await range.textContent();
  await page.waitForTimeout(2500);
  expect(await range.textContent()).toBe(before);
  await expect(on).toHaveCount(0);
  await chart.locator('.xp-candles__periods').getByRole('button', { name: '1D', exact: true }).click();
  await expect(on).toHaveText('1D');
});

test('los periodos son los mismos con cualquier vela, y el que no se lee cambia la vela solo', async ({ page, isMobile }) => {
  const { chart, pick, on } = await open(page, isMobile);
  const row = chart.locator('.xp-candles__periods button');
  const all = ['1D', '5D', '1M', '3M', '6M', 'Año', '1A', '5A', 'Todo'];
  for (const title of ['1 minuto', '5 minutos', '15 minutos', '1 hora', '4 horas', 'Diario', 'Semanal', 'Mensual']) {
    await pick('', title);
    await expect(row).toHaveText(all);
    await expect(row.filter({ hasText: /^5A$/ })).toBeEnabled(); // con más de cinco años de historia, ninguna vela lo apaga
    await expect(on).toHaveCount(1);
  }
  const step = isMobile ? chart.getByRole('button', { name: 'Intervalo', exact: true }) : chart.getByRole('group', { name: 'Intervalo' }).locator('button[aria-pressed="true"]');
  const go = async (period: string, vela: string) => {
    await row.filter({ hasText: new RegExp(`^${period}$`) }).click();
    await expect(step).toHaveText(vela);
    await expect(on).toHaveText(period);
  };
  await pick('', '1 minuto');
  await expect(step).toHaveText('1m');
  await go('1M', '2h');
  await pick('', '1 minuto');
  await go('1A', 'D');
  await go('1D', '5m');
  // Con una vela que ya vale, no se toca.
  await pick('', '1 hora');
  await go('5D', '1h');
  // Y elegir la vela sigue abriendo su periodo.
  await pick('', 'Semanal');
  await expect(on).toHaveText('5A');
});

test('una vela propia, los dividendos a la vista y el calendario de la app', async ({ page, isMobile }) => {
  const { chart, on } = await open(page, isMobile);
  const menu = chart.getByRole('button', { name: isMobile ? 'Intervalo' : 'Todos los intervalos', exact: true });
  await menu.click();
  const form = chart.getByRole('form', { name: 'Vela personalizada' });
  await expect(form.getByRole('button', { name: 'Añadir' })).toBeDisabled();
  // La casilla y el desplegable, iguales, también con el foco del teclado.
  const look = (l: Locator) => l.evaluate((e) => {
    const s = getComputedStyle(e);
    return [e.getBoundingClientRect().height, s.borderRadius, s.border, s.backgroundColor, s.fontSize, s.outline, s.outlineOffset];
  });
  const count = form.getByLabel('Cuántos');
  const unit = form.getByRole('button', { name: 'Unidad: Horas' });
  await page.mouse.move(0, 0);
  await count.focus();
  const [countOn, unitOff] = [await look(count), await look(unit)];
  await page.keyboard.press('Tab');
  await expect(unit).toBeFocused();
  expect(await look(unit)).toEqual(countOn);
  expect(await look(count)).toEqual(unitOff);
  await count.fill('3');
  await form.getByRole('button', { name: 'Unidad: Horas' }).click();
  await form.getByRole('menuitemradio', { name: 'Días' }).click();
  await form.getByRole('button', { name: 'Añadir' }).click();
  await expect(on).toHaveText('1A');
  await menu.click();
  await expect(chart.getByRole('menuitemradio', { name: '3 días' })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  if (!isMobile) await menu.click();

  const div = chart.getByRole('button', { name: 'Ajustar por dividendos' });
  await expect(div).toBeInViewport({ ratio: 1 });
  await div.click();
  await expect(div).toHaveAttribute('aria-pressed', 'true');

  await expect(chart.locator('input[type="date"]')).toHaveCount(0);
  if (isMobile) await chart.getByRole('button', { name: 'Escala y fecha' }).click();
  await chart.getByRole('button', { name: 'Ir a una fecha' }).click();
  const calendar = page.getByRole('dialog', { name: 'Ir a una fecha' });
  await expect(calendar).toBeInViewport({ ratio: 1 });
  await calendar.getByRole('button', { name: /anterior/ }).click();
  await calendar.locator('.date-pop__day:not(:disabled)').first().click();
  await expect(calendar).toBeHidden();
  await expect(on).toHaveCount(0); // la vista ya no es la del periodo
});

test('Escape deja la repetición de barras sin cerrar la ficha', async ({ page, isMobile }) => {
  const { chart } = await open(page, isMobile);
  const start = async () => {
    await chart.getByRole('button', { name: 'Más opciones' }).click();
    await chart.getByRole('menuitemcheckbox', { name: 'Repetición de barras' }).click();
    await expect(chart.getByText('Pulsa la vela desde la que quieres repetir')).toBeVisible();
  };
  await start();
  await page.keyboard.press('Escape');
  await expect(chart.getByText('Pulsa la vela desde la que quieres repetir')).toBeHidden();
  await expect(chart).toBeVisible();

  await start();
  const box = (await chart.locator('.xp-candles__chart').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 60);
  const bar = chart.getByRole('toolbar', { name: 'Repetición de barras' });
  await expect(bar).toBeVisible();
  // Un diálogo encima se cierra antes que la repetición.
  await chart.getByRole('button', { name: 'Más opciones' }).click();
  await chart.getByRole('menuitem', { name: 'Ajustes del gráfico' }).click();
  const options = page.getByRole('dialog', { name: 'Ajustes del gráfico' });
  await expect(options).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(options).toBeHidden();
  await expect(bar).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bar).toBeHidden();
  await expect(chart).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(chart).toBeHidden();
});

test('«Centrar» deja el gráfico y la ficha como recién abiertos', async ({ page, isMobile }) => {
  const { chart, on } = await open(page, isMobile);
  await expect(on).toHaveText('6M');
  const center = chart.getByRole('button', { name: 'Centrar', exact: true });
  const box = (await chart.locator('.xp-candles__chart').boundingBox())!;
  const drag = async () => {
    if (isMobile) await page.touchscreen.tap(box.x + 5, box.y + 5);
    await page.mouse.move(box.x + 120, box.y + 150);
    await page.mouse.down();
    await page.mouse.move(box.x + 260, box.y + 150, { steps: 6 });
    await page.mouse.up();
    await expect(on).toHaveCount(0);
  };
  if (isMobile) await expect(center).toHaveCount(0); // solo cuando hace falta
  await drag();
  await center.click();
  await expect(on).toHaveText('6M');
  if (isMobile) await expect(center).toHaveCount(0);
});

for (const [name, path, row] of [['Vigilar', '/demo/lista/4', 'Inditex'], ['Cartera', '/demo/cartera/abiertas', 'Banco Santander']] as const) {
  test(`«Centrar» recoloca la ficha en ${name}`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'en el móvil la ficha ocupa la pantalla');
    await page.goto(path);
    await page.locator('tr.row', { hasText: row }).first().locator('.name-btn').click();
    const ficha = page.locator('.xp').first();
    await expect(ficha.locator('.xp-candles canvas').first()).toBeVisible();
    const y = async () => Math.round((await ficha.boundingBox())!.y);
    let last = NaN;
    await expect.poll(async () => { const now = await y(); const same = now === last; last = now; return same; }, { intervals: [400] }).toBe(true);
    const opened = await y();
    await page.evaluate(() => window.scrollBy({ top: -160, behavior: 'instant' }));
    expect(Math.abs((await y()) - opened)).toBeGreaterThan(40);
    await ficha.getByRole('button', { name: 'Centrar', exact: true }).click();
    await expect.poll(async () => Math.abs((await y()) - opened)).toBeLessThan(4);
  });
}

test('la barra de arriba enseña siempre el intervalo puesto y no se pisa con «Más opciones»', async ({ page, isMobile }) => {
  test.skip(isMobile, 'En el móvil el intervalo es un desplegable.');
  const { chart } = await open(page, isMobile);
  for (const size of ['', '20px']) for (const width of [768, 800, 1024, 1180]) {
    await page.evaluate((s) => { document.documentElement.style.fontSize = s; }, size);
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => chart.evaluate((el) => {
      const box = (s: string) => el.querySelector(s)!.getBoundingClientRect();
      const on = box('.xp-candles__favsteps .on'), steps = box('.xp-candles__favsteps'), last = Array.from(el.querySelectorAll('.xp-candles__scroll > *')).at(-1)!.getBoundingClientRect();
      return on.left >= steps.left - 1 && on.right <= steps.right + 1 && last.right <= box('.xp-candles__pin').left + 1;
    }), `${width} ${size}`).toBe(true);
  }
});

test('en el móvil, la barra de la repetición cabe en el gráfico', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Solo con el dedo.');
  const { chart } = await open(page, isMobile);
  await page.setViewportSize({ width: 360, height: 760 });
  await chart.getByRole('button', { name: 'Más opciones', exact: true }).tap();
  await page.getByText(/repetici/i).last().tap();
  const box = (await chart.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width * 0.4, box.y + box.height * 0.5);
  const bar = (await chart.locator('.xp-candles__replay').boundingBox())!;
  expect(bar.x).toBeGreaterThanOrEqual(box.x);
  expect(bar.x + bar.width).toBeLessThanOrEqual(box.x + box.width);
  await expect(chart.getByRole('button', { name: 'Elegir otra vela' })).toBeVisible();
});

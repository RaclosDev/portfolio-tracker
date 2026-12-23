/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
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
      ? days(Math.min(history, 25)).flatMap((d) => Array.from({ length: Math.ceil(510 / step) }, (_, i) => d + (480 + i * step) * 60_000))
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
  const pick = async (value: string, title: string) => {
    if (isMobile) return void await chart.getByLabel('Intervalo', { exact: true }).selectOption(value);
    await chart.getByRole('button', { name: 'Todos los intervalos' }).click();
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
  await expect(on).toHaveText(isMobile ? '2H' : '1D');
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
  const { on } = await open(page, isMobile, {}, 30);
  await expect(on).toHaveText('Todo');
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

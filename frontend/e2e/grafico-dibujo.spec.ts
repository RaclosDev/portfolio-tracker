/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { mockServer } from './mockServer';

/* Dibujos, marcas y teclado del gráfico de la ficha, contra un servidor simulado que guarda lo dibujado. */
type Drawing = { id: string; type: string; text?: string; points: { t: string; p: number }[] };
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

async function open(page: Page, { dividends = [] as string[], drawings = [] as Drawing[], prefs = {} as Record<string, unknown>, intraday = 0 } = {}) {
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
  const chart = page.locator('.xp-candles').first();
  await expect(chart.locator('canvas').first()).toBeVisible();
  await expect(chart.locator('.xp-candles__ohlc')).toBeVisible();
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
  return { chart, saved, at, more, line };
}

test.beforeEach(({ isMobile }) => { test.skip(!!isMobile, 'con ratón y teclado; el código es el mismo con el dedo'); });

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

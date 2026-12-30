/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';

/* La barra de arriba del gráfico y «Centrar», en Vigilar y en Cartera, con ratón y con el dedo. */
const PLACES = [['Vigilar', '/demo/lista/4', 'Inditex'], ['Cartera', '/demo/cartera/abiertas', 'Banco Santander']] as const;

async function open(page: Page, path: string, row: string) {
  await page.goto(path);
  await page.locator('tr.row, .holding-card, .wl-card', { hasText: row }).first().locator('.name-btn').click();
  const chart = page.locator('.xp-candles').first();
  const tab = page.getByRole('tab', { name: 'Gráfico' }).or(page.getByRole('button', { name: 'Gráfico', exact: true })).first();
  await expect(chart.locator('canvas').first().or(tab).first()).toBeVisible();
  if (!(await chart.isVisible())) await tab.click();
  await expect(chart.locator('canvas').first()).toBeVisible();
  return chart;
}

/** Botones de la barra que no se pueden pulsar, tras deslizar hasta ellos lo que se desliza. */
const blocked = (page: Page) => page.evaluate(async () => {
  const out: string[] = [];
  const top = document.querySelector('.xp-candles .xp-candles__top')!;
  top.scrollIntoView({ block: 'center' });
  const buttons = Array.from(top.querySelectorAll<HTMLElement>('button')).filter((b) => b.offsetWidth && !b.closest('[popover]'));
  for (const b of buttons) {
    b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    await new Promise(requestAnimationFrame);
    const r = b.getBoundingClientRect();
    const hits = [0.1, 0.5, 0.9].every((k) => b.contains(document.elementFromPoint(r.left + r.width * k, r.top + r.height / 2)));
    if (!hits || r.left < 0 || r.right > innerWidth) out.push(b.getAttribute('aria-label') ?? b.innerText);
  }
  top.querySelectorAll('.xp-candles__scroll, .xp-candles__favsteps').forEach((s) => { s.scrollLeft = 0; });
  return [buttons.length < 5, ...out];
});

for (const [name, path, row] of PLACES) {
  test(`todos los botones de la barra se pueden pulsar a cualquier ancho en ${name}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    const chart = await open(page, path, row);
    const check = async (where: string) => {
      for (const width of [320, 360, 390, 430, 600, 700, 720, 744, 768, 800, 820, 834, 900, 960, 1024, 1100, 1180, 1280, 1366, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        if (!(await chart.isVisible())) await page.getByRole('tab', { name: 'Gráfico' }).or(page.getByRole('button', { name: 'Gráfico', exact: true })).first().click();
        await expect.poll(() => blocked(page), { message: `${where} ${width}` }).toEqual([false]);
      }
    };
    await check('ficha');
    // La de CSS, que es la del móvil: en la del navegador el tamaño lo pone la pantalla.
    await chart.evaluate((el) => { el.requestFullscreen = () => Promise.reject(new Error('no')); });
    await chart.getByRole('button', { name: 'Pantalla completa', exact: true }).click();
    await expect(chart).toHaveClass(/is-full/);
    await check('pantalla completa');
  });

  test(`en una tableta, «Centrar» deja la fila del valor bajo la cabecera en ${name}`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Con el dedo la cabecera se esconde al bajar.');
    await page.setViewportSize({ width: 820, height: 1000 });
    const chart = await open(page, path, row);
    await page.waitForTimeout(1500); // la ficha se coloca al abrirse
    const gap = () => chart.evaluate((el) => {
      const tr = el.closest('tr')!, prev = tr.previousElementSibling as HTMLElement | null;
      const top = (prev?.offsetHeight ? prev : tr).getBoundingClientRect().top;
      return [Math.abs(Math.round(top - document.querySelector<HTMLElement>('.topbar')!.offsetHeight)), top >= document.querySelector('.topbar')!.getBoundingClientRect().bottom - 1];
    });
    for (const by of [90, -120, 60]) {
      await page.evaluate((y) => window.scrollBy({ top: y, behavior: 'instant' }), by);
      await chart.getByRole('button', { name: 'Centrar', exact: true }).click();
      await expect.poll(gap).toEqual([0, true]);
    }
  });
}

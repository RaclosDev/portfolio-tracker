import { expect, test } from '@playwright/test';
import { mockServer, TODAY } from './mockServer';

test('la previsión de dividendos sale por mes, y un mes enseña solo sus pagos', async ({ page }) => {
  await page.goto('/demo/cartera/dividendos');
  await expect(page.getByRole('heading', { name: 'Lo que esperas cobrar' })).toBeVisible();
  const months = page.getByRole('group', { name: 'Previsión por mes' }).getByRole('button');
  await expect(months).toHaveCount(13);
  const calendar = page.getByRole('region', { name: 'Calendario' });
  // Los meses: «Por apuntar», que va delante, no es uno.
  await expect(calendar.getByRole('heading', { level: 3, name: / de \d{4}$/ })).toHaveCount(4);
  await calendar.getByRole('button', { name: 'Ver los 12 meses' }).click();
  expect(await calendar.getByRole('heading', { level: 3 }).count()).toBeGreaterThan(4);

  await page.locator('.dividend-months button:enabled').first().click();
  await expect(calendar.getByRole('heading', { level: 3 })).toHaveCount(1);
  await calendar.getByRole('button', { name: 'Ver todos los meses' }).click();
  const width = await page.locator('html').evaluate((el) => (el as unknown as { scrollWidth: number; clientWidth: number }).scrollWidth);
  expect(width).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test('sin conexión, la previsión enseña lo último que llegó en vez de un error', async ({ page }) => {
  const s = await mockServer(page);
  s.ops.push({ id: 1, version: 0, date: '2025-01-10', ticker: 'SAN', type: 'buy', shares: 10, price: 4, fees: 0, fxRate: 1, amountEur: 40, needsReview: false, source: 'manual', broker: null, notes: null });
  let down = false;
  const paid = new Date(Date.parse(TODAY) - 100 * 86_400_000).toISOString().slice(0, 10);
  s.intercept = async (route, path) => {
    if (path !== '/api/portfolio/dividends') return false;
    await (down ? route.abort('internetdisconnected') : route.fulfill({ json: { SAN: { dividends: [{ date: paid, amount: 0.5 }], stale: false } } }));
    return true;
  };
  // Sin abrir Dividendos: la previsión se guarda sola al rato de entrar.
  await page.goto('/lista/1');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('watchlist.visto') ?? ''), { timeout: 15_000 }).toContain('portfolio-dividends');
  const title = page.getByRole('heading', { name: 'Lo que esperas cobrar' });
  down = true;
  await page.goto('/cartera/dividendos');
  await expect(title).toBeVisible();
  await expect.poll(() => s.calls.filter((c) => c.path === '/api/portfolio/dividends').length).toBeGreaterThan(1);
  await expect(page.getByText('No se ha podido cargar la previsión')).toHaveCount(0);
  // Pero se dice que puede faltar algo, y al volver la red se pone al día.
  const old = page.getByText('la previsión puede estar incompleta');
  await expect(old).toBeVisible();
  down = false;
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(old).toHaveCount(0);
});

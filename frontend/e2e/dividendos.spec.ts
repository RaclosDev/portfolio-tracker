import { expect, test } from '@playwright/test';

test('la previsión de dividendos sale por mes, y un mes enseña solo sus pagos', async ({ page }) => {
  await page.goto('/demo/cartera/dividendos');
  await expect(page.getByRole('heading', { name: 'Lo que esperas cobrar' })).toBeVisible();
  const months = page.getByRole('group', { name: 'Previsión por mes' }).getByRole('button');
  await expect(months).toHaveCount(13);
  const calendar = page.getByRole('region', { name: 'Calendario' });
  await expect(calendar.getByRole('heading', { level: 3 })).toHaveCount(4);
  await calendar.getByRole('button', { name: 'Ver los 12 meses' }).click();
  expect(await calendar.getByRole('heading', { level: 3 }).count()).toBeGreaterThan(4);

  await page.locator('.dividend-months button:enabled').first().click();
  await expect(calendar.getByRole('heading', { level: 3 })).toHaveCount(1);
  await calendar.getByRole('button', { name: 'Ver todos los meses' }).click();
  const width = await page.locator('html').evaluate((el) => (el as unknown as { scrollWidth: number; clientWidth: number }).scrollWidth);
  expect(width).toBeLessThanOrEqual(page.viewportSize()!.width);
});

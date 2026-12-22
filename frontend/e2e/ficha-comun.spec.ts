import { expect, test } from '@playwright/test';

test('la ficha es la misma en Vigilar y en Cartera: igual gráfico, igual panel', async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil el gráfico ocupa toda la pantalla');
  const sizes: number[][] = [];
  for (const url of ['/demo/lista/1', '/demo/cartera/abiertas']) {
    await page.goto(url);
    await page.locator('tr.row .name-btn').first().click();
    const box = async (s: string) => { const b = (await page.locator(s).boundingBox())!; return [b.x, b.width].map(Math.round); };
    await expect(page.locator('.xp-candles')).toBeVisible();
    sizes.push([...await box('.xp__visual'), ...await box('.xp__data')]);
  }
  expect(sizes[1]).toEqual(sizes[0]);
});

test('en un fondo, todas las pestañas del panel caben y el gráfico no se quita', async ({ page, isMobile }) => {
  test.skip(isMobile, 'las pestañas del panel son de escritorio');
  await page.goto('/demo/cartera/abiertas');
  await page.locator('tr.row', { hasText: 'SXR8' }).locator('.name-btn').click();
  const tabs = page.locator('.xp__data .xp__tabs');
  await tabs.getByRole('tab', { name: 'Fondo' }).click();
  await expect(page.locator('.fund-holdings')).toBeVisible();
  await expect(page.locator('.xp-candles')).toBeVisible();
  expect(await tabs.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

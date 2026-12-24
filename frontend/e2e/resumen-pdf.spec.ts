import { expect, test } from '@playwright/test';

/** Las hojas se cuentan justo después de `beforeprint`: lo que se recoloque más tarde deja una en blanco al final. */
test('el Resumen se coloca como en el papel antes de imprimir y vuelve a su sitio después', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/demo/cartera');
  const cards = () => page.evaluate(() => Array.from(document.querySelectorAll('.portfolio-overview .pcard')).map((e) => e.className.replace('pcard portfolio-', '')));
  await expect(page.locator('.portfolio-charts, .portfolio-mix')).toHaveCount(2);
  const screen = await cards();
  const during = await page.evaluate(() => {
    window.dispatchEvent(new Event('beforeprint'));
    return Array.from(document.querySelectorAll('.portfolio-overview .pcard')).map((e) => e.className.replace('pcard portfolio-', ''));
  });
  expect(during).toEqual(['summary', 'charts', 'annual', 'mix', 'lifetime']);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  expect(await cards()).toEqual(screen);
  expect(screen).not.toEqual(during);
});

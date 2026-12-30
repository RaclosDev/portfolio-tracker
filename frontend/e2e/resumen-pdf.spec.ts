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

test('desde el móvil, la gráfica sale a la medida del papel y no ampliada', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/demo/cartera');
  for (const view of ['Resultado', 'vs índice']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    const box = page.locator('.portfolio-history__svg');
    await expect(box).toBeVisible();
    const screen = await box.getAttribute('viewBox');
    const paper = await page.evaluate(() => {
      window.dispatchEvent(new Event('beforeprint'));
      return document.querySelector('.portfolio-history__svg')!.getAttribute('viewBox');
    });
    expect(Number(paper!.split(' ')[2])).toBeGreaterThan(600);
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(box).toHaveAttribute('viewBox', screen!);
  }
});

test('desde el móvil, Renta y Registro se imprimen como desde el escritorio', async ({ page }) => {
  const paper = async (tab: string, width: number) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/demo/cartera/${tab}`);
    const table = page.locator('main table').last();
    await expect(table).toBeVisible();
    const during = await page.evaluate(() => {
      window.dispatchEvent(new Event('beforeprint'));
      const seen = Array.from(document.querySelectorAll('main table'), (t) => [t.className, t.querySelectorAll('tr').length, t.querySelectorAll('th, td').length].join(' '));
      window.dispatchEvent(new Event('afterprint'));
      return seen;
    });
    return during;
  };
  for (const tab of ['renta', 'registro']) expect(await paper(tab, 390)).toEqual(await paper(tab, 1440));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/demo/cartera/renta');
  await expect(page.locator('.renta-list').first()).toBeVisible();
  await page.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); window.dispatchEvent(new Event('afterprint')); });
  await expect(page.locator('.renta-list').first()).toBeVisible();
});

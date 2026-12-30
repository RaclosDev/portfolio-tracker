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

test('la cabecera del PDF dice qué pestaña es, si hay filtros y la hora de imprimir', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-29T17:00:00+01:00'));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/demo/cartera');
  const head = () => page.evaluate(() => {
    window.dispatchEvent(new Event('beforeprint'));
    const text = Array.from(document.querySelectorAll('.print-head > *'), (e) => e.textContent);
    window.dispatchEvent(new Event('afterprint'));
    return text;
  });
  await expect(page.locator('.print-head')).toBeAttached();
  await page.clock.setFixedTime(new Date('2026-12-30T11:00:00+01:00'));
  const when = expect.stringMatching(/30 de diciembre de 2026.*11:00/);
  expect(await head()).toEqual(['Portfolio Tracker · Resumen de la cartera', when]);
  for (const [tab, title] of [['Exposición', 'Exposición'], ['Dividendos', 'Dividendos'], ['Cerradas', 'Cerradas'], ['Registro', 'Registro'], ['Renta', 'Renta'], ['En cartera', 'Posiciones en cartera']] as const) {
    await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
    await expect.poll(head).toEqual([`Portfolio Tracker · ${title}`, when]);
  }
  // Buscando, la lista no es la cartera entera; la Renta sí lo es siempre.
  await page.getByRole('searchbox', { name: 'Buscar', exact: true }).fill('iber');
  await expect.poll(head).toEqual(['Portfolio Tracker · Posiciones en cartera', 'Solo lo que dejan ver los filtros', when]);
  await page.getByRole('tab', { name: 'Renta' }).click();
  await expect.poll(head).toEqual(['Portfolio Tracker · Renta', when]);
});

import { expect, test } from '@playwright/test';

// Sin servidor: la demo genera sus velas en el navegador.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
});

test('el gráfico de velas cambia de intervalo, añade indicadores y alterna dividendos sin errores', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'en el móvil el gráfico se abre a pantalla completa desde otro sitio');
  // Cualquier excepción de la página (en el gráfico, sus indicadores o los dibujos) hace fallar la prueba.
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/demo');
  await expect(page.getByText('Modo demo.')).toBeVisible();
  await page.getByRole('cell', { name: /^Iberdrola IBE/ }).click({ position: { x: 8, y: 8 } });
  await page.getByRole('tab', { name: 'Gráfica' }).click();

  const chart = page.locator('.xp-candles');
  const canvas = chart.locator('.xp-candles__chart canvas').first();
  await expect(canvas).toBeVisible();
  const steps = chart.getByRole('group', { name: 'Intervalo' });

  for (const s of ['15m', '1h', '4h', 'S', 'M', 'D']) {
    await steps.getByRole('button', { name: s, exact: true }).click();
    await expect(steps.getByRole('button', { name: s, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(canvas).toBeVisible();
    await expect(chart.getByText(/No se han podido cargar|No hay velas/)).toHaveCount(0);
  }

  // Todos los indicadores a la vez: cada uno crea sus series y, los osciladores, su panel.
  await chart.getByRole('button', { name: 'Indicadores' }).click();
  const panel = chart.getByRole('dialog', { name: 'Indicadores' });
  const add = panel.locator('.xp-ind__add');
  const count = await add.count();
  expect(count).toBeGreaterThan(10);
  for (let i = 0; i < count; i++) await add.nth(i).click();
  await page.keyboard.press('Escape');

  for (const s of ['1h', 'D']) await steps.getByRole('button', { name: s, exact: true }).click();
  await chart.getByRole('group', { name: 'Dividendos' }).getByRole('button').click();
  await chart.getByRole('group', { name: 'Tipo de gráfico' }).getByRole('button', { name: 'Línea' }).click();
  await chart.getByRole('group', { name: 'Tipo de gráfico' }).getByRole('button', { name: 'Velas' }).click();
  await expect(canvas).toBeVisible();

  expect(errors).toEqual([]);
});

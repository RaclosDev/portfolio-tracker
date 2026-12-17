import { expect, test } from '@playwright/test';

// Sin servidor: la demo genera sus velas en el navegador.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
});

test('el gráfico de velas cambia de intervalo, añade indicadores y alterna dividendos sin errores', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'en el móvil el gráfico se abre a pantalla completa desde otro sitio');
  // Pone los más de 50 indicadores a la vez (cada oscilador con su panel): en CI tarda más que los 30 s de serie.
  test.setTimeout(120_000);
  // Cualquier excepción de la página (en el gráfico, sus indicadores o los dibujos) hace fallar la prueba.
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/demo');
  await expect(page.getByText('Modo demo.')).toBeVisible();
  await page.getByRole('cell', { name: /^Iberdrola IBE/ }).click({ position: { x: 8, y: 8 } });

  const chart = page.locator('.xp-candles');
  const canvas = chart.locator('.xp-candles__chart canvas').first();
  await expect(canvas).toBeVisible();
  // Como en TradingView, los intervalos están en un desplegable (los favoritos, además, a la vista).
  const pickStep = async (name: string) => {
    await chart.getByRole('button', { name: 'Todos los intervalos' }).click();
    await chart.getByRole('menuitemradio', { name, exact: true }).click();
    await expect(chart.getByRole('button', { name: 'Todos los intervalos' })).toHaveAttribute('aria-expanded', 'false');
  };

  for (const s of ['15 minutos', '1 hora', '4 horas', 'Semanal', 'Mensual', 'Diario']) {
    await pickStep(s);
    await expect(canvas).toBeVisible();
    await expect(chart.getByText(/No se han podido cargar|No hay velas/)).toHaveCount(0);
  }

  // Todos los tipos de gráfico, uno tras otro, y vuelta a las velas.
  const types = chart.getByRole('group', { name: 'Tipo de gráfico' });
  for (const t of ['Barras', 'Velas huecas', 'Heikin Ashi', 'Columnas', 'Línea', 'Línea con marcadores', 'Línea escalonada', 'Área', 'Línea base', 'Velas']) {
    await types.getByRole('button').first().click();
    await types.getByRole('menuitemradio', { name: t, exact: true }).click();
  }

  // Todos los indicadores a la vez: cada uno crea sus series y, los osciladores, su panel.
  await chart.getByRole('button', { name: 'Indicadores', exact: true }).click();
  const panel = chart.getByRole('dialog', { name: 'Indicadores' });
  const add = panel.locator('.xp-ind__add');
  const count = await add.count();
  expect(count).toBeGreaterThan(10);
  for (let i = 0; i < count; i++) await add.nth(i).click();
  await page.keyboard.press('Escape');

  // Con 30 paneles la página queda desplazada y la barra del gráfico, bajo la cabecera fija: se vuelve arriba.
  await page.evaluate('window.scrollTo(0, 0)');
  for (const s of ['1 hora', 'Diario']) await pickStep(s);
  await chart.getByRole('group', { name: 'Dividendos' }).getByRole('button').click();
  await expect(canvas).toBeVisible();

  expect(errors).toEqual([]);
});

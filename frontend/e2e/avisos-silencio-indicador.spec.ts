import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS } from './mockServer';

test.use({ viewport: { width: 390, height: 844 } });

test('el aviso de un oscilador no ofrece cruzar el precio; el de una media, sí', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'el formulario es el mismo en escritorio');
  await page.goto('/demo/lista/4');
  await page.getByRole('button', { name: 'Iberdrola', exact: true }).first().click();
  await page.getByRole('button', { name: 'Gráfico', exact: true }).click();
  for (const [name, label, price] of [['Índice de fuerza relativa', 'RSI \\d', 0], ['MACD', 'MACD', 0], ['Media simple', '(SMA|MA) ', 1]] as const) {
    await page.getByRole('button', { name: /^Indicadores/ }).first().click();
    const list = page.getByRole('dialog', { name: 'Indicadores' });
    await list.getByRole('button', { name: 'Todos', exact: true }).click();
    await list.locator('.xp-indmodal__list').getByRole('button', { name: new RegExp(`^${name}`) }).first().click();
    await list.getByRole('button', { name: /^En el gráfico/ }).click();
    await list.getByRole('button', { name: new RegExp(`^Ajustes de ${label}`) }).last().click();
    const settings = page.getByRole('dialog', { name: /^Ajustes de / });
    await settings.getByRole('tab', { name: 'Aviso' }).click();
    await page.screenshot({ path: `test-results/indicador-${name}.png`, scale: 'css' });
    await expect.soft(settings.locator('option', { hasText: 'El precio cruza la línea' })).toHaveCount(price);
    await settings.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await list.getByRole('button', { name: 'Cerrar indicadores' }).click();
  }
});

async function openItem(page: Page, mutedUntil: string | null) {
  const s = await mockServer(page);
  const item = { id: 9, listId: 1, position: 0, version: 0, symbol: 'SAN.MC', ticker: 'SAN', isin: null, name: 'Banco Santander', buyPrices: [10], sellPrices: [], brokerTarget: null, brokerName: null, investAmount: null, sharesOverride: null, notes: null, mutedUntil, orderActive: false, orderPrice: null, orderUntil: null, sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null };
  const list = { id: 1, name: 'Mi lista', itemCount: 1 };
  const quote = { symbol: 'SAN.MC', name: 'Banco Santander', price: 11.15, currency: 'EUR', quoteType: 'EQUITY' };
  const watchlist = { list, rows: [{ item, quote, metrics: { levels: [], sellLevels: [] } }], fx: {}, settings: SETTINGS, generatedAt: new Date().toISOString() };
  const patches: Record<string, unknown>[] = [];
  s.intercept = async (route, path, method) => {
    if (method !== 'GET' && path.startsWith('/api/items/')) {
      patches.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({ json: item });
      return true;
    }
    if (path !== '/api/bootstrap' && !path.endsWith('/watchlist')) return false;
    await route.fulfill({ json: path === '/api/bootstrap' ? { settings: SETTINGS, lists: [list], visited: [], touchedOrders: [], listId: 1, watchlist, portfolio: portfolio(s), prefs: {} } : watchlist });
    return true;
  };
  await page.goto('/lista/1?valor=SAN.MC');
  await page.getByRole('button', { name: 'Editar precios, orden, objetivos y notas' }).click();
  await page.getByRole('button', { name: 'Más opciones' }).click();
  const dialog = page.getByRole('dialog', { name: /^Editar Banco/ });
  await expect(dialog).toBeVisible();
  return { dialog, patches, select: dialog.locator('#muted') };
}

test('un silencio ya pasado se ve activado y guardar no lo toca', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'el formulario es el mismo en escritorio');
  const { dialog, patches, select } = await openItem(page, '2026-01-15');
  // Como sin silenciar, el campo está con lo no rellenado.
  await dialog.locator('details').evaluateAll((all) => all.forEach((d) => { (d as HTMLDetailsElement).open = true; }));
  await select.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/silencio.png', scale: 'css' });
  await expect(select).toHaveValue('');
  await expect(select.locator('option', { hasText: 'Silenciados hasta' })).toHaveCount(0);
  await dialog.locator('#notes').fill('nota');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog).toHaveCount(0);
  expect(patches).toHaveLength(1);
  expect(Object.keys(patches[0]!)).toEqual(['notes']);
});

test('un silencio vigente sigue saliendo con su fecha', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'el formulario es el mismo en escritorio');
  const { select } = await openItem(page, '2099-01-15');
  await expect(select).toHaveValue('fecha');
});

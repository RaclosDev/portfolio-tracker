import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS } from './mockServer';

/* La campanita de la ficha: crear un aviso de cualquier tipo y cambiar uno ya puesto sin borrarlo. */

type Saved = { id: string; op: string; price: number; note?: string | null; kind?: string; createdAt?: string; ind?: Record<string, unknown> };

async function open(page: Page, alerts: Saved[]) {
  const s = await mockServer(page);
  const saved = new Map(alerts.map((a) => [a.id, { symbol: 'SAN.MC', name: 'Banco Santander', ...a }]));
  const json = () => ({ ...SETTINGS, priceAlerts: [...saved.values()] });
  s.intercept = async (route, path, method) => {
    if (path === '/api/settings' && method === 'GET') { await route.fulfill({ json: json() }); return true; }
    if (path === '/api/bootstrap') {
      const list = { id: 1, name: 'Mi lista', itemCount: 0 };
      await route.fulfill({ json: { settings: json(), lists: [list], visited: [], touchedOrders: [], listId: 1, watchlist: { list, rows: [], fx: {}, settings: json(), generatedAt: new Date().toISOString() }, portfolio: portfolio(s), prefs: {} } });
      return true;
    }
    if (path === '/api/market/quote/SAN.MC') {
      await route.fulfill({ json: { symbol: 'SAN.MC', name: 'Banco Santander', price: 11.15, currency: 'EUR', quoteType: 'EQUITY' } });
      return true;
    }
    if (!path.startsWith('/api/settings/price-alerts/')) return false;
    const id = path.split('/').pop()!;
    if (method === 'DELETE') saved.delete(id);
    else saved.set(id, route.request().postDataJSON() as Saved & { symbol: string; name: string });
    await route.fulfill({ json: json() });
    return true;
  };
  await page.goto('/?valor=SAN.MC');
  await page.getByRole('button', { name: /^Aviso( · \d+)?$/ }).first().click();
  return { saved, dialog: page.getByRole('dialog', { name: /^(Nuevo|Editar) aviso/ }) };
}

test('un aviso puesto se edita y sigue siendo el mismo', async ({ page }) => {
  const { saved, dialog } = await open(page, [{ id: 'a1', op: 'above', price: 11, createdAt: '2026-01-01T00:00:00Z' }]);
  await dialog.getByRole('button', { name: /^Editar el aviso/ }).click();
  await expect(dialog.getByRole('heading', { name: /^Editar aviso/ })).toBeVisible();
  const save = dialog.getByRole('button', { name: 'Guardar' });
  await expect(save).toBeDisabled();
  // El precio ya ha pasado de 11: cambiar solo la nota no lo convierte en uno de bajada.
  await dialog.locator('#price-alert-note').fill('vender');
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect([...saved.values()]).toEqual([expect.objectContaining({ id: 'a1', op: 'above', price: 11, note: 'vender', createdAt: '2026-01-01T00:00:00Z' })]);

  await page.getByRole('button', { name: 'Aviso · 1' }).first().click();
  await dialog.getByRole('button', { name: /^Editar el aviso/ }).click();
  await dialog.locator('#price-alert-price').fill('9,5');
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect([...saved.values()]).toEqual([expect.objectContaining({ id: 'a1', op: 'below', price: 9.5 })]);
});

test('desde la campanita se crea un cruce de medias y luego se cambia', async ({ page }) => {
  const { saved, dialog } = await open(page, []);
  await dialog.getByLabel('Avisarme cuando', { exact: true }).selectOption({ label: 'Se crucen dos indicadores' });
  await page.screenshot({ path: `test-results/aviso-cruce-${test.info().project.name}.png`, scale: 'css' });
  await dialog.getByRole('button', { name: 'Crear aviso' }).click();
  await expect(dialog).toHaveCount(0);
  const [first] = [...saved.values()];
  expect(first).toMatchObject({ op: 'above', kind: 'indicator', ind: { kind: 'sma', params: { n: 50 }, target: 'line', other: { kind: 'sma', params: { n: 200 } } } });

  await page.getByRole('button', { name: 'Aviso · 1' }).first().click();
  await page.screenshot({ path: `test-results/aviso-lista-${test.info().project.name}.png`, scale: 'css' });
  await dialog.getByRole('button', { name: 'Editar el aviso: SMA 50 cruza al alza SMA 200' }).click();
  await dialog.locator('#alert-a-n').fill('20');
  await dialog.locator('#price-alert-dir').selectOption('below');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog).toHaveCount(0);
  expect([...saved.values()]).toEqual([expect.objectContaining({ id: first!.id, op: 'below', ind: expect.objectContaining({ params: { n: 20 }, label: 'SMA 20' }) })]);
});

test('el RSI con nivel no necesita el precio y un nivel vacío no se guarda', async ({ page }) => {
  const { saved, dialog } = await open(page, []);
  await dialog.getByLabel('Avisarme cuando', { exact: true }).selectOption('level');
  const create = dialog.getByRole('button', { name: 'Crear aviso' });
  await dialog.locator('#price-alert-level').fill('');
  await expect(create).toBeDisabled();
  await dialog.locator('#price-alert-level').fill('30');
  await dialog.locator('#price-alert-dir').selectOption('below');
  await create.click();
  await expect(dialog).toHaveCount(0);
  expect([...saved.values()]).toEqual([expect.objectContaining({ op: 'below', price: 30, ind: expect.objectContaining({ kind: 'rsi', target: 'level' }) })]);
});

test('desde la pestaña «Aviso» de un indicador del gráfico también se edita, y Escape solo cierra lo de encima', async ({ page, isMobile }) => {
  await page.goto('/demo/lista/4');
  await page.locator('tr.row').filter({ hasText: 'Iberdrola' }).getByRole('button', { name: 'Iberdrola', exact: true }).click();
  if (isMobile) await page.getByRole('button', { name: 'Gráfico', exact: true }).click();
  await page.getByRole('button', { name: /^Indicadores/ }).first().click();
  const list = page.getByRole('dialog', { name: 'Indicadores' });
  await list.getByRole('button', { name: 'Todos', exact: true }).click();
  await list.locator('.xp-indmodal__list').getByRole('button', { name: /^Media simple/ }).first().click();
  await list.getByRole('button', { name: /^En el gráfico/ }).click();
  const settings = page.getByRole('dialog', { name: /^Ajustes de / });
  const tab = async () => {
    await list.getByRole('button', { name: /^Ajustes de (SMA|MA) / }).last().click();
    await settings.getByRole('tab', { name: 'Aviso' }).click();
  };
  await tab();
  await settings.getByRole('button', { name: 'Crear aviso' }).click();
  await expect(settings).toHaveCount(0);
  await tab();
  await settings.getByRole('button', { name: /^Editar el aviso/ }).click();
  const edit = page.getByRole('dialog', { name: /^Editar aviso/ });
  await expect(edit).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(edit).toHaveCount(0);
  await expect(settings).toBeVisible();
  await settings.getByRole('button', { name: /^Editar el aviso/ }).click();
  await edit.locator('#price-alert-dir').selectOption('below');
  await edit.getByRole('button', { name: 'Guardar' }).click();
  await expect(edit).toHaveCount(0);
  await expect(settings.getByRole('button', { name: /^Editar el aviso: Cruza a la baja/ })).toBeVisible();
  // La lista de indicadores sigue abierta debajo, y desde aquí también se pasa a un aviso de precio.
  await expect(list).toHaveCount(1);
  await settings.getByRole('button', { name: /^Editar el aviso/ }).click();
  await edit.locator('#price-alert-watch').selectOption('fixed');
  await expect(edit.getByText('Este valor no tiene precio ahora')).toHaveCount(0);
  await edit.locator('#price-alert-price').fill('1');
  await edit.getByRole('button', { name: 'Guardar' }).click();
  await expect(edit).toHaveCount(0);
});

test('en «Avisos» cada aviso puesto se puede editar', async ({ page }) => {
  await page.goto('/demo/lista/4');
  await page.locator('tr.row').filter({ hasText: 'Iberdrola' }).getByRole('button', { name: 'Iberdrola', exact: true }).click();
  const bell = page.getByRole('button', { name: /^Aviso( · \d+)?$/ }).first();
  await expect(bell.locator('.icon')).toBeVisible({ visible: !test.info().project.use.isMobile });
  await bell.click();
  await page.locator('#price-alert-price').fill('1');
  await page.getByRole('button', { name: 'Crear aviso' }).click();
  await expect(page.getByRole('dialog', { name: /^Nuevo aviso/ })).toHaveCount(0);
  await page.screenshot({ path: `test-results/ficha-campana-${test.info().project.name}.png`, scale: 'css' });
  await page.getByRole('button', { name: 'Cerrar el detalle' }).click();
  await page.locator('button[title="Avisos"]:visible').click();
  await page.getByRole('button', { name: /^Editar el aviso: Baja de 1,00/ }).click();
  const edit = page.getByRole('dialog', { name: /^Editar aviso/ });
  await edit.locator('#price-alert-price').fill('2');
  await page.screenshot({ path: `test-results/aviso-editar-${test.info().project.name}.png`, scale: 'css' });
  await edit.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('button', { name: /^Editar el aviso: Baja de 2,00/ })).toBeVisible();
});

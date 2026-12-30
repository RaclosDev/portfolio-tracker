import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS, type Op, type Server } from './mockServer';

const op = (o: Partial<Op>): Op => ({
  id: 1, version: 0, date: '2025-01-10', ticker: 'ALFA', type: 'buy', shares: 100, price: 10, fees: 0, fxRate: 1, amountEur: 1000, withholdingEs: null,
  withholdingForeign: null, needsReview: false, source: 'manual', broker: 'ING', notes: null, dayOrder: null, transferRef: null, ...o,
});
/** El Registro con las versiones de verdad: cambiar o borrar con una vieja es un 409. */
async function registro(page: Page, ops: Op[], instrument: Record<string, unknown> = {}): Promise<Server> {
  const s = await mockServer(page);
  s.ops.push(...ops);
  const view = () => { const p = portfolio(s); return { ...p, instruments: p.instruments.map((i) => ({ ...i, ...instrument })) }; };
  s.intercept = async (route, path, method) => {
    const request = route.request();
    if (path === '/api/portfolio') await route.fulfill({ json: view() });
    else if (path === '/api/bootstrap') await route.fulfill({ json: { settings: SETTINGS, lists: [], visited: [], touchedOrders: [], listId: null, watchlist: null, portfolio: view(), prefs: {} } });
    else {
      const o = s.ops.find((x) => path === `/api/operations/${x.id}`);
      const version = method === 'DELETE' ? request.headers()['if-match']?.replaceAll('"', '') : (request.postDataJSON() as { operation?: { version?: number } } | null)?.operation?.version;
      if (!o || version == null || Number(version) === o.version) return false;
      await route.fulfill({ status: 409, json: { error: 'Esta operación ha cambiado en otra pestaña o dispositivo. Recarga y vuelve a hacer el cambio.' } });
    }
    return true;
  };
  await page.goto('/cartera/registro');
  return s;
}
const edit = async (page: Page, text: string | RegExp) => {
  await page.locator('tr.row', { hasText: text }).first().locator('.name-btn').click();
  return page.getByRole('dialog', { name: 'Editar operación' });
};
const save = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Guardar', exact: true }).click();
const undo = (page: Page) => page.locator('.toast').getByRole('button', { name: 'Deshacer' }).click();

test('al corregir o borrar una operación se retira su «Deshacer» anterior, y nunca hay dos iguales', async ({ page }) => {
  const s = await registro(page, [op({}), op({ id: 2, ticker: 'BETA' })]);
  for (const amount of ['1100', '1200']) {
    await (await edit(page, 'ALFA')).locator('#op-amount').fill(amount);
    await save(page);
    await expect(page.locator('.toast')).toHaveText(['Cambios guardados.Deshacer']);
  }
  await undo(page);
  await expect.poll(() => s.ops[0]!.amountEur).toBe(1100);
  await expect(page.locator('.toast')).toHaveCount(0);

  // De dos operaciones distintas, un aviso que deshace las dos; al borrar una, queda la otra.
  for (const [ticker, amount] of [['ALFA', '1300'], ['BETA', '2300']] as const) {
    await (await edit(page, ticker)).locator('#op-amount').fill(amount);
    await save(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await expect(page.locator('.toast')).toHaveText(['2 operaciones cambiadas.Deshacer']);
  await (await edit(page, 'BETA')).getByRole('button', { name: 'Borrar' }).click();
  await expect(page.locator('.toast')).toHaveText(['Cambios guardados.Deshacer', 'Operación de BETA borrada.Deshacer']);
  await page.locator('.toast', { hasText: 'Cambios' }).getByRole('button', { name: 'Deshacer' }).click();
  await expect.poll(() => s.ops[0]!.amountEur).toBe(1100);
});

test('el importe de un traspaso se corrige en las dos mitades, y «Deshacer» también', async ({ page }) => {
  const s = await registro(page, [op({}), op({ id: 2, version: 3, date: '2025-03-01', type: 'transfer_out', shares: 40, transferRef: 'T1' }),
    op({ id: 3, version: 5, date: '2025-03-03', ticker: 'BETA', type: 'transfer_in', shares: 60, transferRef: 'T1' })], { kind: 'FUND' });
  const dialog = await edit(page, 'BETA');
  await expect(dialog).not.toContainText('Cambia también en');
  await dialog.locator('#op-amount').fill('1010');
  await expect(dialog).toContainText('Cambia también en ALFA');
  await save(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await undo(page);
  const linked = () => s.calls.filter((c) => c.method === 'PUT').map((c) => c.body!.linked);
  await expect.poll(linked).toEqual([{ id: 2, version: 3 }, { id: 2, version: 4 }]);
});

test('un fallo del servidor al editar una venta entera no se achaca a las acciones', async ({ page }) => {
  const s = await registro(page, [op({}), op({ id: 2, date: '2025-05-01', type: 'sell', amountEur: 1500 })]);
  const dialog = await edit(page, /1\.500,00/);
  await dialog.locator('#op-amount').fill('1600');
  const normal = s.intercept!;
  s.intercept = async (route, path, method) => { if (method !== 'PUT') return normal(route, path, method); await route.fulfill({ status: 500, json: {} }); return true; };
  await save(page);
  await expect(dialog.locator('.error-box')).toBeVisible();
  await expect(dialog.locator('.field__error')).toHaveCount(0);
});

test('una compra en peniques sin cotización se edita en peniques', async ({ page }) => {
  await registro(page, [op({ price: 430, fxRate: 86, amountEur: 500 })], { currency: 'GBP' });
  const dialog = await edit(page, 'ALFA');
  await expect(dialog.getByLabel('Precio por unidad (GBp)')).toHaveValue('430');
});

for (const action of ['borrar', 'editar'] as const) {
  test(`tras ${action} lo cambiado en otro dispositivo, «Deshacer» devuelve lo suyo y no lo de aquí`, async ({ page }) => {
    const s = await registro(page, [op({})]);
    const dialog = await edit(page, 'ALFA');
    await dialog.locator('#op-shares').fill('90');
    Object.assign(s.ops[0]!, { shares: 101, version: 7 });
    const press = () => dialog.getByRole('button', { name: action === 'borrar' ? 'Borrar' : 'Guardar', exact: true }).click();
    await press();
    await expect(dialog.locator('.error-box')).toContainText('Ha cambiado en otro dispositivo');
    await press();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await undo(page);
    await expect.poll(() => s.ops.map((o) => o.shares)).toEqual([101]);
  });
}

test('la ficha de un fondo que ha salido entero enseña lo que viaja', async ({ page }) => {
  await registro(page, [op({}), op({ id: 2, date: '2025-03-01', type: 'transfer_out', amountEur: 1200, transferRef: 'T1' })], { kind: 'FUND' });
  await page.goto('/cartera/abiertas');
  await page.locator('tr.row', { hasText: 'ALFA' }).locator('.name-btn').click();
  const kpis = page.locator('.xp--cartera .sheet-kpis');
  await expect(kpis).toContainText(/En camino\s*1\.200/);
  await expect(kpis).toContainText(/Latente\s*200/);
  await expect(kpis).not.toContainText('Recibido');
});

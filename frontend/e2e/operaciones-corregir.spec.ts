import { expect, test, type Locator, type Page } from '@playwright/test';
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

/** Dos valores con cotización: ALFA en euros y OMEGA en dólares, y el cambio del día. */
async function conDolares(page: Page, ops: Op[], instrument: Record<string, unknown> = {}) {
  const s = await registro(page, ops, instrument);
  const normal = s.intercept!;
  s.intercept = async (route, path, method) => {
    if (path === '/api/market/search') await route.fulfill({ json: [{ symbol: 'OMEGA', name: 'Omega Inc.', exchange: 'NMS', type: 'EQUITY' }] });
    else if (path === '/api/market/quotes') await route.fulfill({ json: [{ symbol: 'OMEGA', name: 'Omega Inc.', price: 250, currency: 'USD', quoteType: 'EQUITY' }] });
    else if (path === '/api/market/fx') await route.fulfill({ json: { USD: 1.17 } });
    else return normal(route, path, method);
    return true;
  };
  return s;
}
const aOmega = async (dialog: Locator) => {
  await dialog.getByRole('button', { name: 'Cambiar', exact: true }).click();
  await dialog.locator('#op-symbol').fill('omega');
  await dialog.getByRole('option', { name: /Omega/ }).first().click();
  await expect(dialog.getByLabel('Cambio (USD por 1 €)')).toBeVisible();
};

test('una venta sin precio ni total no se guarda con 0 €; un 0 escrito, sí', async ({ page }) => {
  const s = await registro(page, [op({}), op({ id: 2, date: '2025-05-01', type: 'sell', amountEur: 1500 })]);
  const dialog = await edit(page, /1\.500,00/);
  await dialog.locator('#op-price').fill('');
  await dialog.locator('#op-amount').fill('');
  await save(page);
  await expect(dialog.locator('#op-amount-error')).toHaveText('Indica el importe total en euros');
  expect(s.calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
  await dialog.locator('#op-amount').fill('0');
  await save(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(s.ops[1]!.amountEur).toBe(0);
});

test('al corregir el valor a uno en dólares el cambio no se queda en 1, y el escrito a mano se respeta', async ({ page }) => {
  const s = await conDolares(page, [op({ shares: 2, price: 200, amountEur: 400 })]);
  const dialog = await edit(page, 'ALFA');
  await aOmega(dialog);
  await expect(dialog.locator('#op-fx')).toHaveValue('1,17');
  // Con lo pagado en euros y el precio en dólares, el cambio sale de los dos.
  await dialog.locator('#op-price').fill('236');
  await expect(dialog.locator('#op-fx')).toHaveValue('1,18');
  await expect(dialog).toContainText('Según el total en €');
  // Otra divisa a mano: el que se escriba para una no pasa a la otra.
  await dialog.locator('#op-fx').fill('1');
  await dialog.locator('.op-more summary').click();
  await dialog.locator('#op-currency').fill('CHF');
  await expect(dialog.locator('#op-fx')).not.toHaveValue('1');
  await dialog.locator('#op-currency').fill('USD');
  await expect(dialog.locator('#op-fx')).toHaveValue('1');
  await save(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(s.ops[0]).toMatchObject({ ticker: 'OMEGA', fxRate: 1, amountEur: 400 });
});

test('sin el cambio del día, corregir a dólares lo pide en vez de guardar un 1', async ({ page }) => {
  const s = await conDolares(page, [op({ shares: 2, price: 200, amountEur: 400 })]);
  const otros = s.intercept!;
  s.intercept = async (route, path, method) => (path === '/api/market/fx' ? (await route.fulfill({ json: {} }), true) : otros(route, path, method));
  const dialog = await edit(page, 'ALFA');
  await aOmega(dialog);
  await save(page);
  await expect(dialog.locator('#op-fx-error')).toContainText('Indica el cambio');
  expect(s.calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
});

test('una compra guardada en euros no pasa a dólares por abrirla con una cotización de otra bolsa', async ({ page }) => {
  await conDolares(page, [op({})], { symbol: 'OMEGA' });
  const dialog = await edit(page, 'ALFA');
  await expect(dialog.getByLabel('Precio por unidad (€)')).toHaveValue('10');
});

test('tocar la otra mitad de un traspaso retira el «Deshacer» que ya no podría cumplirse', async ({ page }) => {
  const s = await registro(page, [op({}), op({ id: 2, date: '2025-03-01', type: 'transfer_out', shares: 40, transferRef: 'T1' }),
    op({ id: 3, date: '2025-03-03', ticker: 'BETA', type: 'transfer_in', shares: 60, transferRef: 'T1' })], { kind: 'FUND' });
  await (await edit(page, '01/03/25')).locator('#op-amount').fill('1020');
  await save(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveText(['Cambios guardados.Deshacer']);
  await (await edit(page, 'BETA')).locator('#op-shares').fill('61');
  await save(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveText(['Cambios guardados.Deshacer']);
  await undo(page);
  await expect.poll(() => s.ops.map((o) => o.shares)).toEqual([100, 40, 60]);
  await expect(page.locator('.toast')).toHaveCount(0);
});

test('media pareja borrada vuelve con el importe que tenga ahora la otra', async ({ page }) => {
  const s = await registro(page, [op({}), op({ id: 2, date: '2025-03-01', type: 'transfer_out', shares: 40, transferRef: 'T1' }),
    op({ id: 3, date: '2025-03-03', ticker: 'BETA', type: 'transfer_in', shares: 60, transferRef: 'T1' })], { kind: 'FUND' });
  await (await edit(page, 'BETA')).getByRole('button', { name: 'Borrar' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await (await edit(page, '01/03/25')).locator('#op-amount').fill('1010');
  await save(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.locator('.toast', { hasText: 'borrada' }).getByRole('button', { name: 'Deshacer' }).click();
  await expect.poll(() => s.ops.filter((o) => o.ticker === 'BETA').map((o) => o.amountEur)).toEqual([1010]);
});

test('la retención de la venta de un fondo se guarda aparte del total', async ({ page }) => {
  const s = await registro(page, [op({}), op({ id: 2, date: '2025-05-01', type: 'sell', amountEur: 1500 })], { kind: 'FUND' });
  const dialog = await edit(page, /1\.500,00/);
  await dialog.getByLabel('Retención España (€)').fill('-1');
  await save(page);
  await expect(dialog.locator('#op-wh-sale-error')).toBeVisible();
  await dialog.getByLabel('Retención España (€)').fill('95');
  await save(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(s.ops[1]).toMatchObject({ amountEur: 1500, withholdingEs: 95 });
});

test('un corte de red al guardar lo dice, y repetir no apunta la compra dos veces', async ({ page }) => {
  const s = await registro(page, [op({})]);
  await (await edit(page, 'ALFA')).getByRole('button', { name: 'Repetir' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nueva operación' });
  await dialog.locator('#op-shares').fill('5');
  await dialog.locator('#op-price').fill('12');
  await dialog.getByLabel(/Guardar sin precio actualizado/).check();
  const normal = s.intercept!;
  let cuts = 1;
  s.intercept = async (route, path, method) => {
    if (method !== 'POST' || path !== '/api/operations' || !cuts) return normal(route, path, method);
    // Se guarda, pero la respuesta se pierde.
    cuts--;
    const body = route.request().postDataJSON() as { clientId: string; operation: object };
    const saved = { ...body.operation, id: 2, version: 0 } as Op;
    s.byClient.set(body.clientId, saved);
    s.ops.push(saved);
    await route.abort('connectionreset');
    return true;
  };
  await save(page);
  await expect(dialog.locator('.error-box')).toContainText('Se ha cortado la conexión');
  await expect(dialog.locator('#op-shares')).toHaveValue('5');
  await save(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(s.ops.map((o) => o.shares)).toEqual([100, 5]);
});

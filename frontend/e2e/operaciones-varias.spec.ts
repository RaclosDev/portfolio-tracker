import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS, type Op, type Server } from './mockServer';

const op = (o: Partial<Op>): Op => ({
  id: 1, version: 0, date: '2025-01-10', ticker: 'ALFA', type: 'buy', shares: 100, price: 10, fees: 0, fxRate: 1, amountEur: 1000, withholdingEs: null,
  withholdingForeign: null, needsReview: false, source: 'manual', broker: 'DEGIRO', notes: null, dayOrder: null, transferRef: null, ...o,
});
async function registro(page: Page, ops: Op[]): Promise<Server> {
  const s = await mockServer(page);
  s.ops.push(...ops);
  s.intercept = async (route, path) => {
    if (path !== '/api/operations/broker') return false;
    const { ids, broker } = route.request().postDataJSON() as { ids: number[]; broker: string };
    for (const o of s.ops) if (ids.includes(o.id)) Object.assign(o, { broker, version: o.version + 1 });
    await route.fulfill({ json: { updated: ids.length } });
    return true;
  };
  await page.goto('/cartera/registro');
  return s;
}
const mark = async (page: Page, isMobile: boolean, ...names: string[]) => {
  if (isMobile && !(await page.locator('.bulkbar').count())) {
    await page.locator('.registro__count').getByRole('button', { name: 'Más opciones' }).click();
    await page.getByRole('menuitem', { name: 'Seleccionar varias' }).click();
  }
  for (const name of names) await page.locator('tr.row', { hasText: name }).getByRole('checkbox').check();
};
const save = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Guardar', exact: true }).click();
const NAMES = ['ALFA', 'BETA', 'GAMA', 'DELTA'];

test('el aviso de cambiar el bróker no tapa la barra al marcar otras', async ({ page, isMobile }) => {
  const s = await registro(page, NAMES.map((ticker, i) => op({ id: i + 1, ticker })));
  await mark(page, isMobile, 'ALFA');
  await page.locator('#bulk-broker').fill('ING');
  await page.getByRole('button', { name: 'Aplicar' }).click();
  await expect(page.locator('.toast')).toHaveText(['Bróker cambiado en 1 operación.Deshacer']);
  await expect(page.locator('.bulkbar')).toHaveCount(0);
  await mark(page, isMobile, 'BETA');
  const bar = (await page.locator('.bulkbar').boundingBox())!;
  const toast = (await page.locator('.toast').boundingBox())!;
  expect(toast.y + toast.height).toBeLessThanOrEqual(bar.y);
  await page.locator('#bulk-broker').fill('ING');
  await page.getByRole('button', { name: 'Aplicar' }).click({ timeout: 3000 });
  await expect.poll(() => s.ops.map((o) => o.broker)).toEqual(['ING', 'ING', 'DEGIRO', 'DEGIRO']);
  await page.locator('.toast').getByRole('button', { name: 'Deshacer' }).click();
  await expect.poll(() => s.ops.map((o) => o.broker)).toEqual(Array(4).fill('DEGIRO'));
});

test('un bróker escrito con otras mayúsculas es el que ya hay; con todas las suyas marcadas, se corrige', async ({ page, isMobile }) => {
  const s = await registro(page, [op({}), op({ id: 2, ticker: 'BETA', broker: 'ING' })]);
  await mark(page, isMobile, 'BETA');
  await page.locator('#bulk-broker').fill('degiro');
  await page.getByRole('button', { name: 'Aplicar' }).click();
  await expect.poll(() => s.ops.map((o) => o.broker)).toEqual(['DEGIRO', 'DEGIRO']);
  await expect(page.locator('.bulkbar')).toHaveCount(0);
  await mark(page, isMobile, 'ALFA', 'BETA');
  await page.locator('#bulk-broker').fill('Degiro');
  await page.getByRole('button', { name: 'Aplicar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cambiar 2' }).click();
  await expect.poll(() => s.ops.map((o) => o.broker)).toEqual(['Degiro', 'Degiro']);
});

test('una operación borrada deja de contar como seleccionada', async ({ page, isMobile }) => {
  test.skip(isMobile, 'En el móvil, al elegir varias la fila no abre la operación.');
  await registro(page, [op({}), op({ id: 2, ticker: 'BETA' })]);
  await mark(page, isMobile, 'ALFA');
  await expect(page.locator('.bulkbar')).toContainText('1 seleccionada');
  await page.locator('tr.row', { hasText: 'ALFA' }).locator('.name-btn').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Borrar' }).click();
  await expect(page.locator('tr.row')).toHaveCount(1);
  await expect(page.locator('.bulkbar')).toHaveCount(0);
  await page.locator('.toast').getByRole('button', { name: 'Deshacer' }).click();
  await expect(page.locator('tr.row')).toHaveCount(2);
  await expect(page.locator('.bulkbar')).toHaveCount(0);
});

test('«Vender todas» desde un bróker sin acciones no escribe un número negativo', async ({ page }) => {
  await registro(page, [op({}), op({ id: 2, shares: 50, amountEur: 500, broker: 'ING' }), op({ id: 3, type: 'sell', date: '2025-02-10', shares: 60, amountEur: 660, broker: 'MyInvestor' })]);
  await page.locator('tr.row', { hasText: 'Venta' }).first().waitFor();
  await page.getByRole('button', { name: /^Añadir( operación)?$/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('.op-quick button').click();
  await dialog.getByRole('button', { name: 'Venta', exact: true }).click();
  // Las que constan en cada uno, sin pasar de las 90 que hay.
  for (const [broker, shares] of [['MyInvestor', '90'], ['ING', '50'], ['degiro', '90']]) {
    await dialog.locator('#op-broker').fill(broker!);
    await dialog.getByRole('button', { name: 'Vender todas' }).click();
    await expect(dialog.locator('#op-shares')).toHaveValue(shares!);
  }
});

test('ocho decimales en un solo bróker: «Tienes» no repite el total y la cantidad se lee entera', async ({ page }) => {
  // 0,05 + 0,00123456 da 0,051234560000000005.
  await registro(page, [op({ shares: 0.05, amountEur: 1500 }), op({ id: 2, date: '2025-02-10', shares: 0.00123456, amountEur: 86.92 })]);
  await expect(page.locator('tr.row .col-shares').first()).toHaveText('0,00123456');
  await page.getByRole('button', { name: /^Añadir( operación)?$/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('.op-quick button').click();
  await dialog.getByRole('button', { name: 'Venta', exact: true }).click();
  await expect(dialog.getByText(/^Tienes/)).toHaveText('Tienes 0,05123456 · Vender todas');
});

test('una nota en un cobro importado no borra sus acciones, su precio ni su cambio', async ({ page }) => {
  const s = await registro(page, [op({}), op({ id: 2, type: 'dividend', shares: 8, price: 2.75, amountEur: 20, fees: 1.1, fxRate: 1.17, source: 'excel' })]);
  await page.locator('tr.row', { hasText: 'Dividendo' }).locator('.name-btn').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('#op-fees2')).toHaveValue('0,94');
  await dialog.getByText('Más datos').click();
  await dialog.locator('#op-notes').fill('revisado');
  await save(page);
  await expect(dialog).toHaveCount(0);
  expect(s.ops[1]).toMatchObject({ notes: 'revisado', shares: 8, price: 2.75, amountEur: 20, fees: 1.1, fxRate: 1.17 });
});

const HIDDEN = { shares: null, price: null, fees: 0, fxRate: 1, amountEur: 0, withholdingEs: null, withholdingForeign: null, splitRatio: null, transferRef: null };
test('al cambiar de tipo no se guarda lo que ya no se ve', async ({ page }) => {
  test.slow();
  const FIELD: Record<string, string> = {
    'op-shares': 'shares', 'op-price': 'price', 'op-fees': 'fees', 'op-fees2': 'fees', 'op-fx': 'fxRate', 'op-amount': 'amountEur', 'op-gross': 'amountEur', 'op-wh-es': 'withholdingEs',
    'op-wh-sale': 'withholdingEs', 'op-wh-f': 'withholdingForeign', 'op-ratio': 'splitRatio', 'op-transfer-ref': 'transferRef',
  };
  const s = await registro(page, [op({})]);
  const types = ['buy', 'sell', 'transfer_out', 'transfer_in', 'dividend', 'scrip', 'rights_sale', 'issue_premium', 'attendance_premium', 'split'];
  await page.locator('tr.row').first().waitFor();
  for (const type of types) {
    await page.getByRole('button', { name: /^Añadir( operación)?$/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('.op-quick button').first().click();
    const fill = async () => {
      for (const id of Object.keys(FIELD)) if (await dialog.locator(`#${id}`).isVisible()) await dialog.locator(`#${id}`).fill('2');
    };
    const other = dialog.getByLabel('Otros tipos de operación');
    // Se pasa por los que más campos tienen antes de elegir el bueno.
    await dialog.getByRole('checkbox', { name: 'Guardar sin precio actualizado' }).check();
    await dialog.getByText('Más datos').click();
    await dialog.locator('#op-currency').fill('USD');
    await fill();
    for (const via of ['issue_premium', 'transfer_out', 'split']) { await other.selectOption(via); await fill(); }
    const main = { buy: 'Compra', sell: 'Venta', dividend: 'Dividendo' }[type];
    if (main) await dialog.getByRole('button', { name: main, exact: true }).click();
    else await other.selectOption(type);
    const seen = new Set<string>();
    for (const [id, field] of Object.entries(FIELD)) if (await dialog.locator(`#${id}`).isVisible()) seen.add(field);
    const currency = await dialog.locator('#op-currency').isVisible();
    await save(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const { operation: sent, instrument } = s.calls.filter((c) => c.method === 'POST' && c.path === '/api/operations').at(-1)!.body as Record<string, Record<string, unknown>>;
    expect(instrument!.currency, `${type}: divisa`).toBe(currency ? 'USD' : undefined);
    expect(sent!.type).toBe(type);
    for (const [field, empty] of Object.entries(HIDDEN)) if (!seen.has(field)) expect(sent![field], `${type}: ${field}`).toBe(empty);
    s.ops.splice(1);
    await page.reload();
    await page.locator('tr.row').first().waitFor();
  }
});

test('en los datos del valor, dejarlo todo como estaba no pregunta; cada campo cambiado, sí', async ({ page }) => {
  const s = await mockServer(page);
  s.ops.push(op({}));
  // Sin nombre guardado y con cotización: el nombre lo rellena ella y no cuenta como escrito.
  const view = () => { const p = portfolio(s); return { ...p, instruments: p.instruments.map((i) => ({ ...i, name: null, symbol: 'SAN.MC', sector: 'Bancos', notes: 'nota' })) }; };
  s.intercept = async (route, path) => {
    if (path === '/api/bootstrap') await route.fulfill({ json: { settings: SETTINGS, lists: [], visited: [], touchedOrders: [], listId: null, watchlist: null, portfolio: view(), prefs: {} } });
    else if (path === '/api/portfolio') await route.fulfill({ json: view() });
    else return false;
    return true;
  };
  await page.goto('/cartera/abiertas');
  await page.locator('tr.row .name-btn').click();
  const ficha = page.locator('.xp--cartera');
  const lots = ficha.getByRole('tab', { name: /^Lotes/ });
  const data = ficha.getByRole('tab', { name: 'Datos' });
  const ask = page.getByRole('dialog', { name: '¿Descartar los cambios?' });
  await data.click();
  await expect(ficha.getByLabel('Nombre')).toHaveValue('Banco Santander');
  for (const label of ['Nombre', 'Sector', 'Divisa', 'Notas']) {
    const field = ficha.getByLabel(label, { exact: true });
    const was = await field.inputValue();
    await field.fill('XX');
    await lots.click();
    await expect(ask).toBeVisible();
    await ask.getByRole('button', { name: 'Seguir editando' }).click();
    await field.fill(was);
    await lots.click();
    await expect(ficha.locator('[id^="tk-notes"]')).toHaveCount(0);
    await expect(ask).toHaveCount(0);
    await data.click();
  }
  const kind = ficha.getByLabel('Tipo', { exact: true });
  await kind.selectOption({ index: 1 });
  await kind.selectOption({ index: 0 });
  await lots.click();
  await expect(ask).toHaveCount(0);
  await expect(ficha.locator('[id^="tk-notes"]')).toHaveCount(0);
});

test('en el efectivo y al importar, el bróker escrito es el que ya hay', async ({ page, isMobile }) => {
  const s = await registro(page, [op({})]);
  s.intercept = async (route, path) => {
    if (path !== '/api/bootstrap') return false;
    await route.fulfill({ json: { settings: SETTINGS, lists: [], visited: [], touchedOrders: [], listId: null, watchlist: null, portfolio: portfolio(s), prefs: { 'cartera.tarjetas': { wealth: true } } } });
    return true;
  };
  await page.goto('/cartera');
  await page.getByRole('button', { name: 'Añadir efectivo' }).click();
  const cash = page.getByRole('dialog', { name: 'Efectivo por bróker' });
  for (const name of ['degiro', 'Renta 4']) {
    await cash.getByLabel('Otra cuenta o bróker').fill(name);
    await cash.getByRole('button', { name: 'Añadir', exact: true }).click();
  }
  await expect(cash.locator('.plan-field > span')).toHaveText(['DEGIRO', 'Renta 4']);

  await page.goto('/cartera/registro');
  await page.locator(isMobile ? '.registro__count' : 'main').getByRole('button', { name: 'Más opciones' }).click();
  await page.getByRole('menuitem', { name: 'Importar operaciones' }).click();
  await page.locator('input[type=file]').setInputFiles({ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from('Fecha;Ticker;Tipo;Acciones;Precio;Importe €\n10/11/2025;ALFA;Compra;5;8;40\n') });
  const broker = page.locator('#import-broker');
  await broker.waitFor({ state: 'attached' });
  await page.evaluate(() => document.querySelectorAll('dialog[open] details').forEach((d) => { (d as HTMLDetailsElement).open = true; }));
  await broker.fill('degiro');
  await broker.blur();
  await expect(broker).toHaveValue('DEGIRO');

  // La columna del archivo, igual: con los que ya hay y entre sus filas. La repetida se sigue reconociendo.
  await page.locator('input[type=file]').setInputFiles({ name: 'b.csv', mimeType: 'text/csv', buffer: Buffer.from(
    'Fecha;Ticker;Tipo;Acciones;Precio;Importe €;Bróker\n10/01/2025;ALFA;Compra;100;10;1000;Degiro\n10/11/2025;ALFA;Compra;5;8;40;degiro\n11/11/2025;ALFA;Compra;6;8;48;Renta 4\n12/11/2025;ALFA;Compra;7;8;56;RENTA 4\n') });
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await expect(dialog.locator('.import-row-result').filter({ hasText: 'Posible duplicada' })).toHaveCount(1);
  let sent: { broker: string | null }[] = [];
  s.intercept = async (route, path) => {
    if (path !== '/api/portfolio/import') return false;
    sent = (route.request().postDataJSON() as { operations: typeof sent }).operations;
    await route.fulfill({ json: { imported: sent.length, skipped: 1, savedTo: null } });
    return true;
  };
  await dialog.getByRole('button', { name: /^Añadir 3/ }).click();
  await expect.poll(() => sent.map((o) => o.broker)).toEqual(['DEGIRO', 'Renta 4', 'Renta 4']);
});

test('«Deshacer» el cambio de bróker sin red lo dice y deja reintentar', async ({ page, isMobile }) => {
  const s = await registro(page, [op({}), op({ id: 2, ticker: 'BETA', broker: 'ING' })]);
  await mark(page, isMobile, 'ALFA', 'BETA');
  await page.locator('#bulk-broker').fill('MyInvestor');
  await page.getByRole('button', { name: 'Aplicar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cambiar 2' }).click();
  await expect.poll(() => s.ops.map((o) => o.broker)).toEqual(['MyInvestor', 'MyInvestor']);
  const normal = s.intercept!;
  s.intercept = async (route, path, method) => {
    if (path !== '/api/operations/broker') return normal(route, path, method);
    await route.abort('connectionreset');
    return true;
  };
  await page.locator('.toast').getByRole('button', { name: 'Deshacer' }).click();
  const failed = page.locator('.toast', { hasText: 'No se pudo deshacer.' });
  await expect(failed).toBeVisible();
  s.intercept = normal;
  await failed.getByRole('button', { name: 'Reintentar' }).click();
  await expect.poll(() => s.ops.map((o) => o.broker)).toEqual(['DEGIRO', 'ING']);
  await expect(page.locator('.toast')).toHaveText(['Bróker restaurado.']);
});

test('recuperar una operación con el efectivo sin guardar lo dice y repite solo el efectivo', async ({ page }) => {
  const s = await registro(page, [op({}), op({ id: 2, ticker: 'BETA' })]);
  const prefs: Record<string, unknown> = { 'cartera.efectivo': { DEGIRO: { eur: 500, date: '2025-01-01', lastOpId: 2 } } };
  let down = true;
  s.intercept = async (route, path, method) => {
    if (path !== '/api/prefs') return false;
    if (down) { await route.abort('connectionreset'); return true; }
    if (method === 'PATCH') Object.assign(prefs, route.request().postDataJSON());
    await route.fulfill({ json: prefs });
    return true;
  };
  await page.getByRole('button', { name: /^Editar BETA/ }).first().click();
  await page.getByRole('dialog', { name: 'Editar operación' }).getByRole('button', { name: /^Borrar/ }).click();
  await page.locator('.toast').getByRole('button', { name: 'Deshacer' }).click();
  const failed = page.locator('.toast', { hasText: 'La operación ha vuelto, pero no se pudo ajustar el efectivo.' });
  await expect(failed).toBeVisible();
  down = false;
  await failed.getByRole('button', { name: 'Reintentar' }).click();
  await expect.poll(() => (prefs['cartera.efectivo'] as { DEGIRO: { included?: number[] } }).DEGIRO.included).toHaveLength(1);
  expect(s.calls.filter((c) => c.method === 'POST' && c.path === '/api/operations')).toHaveLength(1);
});

test('el PDF del Registro lleva todas las operaciones y su bróker, sin casillas ni la barra de selección', async ({ page, isMobile }) => {
  const s = await registro(page, Array.from({ length: 205 }, (_, i) => op({ id: i + 1, broker: i % 2 ? 'Interactive Brokers' : 'ING', shares: 1234.567891, amountEur: 225734.12 })));
  if (isMobile) {
    await page.locator('.registro__count').getByRole('button', { name: 'Más opciones' }).click();
    await page.getByRole('menuitem', { name: 'Seleccionar varias' }).click();
  }
  await page.locator('tr.row').first().getByRole('checkbox').check();
  const paper = async () => {
    // El ancho del A4 vertical con sus márgenes.
    await page.setViewportSize({ width: 703, height: 1016 });
    await page.emulateMedia({ media: 'print' });
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  };
  await paper();
  const table = page.locator('.registro-table');
  await expect(table.locator('tr.row')).toHaveCount(205);
  await expect(table.locator('td.col-broker').nth(1)).toBeVisible();
  for (const out of [table.getByRole('checkbox'), page.locator('.bulkbar'), page.locator('#cartera-panel .btn')]) await expect(out.filter({ visible: true })).toHaveCount(0);
  expect(await table.evaluate((t) => t.getBoundingClientRect().right <= innerWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // Con un solo bróker, la columna sobra.
  s.ops.forEach((o) => { o.broker = 'ING'; });
  await page.emulateMedia({ media: 'screen' });
  await page.reload();
  await expect(table).toBeVisible();
  await paper();
  await expect(table.locator('td.col-broker').first()).toBeHidden();
});

test('los campos de texto no dejan pasar de lo que admite el servidor', async ({ page, isMobile }) => {
  await registro(page, [op({})]);
  const max = (id: string) => page.locator(id).getAttribute('maxlength');
  await mark(page, isMobile, 'ALFA');
  expect(await max('#bulk-broker')).toBe('40');
  await page.getByRole('button', { name: 'Quitar selección' }).click();
  await page.locator('tr.row .name-btn').click();
  expect([await max('#op-ticker'), await max('#op-broker'), await max('#op-notes')]).toEqual(['32', '40', '1000']);
  await page.goto('/cartera/abiertas');
  await page.locator('#cartera-panel tr.row .name-btn').click();
  await page.getByRole('button', { name: 'Datos', exact: true }).or(page.getByRole('tab', { name: 'Datos', exact: true })).last().click();
  expect([await max('[id^=tk-name]'), await max('[id^=tk-sector-]'), await max('[id^=tk-notes]')]).toEqual(['120', '80', '1000']);
});

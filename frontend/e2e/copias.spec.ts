import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS } from './mockServer';

/* Copias: lo restaurado es lo que se ve y lo que queda, también si la respuesta no llega. */
const LOCAL = 'watchlist.cartera.reparto';
async function openCopies(page: Page) {
  await page.goto('/cartera');
  await page.getByRole('button', { name: /Ajustes/ }).first().click();
  await page.getByRole('button', { name: 'Copias y Excel' }).click();
}
const load = async (page: Page, buffer: Buffer) => {
  await page.locator('input[type=file][accept*="json"]').setInputFiles({ name: 'copia.json', mimeType: 'application/json', buffer });
  await page.getByRole('button', { name: 'Importar y reemplazar' }).click();
};

for (const how of ['fichero', 'servidor', 'sin respuesta'] as const) {
  test(`una preferencia que la copia no trae no vuelve a subir desde el navegador (${how})`, async ({ page }) => {
    const s = await mockServer(page);
    await page.addInitScript((key) => {
      if (sessionStorage.getItem('puesta')) return;
      sessionStorage.setItem('puesta', '1');
      localStorage.setItem('watchlist.preferencias.cuenta', 'u-1');
      localStorage.setItem(key, '"sector"');
    }, LOCAL);
    let restored = false;
    s.intercept = async (route, path, method) => {
      const prefs = restored ? {} : { [LOCAL]: 'sector' };
      const list = { id: 1, name: 'Mi lista', itemCount: 0 };
      if (path === '/api/prefs' && method === 'GET') await route.fulfill({ json: prefs });
      else if (path === '/api/bootstrap') await route.fulfill({ json: { settings: SETTINGS, lists: [list], visited: [], touchedOrders: [], listId: 1,
        watchlist: { list, rows: [], fx: {}, settings: SETTINGS, generatedAt: new Date().toISOString() }, portfolio: portfolio(s), prefs } });
      else if (path === '/api/snapshots') await route.fulfill({ json: [{ id: 7, createdAt: '2026-12-21T10:00:00Z', reason: 'diaria', items: 1, operations: 2 }] });
      else if (method === 'POST' && (path === '/api/backup' || path === '/api/snapshots/7/restore')) {
        restored = true;
        if (how === 'sin respuesta') await route.abort('connectionreset');
        else await route.fulfill({ json: { lists: 1, items: 1, operations: 2, savedTo: 'la copia del 24/12/2026, 10:00:00' } });
      } else return false;
      return true;
    };
    await openCopies(page);
    if (how === 'servidor') {
      await page.getByRole('button', { name: /^Restaurar la copia del/ }).click();
      await page.getByRole('button', { name: 'Restaurar', exact: true }).click();
      await expect(page.getByText('Restaurada: 1 lista, 1 valor y 2 operaciones de cartera.')).toBeVisible();
    } else {
      await load(page, Buffer.from('{"version":2,"lists":[]}'));
      if (how === 'fichero') await expect(page.getByText('Lo que había antes se ha guardado en la copia del 24/12/2026')).toBeVisible();
    }
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), LOCAL)).toBeNull();
    s.calls.length = 0;
    await page.reload();
    await expect(page.getByRole('button', { name: /Ajustes/ }).first()).toBeVisible();
    await page.waitForTimeout(1_200);
    expect(s.calls.filter((c) => c.path === '/api/prefs' && c.method === 'PATCH')).toEqual([]);
  });
}

test('la hoja de una lista con «/» en el nombre se propone para esa lista; si ya no está, para una nueva', async ({ page }) => {
  const s = await mockServer(page);
  let lists = [{ id: 1, name: 'Mi lista', itemCount: 0 }, { id: 2, name: 'España / Europa', itemCount: 0 }];
  s.intercept = async (route, path, method) => {
    if (method === 'GET' && path === '/api/lists') await route.fulfill({ json: lists });
    else if (path === '/api/bootstrap') await route.fulfill({ json: { settings: SETTINGS, lists, visited: [], touchedOrders: [], listId: 1,
      watchlist: { list: lists[0], rows: [], fx: {}, settings: SETTINGS, generatedAt: new Date().toISOString() }, portfolio: portfolio(s), prefs: {} } });
    else return false;
    return true;
  };
  const pick = () => page.locator('input[type=file][accept*="csv"]').first()
    .setInputFiles({ name: 'España   Europa.csv', mimeType: 'text/csv', buffer: Buffer.from('Ticker;Bolsa;Divisa;Compra 1\nIBE.MC;BME;EUR;15\n') });
  const target = page.getByLabel('Añadir a la lista').locator('option:checked');
  await openCopies(page);
  await pick();
  await expect(target).toHaveText('España / Europa');
  lists = lists.slice(0, 1);
  await openCopies(page);
  await pick();
  await expect(target).toHaveText('Lista nueva…');
});

test('una copia guardada en otra codificación conserva las tildes; una cortada o vacía no se manda', async ({ page }) => {
  const s = await mockServer(page);
  const text = JSON.stringify({ version: 2, settings: SETTINGS, lists: [{ name: 'España', items: [] }] });
  await openCopies(page);
  const sent = () => s.calls.filter((c) => c.path === '/api/backup' && c.method === 'POST');
  for (const bad of ['', text.slice(0, 200)]) {
    await load(page, Buffer.from(bad));
    await expect(page.getByRole('alert').filter({ hasText: 'no es una copia válida' }).first()).toBeVisible();
  }
  await load(page, Buffer.from(text, 'utf16le'));
  await page.waitForTimeout(300);
  expect(sent()).toEqual([]);
  for (const good of [Buffer.from(text, 'latin1'), Buffer.from(`\uFEFF${text}`)]) {
    s.calls.length = 0;
    await load(page, good);
    await expect.poll(() => sent().length).toBe(1);
    expect((sent()[0]!.body as unknown as { lists: { name: string }[] }).lists[0]!.name).toBe('España');
  }
});

test('una orden puesta desde el Excel sin fecha no hereda la de una quitada antes (394)', async ({ page }) => {
  const s = await mockServer(page);
  const item: Record<string, unknown> = { id: 9, listId: 1, symbol: 'SAN.MC', ticker: 'SAN', isin: null, name: 'Banco Santander', buyPrices: [10], sellPrices: [], brokerTarget: null, brokerName: null, investAmount: null, sharesOverride: null, notes: null, mutedUntil: null,
    orderActive: true, orderPrice: 9, orderUntil: '2026-01-15', sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null };
  s.intercept = async (route, path, method) => {
    if (path === '/api/items' && method === 'GET') await route.fulfill({ json: [item] });
    else if (path === '/api/lists/1/import') {
      Object.assign(item, (route.request().postDataJSON() as { items: object[] }).items[0]);
      await route.fulfill({ json: { created: 0, updated: 1 } });
    } else return false;
    return true;
  };
  await openCopies(page);
  const load = async (cells: string, says: string) => {
    await page.locator('input[type=file][accept*="csv"]').first().setInputFiles({ name: 'Mi lista.csv', mimeType: 'text/csv',
      buffer: Buffer.from(`Ticker;Bolsa;Divisa;Orden;Precio orden;Hasta\nSAN.MC;BME;EUR;${cells}\nSAN.MC;BME;EUR;;;\n`) });
    await expect(page.locator('.import-plan')).toHaveText([says]);
    await expect(page.getByText('1 fila sin ticker o repetida se ignora.')).toBeVisible();
    await page.getByRole('button', { name: 'Importar 1' }).click();
    await expect(page.locator('.import-dialog')).toHaveCount(0);
  };
  await load('–;;', 'Se quita la orden de compra');
  expect(item).toMatchObject({ orderActive: false, orderPrice: null, orderUntil: null });
  // Así la dejaba antes.
  Object.assign(item, { orderPrice: 9, orderUntil: '2026-01-15' });
  await load('–;12,5;', 'Orden de compra a 12,50 €');
  expect(item).toMatchObject({ orderActive: true, orderPrice: 12.5, orderUntil: null });
});

test('importar solo «Compra 1» deja los demás niveles como estaban, y la vista previa los enseña (435)', async ({ page }) => {
  const s = await mockServer(page);
  const item: Record<string, unknown> = { id: 9, listId: 1, symbol: 'SAN.MC', ticker: 'SAN', isin: null, name: 'Banco Santander', buyPrices: [10, 9, 8], sellPrices: [15], brokerTarget: 14, brokerName: null, investAmount: null, sharesOverride: null, notes: null, mutedUntil: null,
    orderActive: false, orderPrice: null, orderUntil: null, sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null };
  s.intercept = async (route, path, method) => {
    if (path === '/api/items' && method === 'GET') await route.fulfill({ json: [item] });
    else if (path === '/api/lists/1/import') {
      Object.assign(item, (route.request().postDataJSON() as { items: object[] }).items[0]);
      await route.fulfill({ json: { created: 0, updated: 1 } });
    } else return false;
    return true;
  };
  await openCopies(page);
  const load = async (csv: string, prices: string[]) => {
    await page.locator('input[type=file][accept*="csv"]').first().setInputFiles({ name: 'Mi lista.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await expect(page.locator('.import-preview tbody td.num')).toHaveText(prices);
  };
  await load('Ticker;Compra 1\nSAN.MC;9,5\n', ['9,50 € · 9,00 € · 8,00 €', '15,00 €', '14,00 €']);
  await page.getByRole('button', { name: 'Importar 1' }).click();
  await expect(page.locator('.import-dialog')).toHaveCount(0);
  expect(item).toMatchObject({ buyPrices: [9.5, 9, 8], sellPrices: [15], brokerTarget: 14 });
  await load('Ticker;Compra 1;Compra 2;Compra 3\nSAN.MC;#N/D;;8\n', ['9,50 € · 8,00 €', '15,00 €', '14,00 €']);
  await expect(page.getByText('Fila 2: «#N/D» en «Compra 1» no es válido y no se importa.')).toBeVisible();
  await page.locator('.import-dialog').getByRole('button', { name: 'Cancelar' }).click();
  await load('Ticker;Compra 1;Compra 2;Compra 3\nSAN.MC;;;\n', ['–', '15,00 €', '14,00 €']);
  await expect(page.locator('.import-plan')).toHaveText('Se quitan los precios de compra');
});

test('un Excel con el ISIN antes del ticker usa el ticker, y la fila que solo trae ISIN se busca por él (467)', async ({ page }) => {
  const s = await mockServer(page);
  const asked: string[] = [];
  let sent: unknown;
  let down = true;
  const prices: Record<string, number> = { 'SAN.MC': 4, 'ITX.MC': 48, AAPL: 250 };
  s.intercept = async (route, path) => {
    const query = new URL(route.request().url()).searchParams;
    if (path === '/api/market/listings') {
      asked.push(query.get('isin')!);
      if (down) await route.fulfill({ status: 500, json: { error: 'x' } });
      else await route.fulfill({ json: [{ symbol: query.get('isin') === 'US0378331005' ? 'AAPL' : 'ITX.MC', name: 'x', exchange: 'x', type: 'EQUITY', currency: 'EUR', price: 1, priceOnly: false }] });
    } else if (path === '/api/market/quotes') {
      await route.fulfill({ json: query.get('symbols')!.split(',').filter((x) => prices[x]).map((symbol) => ({ symbol, name: symbol, price: prices[symbol], currency: 'EUR', quoteType: 'EQUITY' })) });
    } else if (path === '/api/lists/1/import') {
      sent = (route.request().postDataJSON() as { items: unknown }).items;
      await route.fulfill({ json: { created: 3, updated: 0 } });
    } else return false;
    return true;
  };
  await openCopies(page);
  await page.locator('input[type=file][accept*="csv"]').first().setInputFiles({ name: 'Silvia.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Empresa;ISIN;Ticker;Compra 1;Objetivo %;Objetivo venta\nSantander;ES0113900J37;SAN;3,5;5;6\nInditex;ES0148396007;;40;5;\nApple;US0378331005;-;200;5;\n') });
  const dialog = page.locator('.import-dialog');
  await expect(dialog.getByText('No se pudieron comprobar las cotizaciones.')).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByRole('button', { name: 'Importar', exact: true })).toBeDisabled();
  down = false;
  await dialog.getByRole('button', { name: 'Reintentar' }).click();
  await dialog.getByRole('button', { name: 'Importar 3' }).click();
  await expect(dialog).toHaveCount(0);
  expect(new Set(asked)).toEqual(new Set(['ES0148396007', 'US0378331005']));
  expect(sent).toEqual([
    { symbol: 'SAN.MC', name: 'Santander', buyPrices: [3.5], brokerTarget: 6 },
    { symbol: 'ITX.MC', name: 'Inditex', buyPrices: [40] },
    { symbol: 'AAPL', name: 'Apple', buyPrices: [200] },
  ]);
});

test('los tickers de Google Finance se leen con su bolsa (516), y subir dos veces el mismo archivo no quita más precios (517)', async ({ page }) => {
  const s = await mockServer(page);
  const item: Record<string, unknown> = { id: 9, listId: 1, symbol: 'SAN.MC', ticker: 'SAN', isin: null, name: 'Banco Santander', buyPrices: [4, 3.5, 3], sellPrices: [5, 6], brokerTarget: null, brokerName: null, investAmount: null, sharesOverride: null, notes: null, mutedUntil: null,
    orderActive: false, orderPrice: null, orderUntil: null, sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null };
  let sent: { symbol: string }[] = [];
  s.intercept = async (route, path, method) => {
    if (path === '/api/items' && method === 'GET') await route.fulfill({ json: [item] });
    else if (path === '/api/market/quotes') {
      const asked = new URL(route.request().url()).searchParams.get('symbols')!.split(',');
      await route.fulfill({ json: asked.filter((x) => ['SAN.MC', 'AAPL', 'ASML.AS'].includes(x)).map((symbol) => ({ symbol, name: symbol, price: 4, currency: 'EUR', quoteType: 'EQUITY' })) });
    } else if (path === '/api/lists/1/import') {
      sent = (route.request().postDataJSON() as { items: { symbol: string }[] }).items;
      Object.assign(item, sent.find((x) => x.symbol === 'SAN.MC'));
      await route.fulfill({ json: { created: 0, updated: 3 } });
    } else return false;
    return true;
  };
  await openCopies(page);
  const dialog = page.locator('.import-dialog');
  for (let time = 0; time < 2; time++) {
    await page.locator('input[type=file][accept*="csv"]').first().setInputFiles({ name: 'Mi lista - Hoja 1.csv', mimeType: 'text/csv',
      buffer: Buffer.from('Empresa,Símbolo,Precio actual,Compra 1,Compra 2,Venta 1\nSantander,BME:SAN,4.21,3.90,,\nApple,NASDAQ:AAPL,210.40,180.50,,\nASML,AMS:ASML,700.10,600.50,,\n') });
    await expect(dialog.getByText('3 de 3 valores listos')).toBeVisible();
    await expect(dialog.locator('#imp-suffix')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Importar 3' }).click();
    await expect(dialog).toHaveCount(0);
    expect(sent.map((x) => x.symbol)).toEqual(['SAN.MC', 'AAPL', 'ASML.AS']);
    expect(item).toMatchObject({ buyPrices: [3.9, 3.5, 3], sellPrices: [5, 6] });
  }
});

test('un valor de EE. UU. no se cambia por el de Madrid con el mismo ticker (522)', async ({ page }) => {
  const s = await mockServer(page);
  const item = { id: 9, listId: 1, symbol: 'RIO', ticker: null, isin: null, name: 'Rio Tinto', buyPrices: [58], sellPrices: [], brokerTarget: null, brokerName: null, investAmount: null, sharesOverride: null, notes: null, mutedUntil: null,
    orderActive: false, orderPrice: null, orderUntil: null, sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null };
  let sent: string[] = [];
  s.intercept = async (route, path, method) => {
    if (path === '/api/items' && method === 'GET') await route.fulfill({ json: [item] });
    else if (path === '/api/market/quotes') {
      await route.fulfill({ json: new URL(route.request().url()).searchParams.get('symbols')!.split(',').filter((x) => /^(RIO|NXT|SAN)(\.MC)?$/.test(x))
        .map((symbol) => ({ symbol, name: symbol, price: 4, currency: symbol.endsWith('.MC') ? 'EUR' : 'USD', quoteType: 'EQUITY' })) });
    } else if (path === '/api/lists/1/import') {
      sent = (route.request().postDataJSON() as { items: { symbol: string }[] }).items.map((x) => x.symbol);
      await route.fulfill({ json: { created: 0, updated: 3 } });
    } else return false;
    return true;
  };
  await openCopies(page);
  const dialog = page.locator('.import-dialog');
  for (const [text, suffix, symbols] of [
    // El de la app, sin «Bolsa» ni «Divisa».
    ['Ticker;Compra 1;Importe a invertir (por defecto 1500);Importe fijado\nRIO;57;1500;No\nNXT;80;1500;No\nSAN;9;1500;No\n', '', ['RIO', 'NXT', 'SAN']],
    // Escritos a mano: con la divisa y sin nada; el que ya está en la lista manda.
    ['Ticker;Compra 1;Divisa\nRIO;57;USD\nNXT;80;USD\nSAN;3,9;EUR\n', '.MC', ['RIO', 'NXT', 'SAN.MC']],
    ['Ticker;Compra 1\nRIO;57\nNXT;0,3\nSAN;3,9\n', '.MC', ['RIO', 'NXT.MC', 'SAN.MC']],
  ] as const) {
    await page.locator('input[type=file][accept*="csv"]').first().setInputFiles({ name: 'Mi lista.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
    await dialog.locator('#imp-list').selectOption('1');
    await expect(dialog.getByText('3 de 3 valores listos')).toBeVisible();
    await expect(dialog.locator('#imp-suffix')).toHaveValue(suffix);
    await dialog.getByRole('button', { name: 'Importar 3' }).click();
    await expect(dialog).toHaveCount(0);
    expect(sent).toEqual(symbols);
  }
});

test('dos filas que son el mismo valor, una por su ISIN y otra por su ticker: cuenta la primera (484), y sin columna que valga se dice cuáles (486)', async ({ page }) => {
  const s = await mockServer(page);
  let sent: unknown;
  s.intercept = async (route, path) => {
    const query = new URL(route.request().url()).searchParams;
    if (path === '/api/market/listings') await route.fulfill({ json: [{ symbol: 'SAN.MC', name: 'x', exchange: 'x', type: 'EQUITY', currency: 'EUR', price: 1, priceOnly: false }] });
    else if (path === '/api/market/quotes') {
      await route.fulfill({ json: query.get('symbols')!.split(',').filter((x) => /^(SAN|ITX|IBE)\.MC$/.test(x)).map((symbol) => ({ symbol, name: symbol, price: 4, currency: 'EUR', quoteType: 'EQUITY' })) });
    } else if (path === '/api/lists/1/import') {
      sent = (route.request().postDataJSON() as { items: unknown }).items;
      await route.fulfill({ json: { created: 3, updated: 0 } });
    } else return false;
    return true;
  };
  await openCopies(page);
  const upload = (text: string) => page.locator('input[type=file][accept*="csv"]').first().setInputFiles({ name: 'Ramon.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
  const dialog = page.locator('.import-dialog');
  await upload('Empresa;Compra 1\nSantander;4\n');
  await expect(dialog.getByText('No encuentro una columna «Ticker», «Símbolo» o «ISIN»')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancelar' }).click();

  await upload('Código ISIN;Ticker;Compra 1;Invertir\nES0113900J37;;3,9;500\n;ITX;40;\n;SAN;;\n;SAN.MC;2,2;900\n;IBERDROLA;13;\n');
  await expect(dialog.getByText('2 de 3 valores listos')).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByText('Repetido: no se importa')).toHaveCount(2);
  await expect(dialog.getByText('2 filas sin ticker o repetidas se ignoran.')).toBeVisible();
  // Corregida a un valor que ya está más arriba, también es repetida; corregida bien, entra.
  const last = dialog.locator('.import-symbol').first();
  await last.fill('ITX.MC');
  await last.press('Enter');
  await expect(dialog.getByText('Repetido: no se importa')).toHaveCount(3);
  await last.fill('IBE.MC');
  await last.press('Enter');
  await dialog.getByRole('button', { name: 'Importar 3' }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([
    { symbol: 'SAN.MC', buyPrices: [3.9], investAmount: 500 },
    { symbol: 'ITX.MC', buyPrices: [40] },
    { symbol: 'IBE.MC', buyPrices: [13] },
  ]);
});

test('una celda que no vale se queda fuera sin parar el Excel, y si el servidor rechaza una fila se dice la del archivo (496 a 498)', async ({ page }) => {
  const s = await mockServer(page);
  const sent: unknown[] = [];
  s.intercept = async (route, path) => {
    const query = new URL(route.request().url()).searchParams;
    if (path === '/api/market/listings') await route.fulfill({ json: [{ symbol: 'SAN.MC', name: 'x', exchange: 'x', type: 'EQUITY', currency: 'EUR', price: 1, priceOnly: false }] });
    else if (path === '/api/market/quotes') {
      const symbols = query.get('symbols')!;
      if (symbols.length > 4000) await route.fulfill({ status: 400, json: { error: 'x' } });
      else await route.fulfill({ json: symbols.split(',').filter((x) => /^(SAN|ITX|IBE)\.MC$/.test(x)).map((symbol) => ({ symbol, name: symbol, price: 4, currency: 'EUR', quoteType: 'EQUITY' })) });
    } else if (path === '/api/lists/1/import') {
      sent.push((route.request().postDataJSON() as { items: unknown }).items);
      if (sent.length === 1) await route.fulfill({ status: 400, json: { error: 'Revisa los datos enviados.', issues: ['Fila 2 · name: el tamaño debe estar entre 0 y 120'] } });
      else await route.fulfill({ json: { created: 3, updated: 0 } });
    } else return false;
    return true;
  };
  await openCopies(page);
  await page.locator('input[type=file][accept*="csv"]').first().setInputFiles({ name: 'Marisa.csv', mimeType: 'text/csv', buffer: Buffer.from(
    `Mis valores\nCódigo valor;ISIN;Empresa;Compra 1;Acciones a comprar;Orden;Precio orden\n11390;ES0113900J37;Santander;3,9;256,41;Sí;\n${'texto '.repeat(900)};;;;;;\nITX;;${'I'.repeat(130)};40;0,32;No;38\nIBE;;Iberdrola;13;;;\n;;Total;;;2;\n`) });
  const dialog = page.locator('.import-dialog');
  await expect(dialog.getByText('3 de 4 valores listos')).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByText(`Fila 5: «${'I'.repeat(40)}…» en «Nombre» no es válido y no se importa.`)).toBeVisible();
  await expect(dialog.getByText('Fila 5: «0,32» en «Acciones fijadas» no es válido y no se importa.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Importar 3' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Fila 5, «Nombre»: el tamaño debe estar entre 0 y 120');
  await dialog.getByRole('button', { name: 'Importar 3' }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent[1]).toEqual([
    { symbol: 'SAN.MC', name: 'Santander', buyPrices: [3.9], sharesOverride: 256, orderActive: true, orderPrice: 3.9, orderUntil: null },
    { symbol: 'ITX.MC', buyPrices: [40], orderActive: false, orderPrice: null, orderUntil: null },
    { symbol: 'IBE.MC', name: 'Iberdrola', buyPrices: [13] },
  ]);
});

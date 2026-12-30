/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { mockServer, SETTINGS } from './mockServer';

const HEAD = 'Action,Time (UTC),ISIN,Ticker,Name,No. of shares,Price / share,Currency (Price / share),Exchange rate,Total,Currency (Total),Withholding tax,Currency (Withholding tax)';
const MARCH = `${HEAD}
Market buy,2025-03-18 14:30:03+00:00,US0378331005,AAPL,Apple,10,217.70,USD,1.0885,2000.00,EUR,,
Market buy,2025-03-19 09:30:03+00:00,IE00BK5BQT80,VWCE,Vanguard FTSE All-World,5,130.00,EUR,1.00,650.00,EUR,,`;
/** El del mes siguiente trae otra vez lo de marzo y dos filas más. */
const APRIL = `${MARCH}
Dividend (Dividend),2025-04-15 12:05:25+00:00,US0378331005,AAPL,Apple,10,0.22,USD,Not available,2.03,EUR,0.39,USD
Market sell,2025-04-22 14:30:03+00:00,US0378331005,AAPL,Apple,4,217.70,USD,1.0885,800.00,EUR,,`;
const shot = async (page: Page, name: string) => { if (process.env.PT_OUT) await page.screenshot({ path: `${process.env.PT_OUT}${name}-${page.viewportSize()!.width}.png` }); };

/** Un servidor simulado que guarda lo importado y una copia de antes de cada importación, y la restaura. */
async function start(page: Page, look: object = {}) {
  const settings = { ...SETTINGS, ...look }, list = { id: 1, name: 'Mi lista', itemCount: 0 };
  const s = await mockServer(page), instruments = new Map<string, unknown>(), copies: { id: number; ops: typeof s.ops; reason: string }[] = [];
  s.intercept = async (route, path, method) => {
    if (path === '/api/market/fx/days') {
      const dates = new URL(route.request().url()).searchParams.get('dates')!.split(',');
      await route.fulfill({ json: Object.fromEntries(dates.map((d) => [d, 1.0885])) });
    } else if (path === '/api/portfolio/import') {
      const body = route.request().postDataJSON() as { operations: object[]; instruments: { ticker: string }[] };
      copies.unshift({ id: copies.length + 1, ops: [...s.ops], reason: 'antes de importar' });
      for (const i of body.instruments) instruments.set(i.ticker, i);
      for (const o of body.operations) s.ops.push({ ...o, id: s.ops.length + 1, version: 0 } as never);
      await route.fulfill({ json: { imported: body.operations.length, skipped: 0, savedTo: copies[0]!.id } });
    } else if (path === '/api/portfolio' || path === '/api/bootstrap') {
      const portfolio = { instruments: [...instruments.values()], operations: s.ops, quotes: {}, fx: { EUR: 1, USD: 1.0885 }, fxStale: [], generatedAt: new Date().toISOString() };
      await route.fulfill({ json: path === '/api/portfolio' ? portfolio : {
        settings, lists: [list], visited: [], touchedOrders: [], listId: 1, watchlist: { list, rows: [], fx: {}, settings, generatedAt: new Date().toISOString() }, portfolio, prefs: {},
      } });
    } else if (path === '/api/settings') {
      await route.fulfill({ json: settings });
    } else if (path === '/api/snapshots') {
      await route.fulfill({ json: copies.map((c) => ({ id: c.id, reason: c.reason, createdAt: '2026-12-20T03:00:00Z', items: 0, operations: c.ops.length })) });
    } else if (path.endsWith('/restore') && method === 'POST') {
      const copy = copies.find((c) => path.includes(`/${c.id}/`))!;
      s.ops.splice(0, s.ops.length, ...copy.ops);
      await route.fulfill({ json: { lists: 1, items: 0, operations: copy.ops.length, savedTo: null } });
    } else return false;
    return true;
  };
  await page.goto('/cartera/registro');
  const dialog = page.getByRole('dialog', { name: 'Importar operaciones' });
  const load = async (csv: string) => {
    const more = page.getByRole('button', { name: 'Más opciones' }), direct = page.getByRole('button', { name: 'Importar operaciones' });
    await expect(more.or(direct).first()).toBeVisible();
    if (await direct.isVisible()) await direct.click();
    else { await more.click(); await page.getByRole('menuitem', { name: 'Importar operaciones' }).click(); }
    await dialog.locator('#cartera-file').setInputFiles({ name: 'extracto.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    // El Excel propio no es de un bróker: pasa antes por las columnas.
    if (csv.startsWith('Fecha;')) await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
    await expect(dialog.locator('[aria-current="step"]')).toHaveText('3. Vista previa');
  };
  const add = async (n: number) => {
    await dialog.getByRole('button', { name: `Añadir ${n} operaciones` }).click();
    await expect(dialog.locator('.import-done')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cerrar' }).last().click();
    await expect(dialog).toHaveCount(0);
  };
  return { s, dialog, load, add };
}

test('el Excel propio con una fila corregida: lo que se añade sale primero y la corrección se pregunta', async ({ page }) => {
  const { s, dialog, load, add } = await start(page);
  const head = 'Fecha;Ticker;Tipo;Acciones;Precio;Importe €;Divisa;Nombre;Origen';
  const rows = Array.from({ length: 60 }, (_, i) => `2025-01-${String(1 + i % 28).padStart(2, '0')};AAA;Compra;${i + 1};5;${(i + 1) * 5};EUR;Prueba;Manual`);
  await load([head, ...rows].join('\n'));
  await add(60);
  const fixed = [rows[0]!.replace('2025-01-01', '2025-01-02'), ...rows.slice(1), '2025-03-01;AAA;Compra;3;6;18;EUR;Prueba;'];
  await load([head, ...fixed].join('\n'));
  const line = (n: number) => dialog.getByRole('checkbox', { name: `Añadir fila ${n}`, exact: true });
  await expect(dialog.getByText('Parece corregir la del 01/01/2025, ya guardada.').first()).toBeVisible();
  const boxes = dialog.getByRole('checkbox', { name: /^Añadir fila/ });
  await expect(boxes.nth(0)).toHaveAccessibleName('Añadir fila 2');
  await expect(boxes.nth(1)).toHaveAccessibleName('Añadir fila 62');
  await shot(page, 'corregida');
  await expect(line(2)).not.toBeChecked();
  await expect(line(62)).toBeChecked();
  await line(2).check();
  await expect(line(2)).toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Añadir 2 operaciones' })).toBeEnabled();
  await line(2).uncheck();
  await dialog.getByRole('button', { name: 'Añadir 1 operación' }).click();
  await expect(dialog.locator('.import-done')).toBeVisible();
  expect(s.ops).toHaveLength(61);
});

test('importar, ver el Registro, importar el mes siguiente y deshacer con la copia', async ({ page }) => {
  const { s, dialog, load, add } = await start(page), main = page.locator('main');
  await load(MARCH);
  await add(2);
  await expect(main.getByText('Apple').filter({ visible: true }).first()).toBeVisible();
  await expect(main.getByText('Vanguard FTSE All-World').filter({ visible: true }).first()).toBeVisible();
  await expect(main).toContainText('2.000,00');
  await shot(page, 'ciclo-1-registro');
  // Lo de marzo ya está: solo entran las dos de abril.
  await load(APRIL);
  await expect(dialog.getByText('2 posibles duplicadas')).toBeVisible();
  await shot(page, 'ciclo-2-ampliado');
  await add(2);
  expect(s.ops.map((o) => (o as unknown as { type: string }).type)).toEqual(['buy', 'buy', 'dividend', 'sell']);
  await shot(page, 'ciclo-3-registro');
  // La copia de antes de la segunda importación deja solo lo de marzo.
  await page.getByRole('button', { name: 'Ajustes', exact: true }).first().click();
  const settings = page.locator('dialog.dialog--settings');
  await settings.locator('[data-section="copias"]').click();
  await expect(settings.locator('.snapshot-list li')).toHaveCount(2);
  await shot(page, 'ciclo-4-copias');
  await settings.locator('.snapshot-list li').first().getByRole('button', { name: 'Restaurar' }).click();
  await page.getByRole('button', { name: 'Restaurar', exact: true }).last().click();
  await expect(page.getByText(/^Restaurada/)).toBeVisible();
  await page.goto('/cartera/registro');
  await expect(main.getByText('Vanguard FTSE All-World').filter({ visible: true }).first()).toBeVisible();
  await shot(page, 'ciclo-5-deshecho');
  // Y lo deshecho se puede volver a importar.
  await load(APRIL);
  await expect(dialog.getByText('2 posibles duplicadas')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Añadir 2 operaciones' })).toBeEnabled();
});

test('vincular un valor a mano se recuerda, y una repetida se añade sola (315, 318 y 319)', async ({ page }) => {
  const { s, dialog, load, add } = await start(page);
  await load(MARCH);
  await add(2);
  const revolut = `Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate
2025-05-12T14:30:45.123Z,APC,BUY - MARKET,2,USD 200.00,USD 400.00,USD,1.0885
2025-05-13T14:30:45.123Z,MSFT,BUY - MARKET,1,USD 400.00,USD 400.00,USD,1.0885`;
  const next = `${revolut}\n2025-06-12T14:30:45.123Z,APC,BUY - MARKET,3,USD 200.00,USD 600.00,USD,1.0885`;
  await load(revolut);
  await dialog.getByText('Revisar 2 valores y sus cotizaciones').click();
  await dialog.getByRole('group', { name: 'APC' }).getByLabel('Vincular a un valor de mi cartera').selectOption('AAPL');
  await add(2);
  const tickers = () => s.ops.map((o) => (o as unknown as { ticker: string }).ticker);
  expect(tickers()).toEqual(['AAPL', 'VWCE', 'AAPL', 'MSFT']);
  // El mes siguiente, tras recargar, sigue vinculado: lo repetido se reconoce y lo nuevo va a su valor.
  await page.reload();
  await load(next);
  await expect(dialog.getByText('2 posibles duplicadas')).toBeVisible();
  // Una repetida se puede añadir sin las demás.
  await dialog.getByRole('checkbox', { name: 'Añadir fila 3' }).check();
  await expect(dialog.getByRole('button', { name: 'Añadir 2 operaciones' })).toBeEnabled();
  await dialog.getByRole('checkbox', { name: 'Añadir fila 3' }).uncheck();
  await shot(page, 'vinculo-recordado');
  await dialog.getByRole('button', { name: 'Añadir 1 operación' }).click();
  await expect(dialog.locator('.import-done')).toBeVisible();
  expect(tickers()).toEqual(['AAPL', 'VWCE', 'AAPL', 'MSFT', 'AAPL']);
  await dialog.getByRole('button', { name: 'Cerrar' }).last().click();
  // Sin lo que se apuntó con él, el vínculo se olvida.
  s.ops.splice(2);
  await page.reload();
  await load(next);
  await dialog.getByText('Revisar 2 valores y sus cotizaciones').click();
  await expect(dialog.getByRole('group', { name: 'APC' }).getByLabel('Identificador en la cartera')).toHaveValue('APC');
  await dialog.getByRole('button', { name: 'Cerrar' }).first().click();
  await page.getByRole('button', { name: /Descartar|Salir/ }).click();
  // Un mes sin operaciones.
  await load(HEAD);
  await expect(dialog.getByText('El archivo no trae operaciones.')).toBeVisible();
  await expect(dialog.getByText('Valores del archivo')).toHaveCount(0);
  await shot(page, 'sin-operaciones');
});

test('dos brókeres: el split, una vez; el dividendo de cada uno, y otra empresa con el mismo código, aparte (358, 359, 360 y 363)', async ({ page }) => {
  const { s, dialog, load, add } = await start(page);
  await load(`${HEAD}
Market buy,2024-03-12 14:30:03+00:00,US67066G1040,NVDA,Nvidia,2,900.00,USD,1.0885,1653.65,EUR,,
Stock split close,2024-06-10 07:00:00+00:00,US67066G1040,NVDA,Nvidia,2,1208.88,USD,1.0885,2221.18,EUR,,
Stock split open,2024-06-10 07:00:00+00:00,US67066G1040,NVDA,Nvidia,20,120.89,USD,1.0885,2221.18,EUR,,
Dividend (Dividend),2024-06-28 12:05:25+00:00,US67066G1040,NVDA,Nvidia,20,0.01,USD,Not available,0.16,EUR,0.03,USD
Market buy,2024-07-01 09:30:03+00:00,FR0000120073,AI,Air Liquide,10,160.00,EUR,1.00,1600.00,EUR,,`);
  await add(4);
  await load(`Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis,Realized P/L,MTM P/L,Code
Trades,Data,Order,Stocks,USD,NVDA,"2024-05-15, 10:15:22",2,940.50,940.50,-1881.00,-1,0,0,0,O
Corporate Actions,Header,Asset Category,Currency,Report Date,Date/Time,Description,Quantity,Proceeds,Value,Realized P/L,Code
Corporate Actions,Data,Stocks,USD,2024-06-10,"2024-06-07, 20:25:00","NVDA(US67066G1040) Split 10 for 1 (NVDA, NVIDIA CORP, US67066G1040)",18,0,0,0,
Dividends,Header,Currency,Date,Description,Amount
Dividends,Data,USD,2024-06-28,NVDA(US67066G1040) Cash Dividend USD 0.01 per Share (Ordinary Dividend),0.20`);
  await expect(dialog.getByText('1 posible duplicada')).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: 'Añadir fila 4' })).not.toBeChecked();
  await shot(page, 'split-dos-brokeres');
  await add(2);
  const revolut = `Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate
2024-09-10T14:30:45.123Z,AI,BUY - MARKET,20,USD 24.10,USD 482.00,USD,1.0885
2024-09-12T14:30:45.123Z,KO,DIVIDEND,,,USD 2.00,USD,1.0885`;
  await load(revolut);
  // Con algo que revisar, los valores salen abiertos.
  const air = dialog.locator('.import-instrument').first();
  await expect(air.getByLabel('Divisa del valor')).toBeVisible();
  await air.getByLabel('Vincular a un valor de mi cartera').selectOption({ label: 'Valor nuevo' });
  await expect(air.getByLabel('Identificador en la cartera')).toHaveValue('AI-USD');
  await expect(air.locator('legend')).toHaveText('AI');
  await shot(page, 'valor-nuevo');
  await dialog.getByRole('checkbox', { name: 'Añadir fila 3' }).check();
  await add(2);
  const ops = s.ops as unknown as { ticker: string; type: string }[];
  expect(ops.filter((o) => o.type === 'split')).toHaveLength(1);
  expect(ops.filter((o) => o.type === 'dividend').map((o) => o.ticker)).toEqual(['NVDA', 'NVDA', 'KO']);
  expect(ops.filter((o) => o.ticker.startsWith('AI')).map((o) => o.ticker)).toEqual(['AI', 'AI-USD']);
  // Al volver a subirlo, lo que estaba en duda y ya se apuntó no es un error, y lo nuevo sale primero.
  await load(`${revolut}\n2024-10-10T14:30:45.123Z,AI,BUY - MARKET,5,USD 25.00,USD 125.00,USD,1.0885`);
  await expect(dialog.getByText('1 correcta · 2 omitidas · 2 posibles duplicadas')).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /^Añadir fila/ }).first()).toHaveAccessibleName('Añadir fila 4');
  await shot(page, 'mes-siguiente');
});

test('un fondo sin ISIN y con el nombre largo: el identificador se pide a la vista y no se cierra al escribirlo (364)', async ({ page }) => {
  const { s, dialog, load } = await start(page);
  await load(`Fecha;Nombre;Tipo;Cantidad;Precio;Divisa
10/01/2024;Fondo Inventado Standard & Poor's 500 Clase A;Compra;12,5;24,30;EUR`);
  const id = dialog.getByLabel('Identificador en la cartera');
  await expect(id).toBeVisible();
  await id.fill('FONDO500');
  await expect(id).toBeVisible();
  await dialog.getByRole('button', { name: 'Añadir 1 operación' }).click();
  await expect(dialog.locator('.import-done')).toBeVisible();
  expect(s.ops).toHaveLength(1);
});

test('importar a 390 px, en oscuro y con la letra más grande: nada se sale', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { dialog, load } = await start(page, { theme: 'dark', fontSize: 'xlarge' });
  await expect(page.locator('html')).toHaveAttribute('data-font', 'xlarge');
  // Una correcta, dos en duda (cuenta en libras) y una que no se importa.
  await load(`Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate
2024-01-15T10:30:45.123000Z,AAPL,BUY - MARKET,10,$150.00,"$1,500.00",USD,1.2751
2024-01-16T10:35:22.456000Z,MSFT,BUY - MARKET,5,$200.00,"$1,000.00",USD,1.2752
2024-01-17T10:35:22.456000Z,NVDA,BUY - MARKET,5,$200.00,"$1,000.00",USD,1.0900
2024-01-18T10:35:22.456000Z,TSLA,STOCK SPLIT,5,,$0,USD,1.0900`);
  await expect(dialog.getByText(/El cambio del archivo es 1,2751 y el de ese día, 1,0885/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Añadir 1 operación' })).toBeEnabled();
  await shot(page, 'oscuro-grande-1');
  const over = () => dialog.evaluate((d) => {
    const width = d.getBoundingClientRect().right + 1;
    return Array.from(d.querySelectorAll('button, p, li, label, input, select, strong')).filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > width; }).length;
  });
  expect(await over()).toBe(0);
  await dialog.locator('.import-list li, .import-preview tbody tr').last().scrollIntoViewIfNeeded();
  await shot(page, 'oscuro-grande-2');
  await dialog.getByRole('button', { name: 'Volver' }).click();
  await shot(page, 'oscuro-grande-3');
  expect(await over()).toBe(0);
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await dialog.getByRole('button', { name: 'Añadir 1 operación' }).click();
  await expect(dialog.locator('.import-done')).toBeVisible();
  await shot(page, 'oscuro-grande-4');
  await dialog.getByRole('button', { name: 'Cerrar' }).last().click();
  await expect(page.locator('main').getByText('NVDA').first()).toBeVisible();
  await shot(page, 'oscuro-grande-5-registro');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('importar: el cambio de ISIN y los derechos vendidos no impiden añadir lo demás, y los dos valores se unen a mano (493 y 494)', async ({ page }) => {
  const { s, dialog, load, add } = await start(page);
  const row = (date: string, name: string, isin: string, n: number, price: number, order = true) =>
    `${date},10:00,${name},${isin},EAM,XAMS,${n},${price}.00,EUR,${-n * price}.00,EUR,${-n * price}.00,,,${order ? '-2.00' : ''},${-n * price - (order ? 2 : 0)}.00,${order ? 'a1b2c3d4-e5f6-7890-abcd-111111111111' : ''},`;
  await load(['Fecha,Hora,Producto,ISIN,Bolsa de referencia,Centro de ejecución,Número,Precio,,Valor local,,Valor EUR,Tipo de cambio,Comisión AutoFX,Costes de transacción y/o externos EUR,Total EUR,ID Orden,',
    row('17-03-2025', 'SHELL PLC', 'GB00BP6MXD84', -4, 31), row('16-01-2025', 'IBERDROLA RTS', 'ES06445809V5', -100, 1), row('08-01-2025', 'IBERDROLA RTS', 'ES06445809V5', 100, 0, false),
    row('31-01-2022', 'SHELL PLC', 'GB00BP6MXD84', 10, 25, false), row('31-01-2022', 'ROYAL DUTCH SHELL', 'GB00B03MLX29', -10, 25, false), row('10-02-2021', 'ROYAL DUTCH SHELL', 'GB00B03MLX29', 10, 15)].join('\n'));
  const issue = dialog.locator('.error-box').last(), submit = dialog.getByRole('button', { name: 'Añadir 2 operaciones' });
  // El aviso nombra el valor como la lista; los derechos no salen en él.
  await expect(issue).toContainText('SHELL PLC · GB00BP6MXD84');
  await expect(issue).not.toContainText('IBERDROLA');
  await expect(dialog.getByText('Venta de derechos recibidos gratis').first()).toBeAttached();
  await expect(submit).toBeDisabled();
  await dialog.locator('.import-instruments summary').click();
  await dialog.locator('.import-instrument', { has: page.locator('legend', { hasText: 'SHELL PLC' }) }).locator('select').first().selectOption('file:GB00B03MLX29');
  await expect(submit).toBeEnabled();
  await expect(dialog.getByText('Cambio de ISIN', { exact: false }).first()).toBeAttached();
  await add(2);
  expect(s.ops.map((o) => (o as unknown as { ticker: string }).ticker)).toEqual(['GB00B03MLX29', 'GB00B03MLX29']);
});

import { expect, test, type Page } from '@playwright/test';
import { mockServer } from './mockServer';

type Sent = { operations: Record<string, unknown>[]; instruments: { ticker: string; currency: string }[] };
/** Abre el diálogo contra un servidor simulado que da 1 € = 1,0885 $ todos los días y guarda lo que se le envía. */
async function open(page: Page) {
  const s = await mockServer(page), sent: Sent[] = [];
  s.intercept = async (route, path) => {
    if (path === '/api/market/fx/days') {
      const dates = new URL(route.request().url()).searchParams.get('dates')!.split(',');
      await route.fulfill({ json: Object.fromEntries(dates.map((d) => [d, 1.0885])) });
    } else if (path === '/api/portfolio/import') {
      const body = route.request().postDataJSON() as Sent;
      sent.push(body);
      for (const o of body.operations) s.ops.push({ ...o, id: s.ops.length + 1, version: 0 } as never);
      await route.fulfill({ json: { imported: body.operations.length, skipped: 0, savedTo: 7 } });
    } else return false;
    return true;
  };
  await page.goto('/cartera/registro');
  await page.getByRole('button', { name: 'Importar operaciones' }).click();
  const dialog = page.getByRole('dialog', { name: 'Importar operaciones' });
  const load = (csv: string) => dialog.locator('#cartera-file').setInputFiles({ name: 'extracto.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  const step = dialog.locator('[aria-current="step"]');
  return { dialog, load, sent, step, rows: dialog.locator('.import-list li, .import-preview tbody tr') };
}
/** Con operaciones, el botón está en el menú del Registro. */
const again = async (page: Page) => {
  await page.getByRole('button', { name: 'Más opciones' }).click();
  await page.getByRole('menuitem', { name: 'Importar operaciones' }).click();
};
const shot = async (page: Page, name: string) => { if (process.env.PT_OUT) await page.screenshot({ path: `${process.env.PT_OUT}${name}-${page.viewportSize()!.width}.png` }); };

const DEGIRO = `Fecha,Hora,Producto,ISIN,Bolsa de referencia,Centro de ejecución,Número,Precio,,Valor local,,Valor EUR,Tipo de cambio,Comisión AutoFX,Costes de transacción y/o externos EUR,Total EUR,ID Orden,
10-06-2024,00:00,NVIDIA CORP,US67066G1040,NDQ,,100,"120,8880",USD,"-12088,80",USD,"-11224,51","1,0770","0,00",,"-11224,51",,
10-06-2024,00:00,NVIDIA CORP,US67066G1040,NDQ,,-10,"1208,8800",USD,"12088,80",USD,"11224,51","1,0770","0,00",,"11224,51",,
05-01-2023,15:30,NVIDIA CORP,US67066G1040,NDQ,XNAS,10,"142,6500",USD,"-1426,50",USD,"-1345,75","1,0600","-3,36","-2,00","-1351,11",,a1b2c3d4`;
const T212 = `Action,Time,ISIN,Ticker,Name,No. of shares,Price / share,Currency (Price / share),Exchange rate,Result,Currency (Result),Total,Currency (Total),Withholding tax,Currency (Withholding tax),Notes,ID,Currency conversion fee,Currency (Currency conversion fee)
Market buy,2025-03-18 14:30:03.613,US0378331005,AAPL,"Apple",10,213.49,USD,1.0885,,"EUR",1964.30,"EUR",,,,E1,2.94,EUR
Dividend (Ordinary),2025-05-15 12:05:25,US0378331005,AAPL,"Apple",10,0.221,USD,Not available,,,2.03,"EUR",0.39,USD,,,,`;
const HISTORY = `Summary,Data,Base Currency,EUR
Transaction History,Header,Date,Account,Description,Transaction Type,Symbol,Quantity,Price,Price Currency,Gross Amount ,Commission,Net Amount
Transaction History,Data,2025-05-14,U***1,APPLE INC,Sell,AAPL,-5.0,228.5,USD,1049.1,-0.92,1048.18
Transaction History,Data,2025-03-14,U***1,APPLE INC,Buy,AAPL,10.0,213.49,USD,-1961.33,-0.92,-1962.25
Transaction History,Data,2025-03-13,U***1,Electronic Fund Transfer,Deposit,-,-,-,-,5000.0,-,5000.0`;
const ACCOUNT = `Fecha,Hora,Fecha valor,Producto,ISIN,Descripción,Tipo,Variación,,Saldo,,ID Orden
12-01-2024,07:31,11-01-2024,ALPHA SEMICON ADR,XX0000000001,Dividendo,,USD,2.42,USD,2.42,
12-01-2024,07:31,11-01-2024,ALPHA SEMICON ADR,XX0000000001,Retención del dividendo,,USD,-0.51,USD,1.91,`;
const XTB = `Position,Symbol,Type,Volume,Open time,Open price,Close time,Close price,Purchase value,Sale value,Commission,Swap,Gross P/L
100,SAN.ES,BUY,10,2025-03-14 10:00:00,5.10,2025-03-20 10:00:00,6.10,51.00,61.00,0,0,10.00`;
const OPTIONS = `Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis,Realized P/L,MTM P/L,Code
Trades,Data,Order,Stocks,USD,AAPL,"2025-03-14, 15:30:00",10,213.49,213,-2134.9,-1,2135.9,0,-4.9,O
Trades,Data,Order,Equity and Index Options,USD,AAPL 20JUN25 200 C,"2025-04-14, 10:20:00",1,5.5,5.4,-550,-0.65,550.65,0,-10,O`;

for (const [name, csv, expected, currency] of [
  ['trading212', T212, [{ type: 'buy', shares: 10, price: 213.49, amountEur: 1964.3, fees: 3.2, fxRate: 1.0885 }, { type: 'dividend', amountEur: 2.39, withholdingForeign: 0.36 }], 'USD'],
  ['ibkr-historial', HISTORY, [{ type: 'sell', shares: 5, price: 228.5, amountEur: 1048.18 }, { type: 'buy', shares: 10, price: 213.49, amountEur: 1962.25 }], 'USD'],
  ['degiro-cuenta', ACCOUNT, [{ type: 'dividend', amountEur: 2.22, withholdingForeign: 0.47, date: '2024-01-12' }], 'USD'],
  ['xtb-cerradas', XTB, [{ type: 'buy', shares: 10, price: 5.1, amountEur: 51, date: '2025-03-14' }, { type: 'sell', shares: 10, price: 6.1, amountEur: 61, date: '2025-03-20' }], 'EUR'],
] as const) {
  test(`importar, formato conocido: ${name} entra de una vez, y repetido se reconoce (241, 243, 244, 246 y 247)`, async ({ page }) => {
    const { dialog, load, sent, step } = await open(page);
    await load(csv);
    await expect(step).toHaveText('3. Vista previa');
    await expect(dialog.getByText(`${expected.length} ${expected.length === 1 ? 'correcta' : 'correctas'}`)).toBeVisible();
    await shot(page, name);
    await dialog.getByRole('button', { name: /^Añadir \d+ operaci/ }).click();
    await expect(dialog.locator('.import-done')).toBeVisible();
    expect(sent[0]!.operations).toMatchObject([...expected]);
    expect(sent[0]!.instruments[0]!.currency).toBe(currency);
    // El mes siguiente, el mismo archivo con lo mismo dentro.
    await dialog.getByRole('button', { name: 'Cerrar' }).last().click();
    await again(page);
    await load(csv);
    await expect(step).toHaveText('3. Vista previa');
    await expect(dialog.getByText(/posibles? duplicadas?/).first()).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Añadir', exact: true })).toBeDisabled();
  });
}

test('importar DEGIRO: un split no entra como venta y compra; marcado, entra con su ratio (242)', async ({ page }) => {
  const { dialog, load, sent } = await open(page);
  await load(DEGIRO);
  await expect(dialog.getByText('1 correcta · 2 con errores')).toBeVisible();
  await expect(dialog.getByText(/Parece un split de 10 por 1/)).toBeVisible();
  await shot(page, 'degiro-split');
  await expect(dialog.getByRole('checkbox', { name: 'Añadir fila 3' })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'Añadir fila 2' }).check();
  await dialog.getByRole('button', { name: 'Añadir 2 operaciones' }).click();
  await expect(dialog.locator('.import-done')).toBeVisible();
  expect(sent[0]!.operations).toMatchObject([{ type: 'split', splitRatio: 10, amountEur: 0 }, { type: 'buy', shares: 10, amountEur: 1351.11, fees: 5.68 }]);
});

test('importar IBKR: una opción no entra cien veces menor (245)', async ({ page }) => {
  const { dialog, load } = await open(page);
  await load(OPTIONS);
  await expect(dialog.getByText('1 correcta · 1 con errores')).toBeVisible();
  await expect(dialog.getByText('Opciones, futuros y CFD no se importan.')).toBeVisible();
  await shot(page, 'ibkr-opcion');
});

test('importar, formato conocido: las columnas se pueden cambiar a mano, se recuerda y se vuelve al formato', async ({ page }) => {
  const { dialog, load, step } = await open(page);
  await load(DEGIRO);
  await expect(step).toHaveText('3. Vista previa');
  await dialog.getByRole('button', { name: 'Volver' }).click();
  await expect(dialog.getByText('Formato: DEGIRO, transacciones')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Ver vista previa' })).toBeEnabled();
  await dialog.getByText('columnas reconocidas').click();
  await dialog.locator('#column-notes').selectOption({ label: '5. Bolsa de referencia' });
  await expect(dialog.getByText('Formato: DEGIRO, transacciones')).toHaveCount(0);
  await shot(page, 'a-mano');
  // El camino general también ve el split.
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await expect(dialog.getByText(/Parece un split de 10 por 1/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Añadir 1 operación' }).click();
  await expect(dialog.locator('.import-done')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cerrar' }).last().click();
  await again(page);
  await load(DEGIRO);
  await expect(step).toHaveText('2. Columnas');
  await expect(dialog.getByText('Formato de la última vez')).toBeVisible();
  await dialog.getByRole('button', { name: 'Usar el formato de DEGIRO, transacciones' }).click();
  await expect(dialog.getByText('Formato: DEGIRO, transacciones')).toBeVisible();
});

test('importar: un formato guardado antes de haber formatos conocidos no se usa con ellos', async ({ page }) => {
  const header = DEGIRO.split('\n')[0]!.split(',').map((h) => h.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[_\s.-]+/g, ' '));
  await page.addInitScript(([key, value]) => { localStorage.setItem(key!, value!); }, [`portfolio-import-v1:${JSON.stringify(header)}`, JSON.stringify({ columns: { date: 0, isin: 3, shares: 6, price: 7 }, defaultCurrency: 'EUR', defaultType: 'buy', defaultBroker: 'DEGIRO' })]);
  const { dialog, load, rows } = await open(page);
  await load(DEGIRO);
  await expect(dialog.getByText('1 correcta · 2 con errores')).toBeVisible();
  // El bróker recordado sí.
  await rows.last().getByText('Ver detalle').click();
  await expect(rows.last()).toContainText('Divisa: USD');
});

test('importar: MyInvestor solo pregunta si son compras o ventas', async ({ page }) => {
  const { dialog, load, step } = await open(page);
  await load('Fecha de la orden;ISIN;Importe estimado;Nº de participaciones;Estado\n06/07/2025;FR0000447823;1325 EUR;9,139;Finalizada\n08/06/2025;IE00B03HCZ61;500 EUR;10,52;Rechazada');
  await expect(step).toHaveText('2. Columnas');
  await expect(dialog.locator('ul.error-box li')).toHaveText(['Indica si son compras o ventas.']);
  await shot(page, 'myinvestor');
  await dialog.getByLabel('Todas las filas son…').selectOption('buy');
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await expect(dialog.getByText('1 correcta · 1 omitida')).toBeVisible();
});

test('importar sin formato conocido: la divisa se contesta con una columna (243), y la fecha asignada a mano se vuelve a leer (251)', async ({ page }) => {
  const { dialog, load, rows } = await open(page);
  await load('Fecha,Tipo,ISIN,Cantidad,Precio,Divisa liquidación,Divisa original\n14/03/2025,Compra,US0378331005,10,100,EUR,USD\n15/03/2025,Compra,IE00BK5BQT80,10,100,EUR,EUR');
  const asked = dialog.getByLabel('Los precios están en…');
  await shot(page, 'pregunta-divisa');
  await asked.selectOption({ label: 'La de la columna 7, «Divisa original»' });
  await expect(asked).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await expect(dialog.getByText('2 correctas')).toBeVisible();
  await expect(rows.first()).toContainText('918,70 €');
  await dialog.getByRole('button', { name: 'Volver' }).click();
  // Dos fechas: hay que elegir, y 03/14 dice que la elegida va en mes/día.
  await load('Settle date,Trade day,Tipo,Ticker,Cantidad,Precio\n2025-03-14,03/04/2025,Compra,SAN,10,5\n2025-03-14,03/14/2025,Compra,SAN,10,5');
  await dialog.locator('#column-date').selectOption({ label: '2. Trade day' });
  await expect(dialog.locator('#import-dates')).toHaveValue('mdy');
});

test('importar: archivos que no valen, y el tope de filas', async ({ page }) => {
  const { dialog, load } = await open(page), file = dialog.locator('#cartera-file');
  const head = 'Fecha;Ticker;Tipo;Cantidad;Precio\n';
  const send = (name: string, buffer: Buffer) => file.setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
  await send('ops.pdf', Buffer.from('x'));
  await expect(dialog.getByRole('alert')).toContainText('Usa un archivo .xlsx, .csv o .tsv');
  await send('ops.xlsx', Buffer.from('esto no es un Excel'));
  await expect(dialog.getByRole('alert')).toContainText('no es un Excel .xlsx válido');
  await send('ops.xlsx', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]));
  await expect(dialog.getByRole('alert')).toContainText('contraseña');
  await send('ops.csv', Buffer.from('\n;;\n'));
  await expect(dialog.getByRole('alert')).toContainText('vacío');
  await load(`${head}"14/03/2025;SAN`);
  await expect(dialog.getByRole('alert')).toContainText('sin cerrar');
  await load(head + '14/03/2025;SAN;Compra;1;5\n'.repeat(20_100));
  await expect(dialog.getByRole('alert')).toContainText('hasta 20.000 operaciones');
  // Tras un error, el siguiente archivo entra.
  await load(`${head}14/03/2025;SAN;Compra;1;5`);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Ver vista previa' })).toBeEnabled();
});

test('importar: el resultado dice dónde queda la copia para deshacerlo', async ({ page }) => {
  const { dialog, load } = await open(page);
  await load(XTB);
  await dialog.getByRole('button', { name: 'Añadir 2 operaciones' }).click();
  await expect(dialog.getByText('Se ha guardado una copia de la cartera anterior en Ajustes → Copias.')).toBeVisible();
});

test('importar, formato conocido: pone el bróker sin perder los duplicados, y se puede vaciar (R6-B)', async ({ page }) => {
  const { dialog, load, sent } = await open(page);
  const add = async () => {
    await dialog.getByRole('button', { name: /^Añadir \d+ operaci/ }).click();
    await expect(dialog.locator('.import-done')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cerrar' }).last().click();
    await again(page);
    await load(T212);
  };
  const broker = dialog.locator('#import-broker');
  await load(T212);
  await dialog.getByRole('button', { name: 'Volver' }).click();
  await expect(broker).toHaveValue('Trading 212');
  // Apuntado antes con otro nombre: sigue siendo la misma operación.
  await broker.fill('T212');
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await add();
  expect(sent[0]!.operations).toMatchObject([{ broker: 'T212' }, { broker: 'T212' }]);
  await dialog.getByRole('button', { name: 'Volver' }).click();
  await broker.fill('');
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await expect(dialog.getByRole('button', { name: 'Añadir', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Volver' }).click();
  await broker.fill('Trading 212');
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await expect(dialog.getByText(/posibles? duplicadas?/).first()).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Añadir', exact: true })).toBeDisabled();
});

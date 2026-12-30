import { expect, test, type Page } from '@playwright/test';
import writeXlsxFile from 'write-excel-file/node';

test('importar una lista: un número con dos lecturas no se importa hasta elegir el separador', async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo');
  await page.getByRole('button', { name: 'Ajustes' }).first().click();
  await page.getByRole('button', { name: 'Copias y Excel' }).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Importar desde Excel o CSV' }).click()]);
  await chooser.setFiles({ name: 'lista.csv', mimeType: 'text/csv', buffer: Buffer.from('Ticker;Compra 1;Hasta\nITX.MC;3.985;03/04/2027\nSAN.MC;5;31/02/2027') });

  await expect(page.getByText('«3.985» puede ser un número con decimales')).toBeVisible();
  await expect(page.getByText('la fecha «31/02/2027» no es válida')).toBeVisible();
  const submit = page.getByRole('button', { name: 'Importar 2' });
  await expect(submit).toBeDisabled();
  await page.getByLabel('Separador decimal').selectOption('dot');
  await expect(page.getByText('3,985 €')).toBeVisible();
  await expect(submit).toBeEnabled();
});

test('importar operaciones: se marca el paso en el que se está y lo que falla sale primero', async ({ page, isMobile }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo/cartera/registro');
  await page.getByRole('button', { name: 'Más opciones' }).click();
  await page.getByRole('menuitem', { name: 'Importar operaciones' }).click();
  const dialog = page.getByRole('dialog', { name: 'Importar operaciones' });
  const step = dialog.locator('[aria-current="step"]');
  await expect(step).toHaveText('1. Archivo');
  await dialog.locator('#cartera-file').setInputFiles({
    name: 'ops.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Fecha;Tipo;Ticker;Cantidad;Precio\n28/03/2026;Compra;SAN;10;5\n31/02/2026;Compra;SAN;10;5'),
  });
  await expect(step).toHaveText('2. Columnas');
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await expect(step).toHaveText('3. Vista previa');
  await expect(dialog.locator(isMobile ? '.import-list li' : 'tbody tr').first()).toContainText('no existe');
  // La fila con error no se añade; la buena, sin tener que apartar nada.
  await expect(dialog.getByRole('status').filter({ hasText: '1 correcta · 1 con errores' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Añadir 1 operación' }).click();
  // El resultado también cuenta la fila con error.
  await expect(page.getByText('Añadida 1 operación. 1 fila omitida.')).toBeVisible();
});

test('importar operaciones desde Excel: la fecha de ejemplo sale como las de la app', async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo/cartera/registro');
  await page.getByRole('button', { name: 'Más opciones' }).click();
  await page.getByRole('menuitem', { name: 'Importar operaciones' }).click();
  const dialog = page.getByRole('dialog', { name: 'Importar operaciones' });
  const buffer = await writeXlsxFile([
    [{ value: 'Fecha' }, { value: 'Tipo' }, { value: 'Ticker' }],
    [{ value: new Date('2026-03-28T00:00:00Z'), type: Date, format: 'dd/mm/yyyy' }, { value: 'Compra' }, { value: 'SAN' }],
  ] as never).toBuffer();
  await dialog.locator('#cartera-file').setInputFiles({ name: 'ops.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer });
  await dialog.getByText('columnas reconocidas').click();
  await expect(dialog.locator('#column-date + .field__help')).toHaveText('Ej.: 28/03/26');
});

test('importar operaciones: la columna de tipo se usa aunque se titule de otra forma, y si no la hay, un dividendo da error', async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo/cartera/registro');
  await page.getByRole('button', { name: 'Más opciones' }).click();
  await page.getByRole('menuitem', { name: 'Importar operaciones' }).click();
  const dialog = page.getByRole('dialog', { name: 'Importar operaciones' });
  const load = (rows: string) => dialog.locator('#cartera-file').setInputFiles({ name: 'ops.csv', mimeType: 'text/csv', buffer: Buffer.from(rows) });
  await load('Fecha;Ticker;Clase;Cantidad;Precio;Importe EUR\n28/03/2025;SAN;Compra;10;5;-50\n29/03/2025;SAN;Dividendo;10;0,5;5');
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await expect(dialog.getByText(/^Dividendo( ·|$)/).filter({ visible: true }).first()).toBeVisible();
  await expect(dialog.getByText('2 correctas')).toBeVisible();
  await dialog.getByRole('button', { name: 'Volver' }).click();
  await load('Fecha;Ticker;Detalle;Cantidad;Precio;Importe EUR\n28/03/2025;SAN;;10;5;-50\n29/03/2025;SAN;Dividendo SAN;10;0,5;5');
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await expect(dialog.getByText('«Dividendo SAN» no parece una compra ni una venta')).toBeVisible();
});

test('importar una lista: cada dato bajo su título', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo');
  await page.getByRole('button', { name: 'Ajustes' }).first().click();
  await page.getByRole('button', { name: 'Copias y Excel' }).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Importar desde Excel o CSV' }).click()]);
  await chooser.setFiles({ name: 'lista.csv', mimeType: 'text/csv', buffer: Buffer.from('Ticker;Compra 1;Objetivo\nITX.MC;50,5;70') });
  const preview = page.locator('.import-preview');
  await expect(preview.getByText('50,50 €')).toBeVisible();
  const ends = (cells: string) => preview.locator(cells).evaluateAll((all) => all.map((cell) => {
    const text = document.createRange();
    text.selectNodeContents(cell);
    return Math.round(text.getBoundingClientRect().right);
  }));
  expect(await ends('tbody td.al-right')).toEqual(await ends('thead th.al-right'));
});

test('importar una lista: el importe y las órdenes que trae el Excel se ven sin desplazar la tabla', async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo');
  await page.getByRole('button', { name: 'Ajustes' }).first().click();
  await page.getByRole('button', { name: 'Copias y Excel' }).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Importar desde Excel o CSV' }).click()]);
  await chooser.setFiles({ name: 'lista.csv', mimeType: 'text/csv', buffer: Buffer.from(
    'Ticker;Bolsa;Divisa;Compra 1;Venta 1;Objetivo;Importe a invertir (por defecto 1500);Importe fijado;Acciones;Orden;Precio orden;Hasta\nITX.MC;BME;EUR;50,5;60;70;5000;No;99;–;49,8;15/01/2027') });
  const preview = page.locator('.import-preview');
  for (const text of ['Invertir 5.000', 'Orden de compra a 49,80 € hasta 15/01/27']) await expect(preview.getByText(text)).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('«Acciones» se calcula y no se importa')).toBeVisible();
});

test('importar operaciones: un fondo con «Dividendo» en el nombre entra, y la fila apartada por su texto se puede marcar', async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo/cartera/registro');
  await page.getByRole('button', { name: 'Más opciones' }).click();
  await page.getByRole('menuitem', { name: 'Importar operaciones' }).click();
  const dialog = page.getByRole('dialog', { name: 'Importar operaciones' });
  await dialog.locator('#cartera-file').setInputFiles({ name: 'ops.csv', mimeType: 'text/csv', buffer: Buffer.from(
    'Fecha;ISIN;Denominación;Cantidad;Precio;Importe EUR;Notas\n14/03/2025;ES0138534054;SANTANDER DIVIDENDO EUROPA FI;10;5;-50;sin comisión\n14/04/2025;ES0138534054;SANTANDER DIVIDENDO EUROPA FI;-2;5;10;compra\n15/04/2025;ES0138534054;SANTANDER DIVIDENDO EUROPA FI;4;5;-20;compra') });
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await expect(dialog.getByText('2 correctas · 1 con errores')).toBeVisible();
  await expect(dialog.getByText('«compra» no cuadra con «Venta». Márcala si lo es, o elige «Notas» como tipo de operación.')).toBeVisible();
  const row = dialog.getByRole('checkbox', { name: 'Añadir fila 3' });
  await row.check();
  await expect(dialog.getByRole('button', { name: 'Añadir 3 operaciones' })).toBeEnabled();
  await row.uncheck();
  await expect(dialog.getByRole('button', { name: 'Añadir 2 operaciones' })).toBeEnabled();
});

/** Abre «Importar operaciones» en la demo y carga archivos por su contenido. */
async function openImport(page: Page) {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo/cartera/registro');
  const open = async () => {
    await page.getByRole('button', { name: 'Más opciones' }).click();
    await page.getByRole('menuitem', { name: 'Importar operaciones' }).click();
  };
  await open();
  const dialog = page.getByRole('dialog', { name: 'Importar operaciones' });
  const load = (rows: string) => dialog.locator('#cartera-file').setInputFiles({ name: 'ops.csv', mimeType: 'text/csv', buffer: Buffer.from(rows) });
  return { dialog, load, open };
}

test('importar operaciones: «todas son compra» no se recuerda, y una venta queda en duda (184)', async ({ page }) => {
  const { dialog, load, open } = await openImport(page);
  const head = 'Fecha;Ticker;Títulos;Precio;Importe EUR\n';
  const type = dialog.getByLabel('Todas las filas son…');
  await load(`${head}14/03/2025;ZZZ;10;5;-50\n15/03/2025;ZZZ;20;5;-100`);
  await type.selectOption('buy');
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await dialog.getByRole('button', { name: 'Añadir 2 operaciones' }).click();
  await dialog.getByRole('button', { name: 'Cerrar' }).last().click();
  // El formato que ya guardó una versión anterior llevaba el tipo.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('portfolio-import-v1:'))!;
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), defaultType: 'buy' }));
  });
  await open();
  await load(`${head}14/04/2025;ZZZ;-10;6;60`);
  await expect(dialog.getByText('Formato de la última vez')).toBeVisible();
  await expect(type).toHaveValue('');
  await expect(dialog.getByRole('button', { name: 'Ver vista previa' })).toBeDisabled();
  await type.selectOption('buy');
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await expect(dialog.getByText('La cantidad y el importe tienen el signo de una venta. Márcala si es una compra.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Añadir', exact: true })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'Añadir fila 2' }).check();
  await expect(dialog.getByRole('button', { name: 'Añadir 1 operación' })).toBeEnabled();
});

test('importar operaciones: una orden rechazada queda sin marcar, y se puede añadir (186)', async ({ page }) => {
  const { dialog, load } = await openImport(page);
  await load('Fecha;ISIN;Tipo;Participaciones;Importe EUR;Estado\n14/03/2025;IE00B03HCZ61;Compra;10,52;500;Finalizada\n15/03/2025;IE00B03HCZ61;Compra;10,41;500;Rechazada\n16/03/2025;IE00B03HCZ61;Compra;10,33;500;En curso');
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await expect(dialog.getByText('1 correcta · 2 con errores')).toBeVisible();
  await expect(dialog.getByText('«Rechazada» en «Estado» no parece una orden ejecutada. Márcala si lo es.')).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: 'Añadir fila 2' })).toBeChecked();
  const rejected = dialog.getByRole('checkbox', { name: 'Añadir fila 3' });
  await expect(rejected).not.toBeChecked();
  await rejected.check();
  await expect(dialog.getByRole('button', { name: 'Añadir 2 operaciones' })).toBeEnabled();
});

test('importar operaciones: la divisa del archivo no se pierde, y si algo apunta a otra se pregunta (213)', async ({ page }) => {
  const { dialog, load } = await openImport(page);
  const preview = dialog.getByRole('button', { name: 'Ver vista previa' });
  await load('Fecha;Ticker;Tipo;Títulos;Precio;Cambio;Moneda valor\n14/03/2025;ZZZ;Compra;10;108,85;1,0885;USD');
  await preview.click();
  await expect(dialog.getByText('1 correcta')).toBeVisible();
  await expect(dialog.getByText('1000,00 €').or(dialog.getByText('1.000,00 €')).filter({ visible: true }).first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Volver' }).click();
  // Sin columna: el símbolo del precio, y la demo no tiene el cambio de la libra.
  await load('Fecha;Ticker;Tipo;Títulos;Precio\n14/03/2025;ZZZ;Compra;10;£213,49');
  await preview.click();
  await expect(dialog.getByText('Falta el cambio a euros de ese día.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Volver' }).click();
  // Un valor de EE. UU. y nada que diga la divisa.
  await load('Fecha;ISIN;Tipo;Títulos;Precio\n14/03/2025;US9999999991;Compra;10;200');
  await expect(preview).toBeDisabled();
  await dialog.getByLabel('Los precios están en…').selectOption('EUR');
  await preview.click();
  await expect(dialog.getByText('1 correcta')).toBeVisible();
  await dialog.getByRole('button', { name: 'Volver' }).click();
  // El archivo corriente en euros entra sin preguntar nada.
  await load('Fecha;ISIN;Tipo;Títulos;Precio\n14/03/2025;ES0113900J37;Compra;10;5');
  await expect(dialog.getByLabel('Los precios están en…')).toHaveCount(0);
  await expect(preview).toBeEnabled();
});

test('importar operaciones: la duda enseña con qué entraría, y las iguales se marcan de una vez (215 y 221)', async ({ page, isMobile }) => {
  const { dialog, load } = await openImport(page);
  await load('Fecha;Ticker;Concepto;Títulos;Precio;Importe EUR;Estado\n14/03/2025;ZZZ;COMPRA VALORES;100;5;500;Ejecutada\n15/03/2025;ZZZ;VENTA VALORES;30;6;180;En estudio\n16/03/2025;ZZZ;VENTA VALORES;20;6;120;En estudio');
  await dialog.getByLabel('Todas las filas son…').selectOption('buy');
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await expect(dialog.getByText('1 correcta · 2 con errores')).toBeVisible();
  const row = dialog.locator(isMobile ? '.import-list li' : 'tbody tr').first();
  for (const text of ['Venta', '30', '180,00 €']) await expect(row).toContainText(text);
  await dialog.getByLabel(/^Marcar las 2 filas con el mismo aviso/).check();
  await expect(dialog.getByRole('checkbox', { name: 'Añadir fila 3' })).toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Añadir 3 operaciones' })).toBeEnabled();
});

test('importar operaciones: una duda que además es duplicada se puede marcar, sola o con todas las coincidencias (222 y 319)', async ({ page }) => {
  const { dialog, load } = await openImport(page);
  await load('Fecha;Ticker;Tipo;Títulos;Precio;Estado\n14/03/2025;ZZZ;Compra;10;5;Ejecutada\n14/03/2025;ZZZ;Compra;10;5;En estudio');
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  const doubt = dialog.getByRole('checkbox', { name: 'Añadir fila 3' });
  await expect(dialog.getByText('Posible duplicada', { exact: true })).toBeVisible();
  await doubt.check();
  await expect(dialog.getByRole('button', { name: 'Añadir 2 operaciones' })).toBeEnabled();
  await doubt.uncheck();
  await expect(dialog.getByRole('button', { name: 'Añadir 1 operación' })).toBeEnabled();
  await dialog.getByLabel(/Añadir también las coincidencias/).check();
  await doubt.check();
  await expect(doubt).toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Añadir 2 operaciones' })).toBeEnabled();
});

test('importar operaciones: el cambio que no trae el archivo es el de ese día, y si falla se reintenta', async ({ page }) => {
  // La demo contesta sin servidor. Se le hace fallar la primera vez, para probar el reintento.
  await page.addInitScript(() => {
    const native = Object.fromEntries;
    let failures = 1;
    Object.fromEntries = ((entries: Iterable<readonly [PropertyKey, unknown]>) => {
      const list = [...entries];
      if (failures > 0 && list[0]?.[0] === '2025-03-14') { failures--; throw new Error('Sin conexión'); }
      return native(list);
    }) as typeof Object.fromEntries;
  });
  const { dialog, load } = await openImport(page);
  await load('"Date","Action","Symbol","Quantity","Price"\n"03/14/2025","Buy","ZZZ","10","$213.49"');
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await expect(dialog.getByText('Falta el cambio a euros de ese día.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Añadir', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Reintentar' }).click();
  await expect(dialog.getByText('1 correcta')).toBeVisible();
  await dialog.getByText('Ver detalle').click();
  await expect(dialog.getByText(/Cambio por 1 €: 1,\d+ \(el de ese día\)/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Añadir 1 operación' })).toBeEnabled();
});

test('importar operaciones: si solo habla el signo del importe, se pregunta qué es', async ({ page, isMobile }) => {
  const { dialog, load } = await openImport(page);
  const preview = dialog.getByRole('button', { name: 'Ver vista previa' }), asked = dialog.getByLabel('Un importe negativo es…');
  const head = 'Fecha;Ticker;Títulos;Precio;Importe EUR\n';
  await load(`${head}14/03/2025;ZZZ;10;5;50\n15/03/2025;ZZZ;5;6;-30`);
  await expect(preview).toBeDisabled();
  await asked.selectOption('sell');
  await preview.click();
  const rows = dialog.locator(isMobile ? '.import-list li' : 'tbody tr');
  await expect(rows.nth(0)).toContainText('Compra');
  await expect(rows.nth(1)).toContainText('Venta');
  await dialog.getByRole('button', { name: 'Volver' }).click();
  await load(`${head}14/03/2025;ZZZ;10;5;-50\n15/03/2025;ZZZ;-5;6;30`);
  await expect(asked).toHaveCount(0);
  await expect(preview).toBeEnabled();
});

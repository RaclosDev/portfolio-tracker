import { expect, test } from '@playwright/test';
import { mockServer, SETTINGS } from './mockServer';

/* Servidor caído al abrir, un corte breve y un doble clic que atravesaba el diálogo. */
const market = (path: string) => path.startsWith('/api/') && !path.startsWith('/api/auth');

test('con el servidor caído el error no parpadea y, al volver, vuelve todo sin recargar', async ({ page }) => {
  const server = await mockServer(page);
  server.intercept = async (route, path) => {
    if (!market(path)) return false;
    await route.fulfill({ status: 500, json: {} });
    return true;
  };
  await page.goto('/lista/1');
  const retry = page.getByRole('button', { name: 'Reintentar' });
  await expect(retry).toBeVisible({ timeout: 10_000 });
  // Durante los reintentos el aviso sigue en su sitio: no se cambia por el esqueleto de carga.
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(500);
    expect(await retry.isVisible()).toBe(true);
  }
  server.intercept = undefined;
  await retry.click();
  await expect(retry).toBeHidden();
  await expect(page.locator('.topbar').getByRole('button', { name: /Mi lista/ })).toBeVisible({ timeout: 15_000 });
});

test('un corte breve con la lista ya cargada no mueve nada', async ({ page }) => {
  const server = await mockServer(page);
  await page.goto('/lista/1');
  const add = page.getByRole('button', { name: 'Añadir el primer valor' });
  const before = (await add.boundingBox())!.y;
  let failed = 0;
  server.intercept = async (route, path) => {
    if (!path.endsWith('/watchlist')) return false;
    failed++;
    await route.fulfill({ status: 502, json: {} });
    return true;
  };
  await expect.poll(() => failed, { timeout: 20_000 }).toBeGreaterThan(2);
  await expect(page.getByText('No se pudo cargar la lista')).toHaveCount(0);
  expect((await add.boundingBox())!.y).toBe(before);
});

test('el segundo clic de un doble clic en «Crear lista» no abre lo que hay debajo', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'el doble clic es del ratón');
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo/lista/1');
  await expect(page.locator('tr.row').first()).toBeVisible();
  await page.getByRole('button', { name: 'Otras listas' }).click();
  await page.getByRole('menuitem', { name: 'Nueva lista…' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('Prueba');
  await page.getByRole('button', { name: 'Crear lista' }).dblclick();
  await expect(page).not.toHaveURL(/lista\/1$/);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('en el calendario se llega a una fecha antigua por años y meses', async ({ page, isMobile }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo/cartera');
  if (isMobile) await page.locator('.bottombar').getByRole('button', { name: 'Añadir' }).click();
  else await page.getByRole('button', { name: 'Añadir operación' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Nueva operación' });
  await dialog.locator('.date-field').first().click();
  const pop = page.locator('.date-pop:popover-open');
  await pop.locator('.date-pop__title').click();
  await pop.locator('.date-pop__title').click();
  await pop.getByRole('button', { name: 'Años anteriores' }).click();
  await pop.getByRole('button', { name: '2015', exact: true }).click();
  await pop.getByRole('button', { name: 'dic', exact: true }).click();
  await pop.getByRole('button', { name: '1 de diciembre de 2015', exact: true }).click();
  await expect(dialog.locator('.date-field').first()).toContainText('01/12/2015');
});

test('al añadir un valor se va a su fila', async ({ page, isMobile }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo/lista/2');
  await expect(page.locator('tr.row').first()).toBeVisible();
  if (isMobile) await page.locator('.bottombar').getByRole('button', { name: 'Añadir' }).click();
  else await page.getByRole('button', { name: 'Añadir valor' }).click();
  const dialog = page.getByRole('dialog', { name: 'Añadir valor' });
  await dialog.getByRole('combobox').fill('telef');
  await dialog.getByRole('option').first().click();
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.locator('tr.row').filter({ hasText: 'Telefónica' })).toBeInViewport();
});

test('si falla crear una lista, el nombre sigue ahí con el error debajo', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'el menú de listas del móvil se prueba aparte');
  const server = await mockServer(page);
  await page.goto('/lista/1');
  await expect(page.getByRole('button', { name: 'Añadir el primer valor' })).toBeVisible();
  server.intercept = async (route, path, method) => {
    if (path !== '/api/lists' || method !== 'POST') return false;
    await route.fulfill({ status: 500, json: {} });
    return true;
  };
  await page.getByRole('button', { name: 'Otras listas' }).click();
  await page.getByRole('menuitem', { name: 'Nueva lista…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nueva lista' });
  await dialog.getByRole('textbox').fill('Dividendos');
  await dialog.getByRole('button', { name: 'Crear lista' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByRole('textbox')).toHaveValue('Dividendos');
});

test('un ticker que no encuentra el buscador se puede usar igual', async ({ page }) => {
  await mockServer(page);
  await page.goto('/cartera/registro');
  await page.getByRole('button', { name: 'Añadir operación' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Nueva operación' });
  await dialog.locator('#op-symbol').fill('raro.mc');
  await dialog.getByRole('option', { name: 'Usar «RARO.MC»' }).click();
  await expect(dialog.locator('.item-id')).toContainText('RARO');
});

test('sin conexión, lo que no se pudo cargar lo dice en vez de quedarse cargando', async ({ page, context }) => {
  const server = await mockServer(page);
  server.ops.push({ id: 1, version: 0, date: '2025-01-10', ticker: 'SAN', type: 'buy', shares: 10, price: 4, fees: 0, fxRate: 1, amountEur: 40, needsReview: false, source: 'manual', broker: null, notes: null });
  await page.goto('/cartera/registro');
  await expect(page.getByRole('tab', { name: 'Dividendos' })).toBeVisible();
  server.intercept = async (route, path) => {
    if (!market(path)) return false;
    await route.abort();
    return true;
  };
  await context.setOffline(true);
  await page.getByRole('tab', { name: 'Dividendos' }).click();
  await expect(page.getByText('No se ha podido cargar la previsión.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible();
});

test('un aviso de precio que no se guarda lo dice en su diálogo, y no que ya está puesto', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'en escritorio el aviso se pone desde el gráfico, con el mismo diálogo');
  const server = await mockServer(page);
  const item = {
    id: 1, listId: 1, symbol: 'SAN.MC', name: 'Banco Santander', isin: null, buyPrices: [10], sellPrices: [], investAmount: null, notes: null, position: 0,
    orderActive: false, orderPrice: null, orderUntil: null, sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null, brokerTarget: null, brokerName: null,
  };
  const level = { price: 10, distancePct: -0.1, status: 'near' };
  const row = {
    item, targets: null, quote: { symbol: 'SAN.MC', name: 'Banco Santander', price: 11.15, currency: 'EUR', changePct: 0.01, quoteType: 'EQUITY' },
    metrics: { levels: [level], sellLevels: [], status: 'near', sellStatus: 'unknown', nearestDistancePct: -0.1, fxRate: 1, shares: null, netBase: null, diffBase: null },
  };
  server.intercept = async (route, path, method) => {
    if (path.startsWith('/api/settings/price-alerts')) await route.fulfill({ status: 500, json: {} });
    else if (path === '/api/lists/1/watchlist' && method === 'GET') {
      await route.fulfill({ json: { list: { id: 1, name: 'Mi lista', itemCount: 1 }, rows: [row], fx: {}, settings: SETTINGS, generatedAt: new Date().toISOString() } });
    } else if (path === '/api/bootstrap') await route.fulfill({ status: 500, json: {} });
    else return false;
    return true;
  };
  await page.goto('/lista/1');
  await page.getByRole('button', { name: 'Banco Santander' }).first().click();
  await page.getByRole('button', { name: 'Aviso', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: /^Aviso de precio/ });
  await dialog.getByLabel(/^Avisarme cuando el precio/).fill('9');
  await dialog.getByRole('button', { name: 'Crear aviso' }).click();
  await expect(dialog.getByRole('alert')).toContainText('No se pudo guardar el aviso');
  await expect(dialog.getByLabel(/^Avisarme cuando el precio/)).toHaveValue('9');
  await expect(page.getByText(/^Te avisaremos/)).toHaveCount(0);
});

test('si se pierde la respuesta al crear una lista, sale en el menú y no hay que crearla otra vez', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'el menú de listas del móvil se prueba aparte');
  const server = await mockServer(page);
  const lists = [{ id: 1, name: 'Mi lista', itemCount: 0 }];
  server.intercept = async (route, path, method) => {
    if (path !== '/api/lists') return false;
    if (method === 'POST') { lists.push({ id: 2, name: 'Dividendos', itemCount: 0 }); await route.abort('connectionreset'); } else await route.fulfill({ json: lists });
    return true;
  };
  await page.goto('/lista/1');
  await page.getByRole('button', { name: 'Otras listas' }).click();
  await page.getByRole('menuitem', { name: 'Nueva lista…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nueva lista' });
  await dialog.getByRole('textbox').fill('Dividendos');
  await dialog.getByRole('button', { name: 'Crear lista' }).click();
  await expect(dialog.getByRole('alert')).toContainText('no se sabe si se ha guardado');
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await page.getByRole('button', { name: 'Otras listas' }).click();
  await expect(page.getByText('Dividendos', { exact: true })).toBeVisible();
  expect(server.calls.filter((c) => c.path === '/api/lists' && c.method === 'POST')).toHaveLength(1);
});

for (const kind of ['bloqueado', 'lleno']) {
  test(`con el almacenamiento del navegador ${kind}, la app abre y se usa`, async ({ page }) => {
    await mockServer(page);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript((blocked) => {
      if (!blocked) {
        Storage.prototype.setItem = () => { throw new DOMException('lleno', 'QuotaExceededError'); };
        return;
      }
      for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { configurable: true, get: () => { throw new DOMException('bloqueado', 'SecurityError'); } });
    }, kind === 'bloqueado');
    await page.goto('/cartera');
    if (kind === 'bloqueado') await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
    else {
      await page.goto('/cartera/registro');
      await expect(page.getByRole('button', { name: 'Añadir operación' }).first()).toBeVisible();
      await page.goto('/lista/1');
      await expect(page.locator('.topbar')).toBeVisible();
    }
    await expect(page.getByText('Algo ha fallado')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('la app abierta de un día para otro propone la fecha de hoy', async ({ page }) => {
  await mockServer(page);
  await page.goto('/privacidad.html');
  await page.clock.install({ time: new Date('2026-03-10T23:58:00+01:00') });
  await page.goto('/cartera/registro');
  const add = page.getByRole('button', { name: 'Añadir operación' }).first();
  await expect(add).toBeVisible();
  await page.clock.runFor(180_000);
  await add.click();
  await expect(page.getByRole('dialog', { name: 'Nueva operación' }).locator('#op-date')).toHaveValue(/11.0?3.2026|2026-03-11/);
});

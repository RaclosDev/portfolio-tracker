import { expect, test, type Page, type Route } from '@playwright/test';
import { mockServer, portfolio, SETTINGS } from './mockServer';

/* Corregir algo y volver a lo de antes enseguida, sin haber leído aún la cuenta o con la respuesta perdida: se manda. */
const quote = { symbol: 'ALFA.MC', name: 'Alfa', price: 10, currency: 'EUR', quoteType: 'EQUITY', fetchedAt: new Date().toISOString(), stale: false };
const NO_SELL = { sellPrices: [] as number[], sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null };

async function start(page: Page, watched = true) {
  const s = await mockServer(page);
  s.ops.push({ id: 1, version: 0, date: '2025-01-10', ticker: 'ALFA', type: 'buy', shares: 100, price: 10, fees: 0, fxRate: 1, amountEur: 1000, withholdingEs: null,
    withholdingForeign: null, needsReview: false, source: 'manual', broker: 'DEGIRO', notes: null, dayOrder: null, transferRef: null });
  const inst: Record<string, unknown> = { ticker: 'ALFA', symbol: 'ALFA.MC', name: 'Alfa', sector: 'Moda', currency: 'EUR', isin: null, notes: 'n', kind: null };
  const item = { id: 7, listId: 1, symbol: 'ALFA.MC', ticker: 'ALFA', isin: null, name: 'Alfa', buyPrices: [9, 8], brokerTarget: null, brokerName: null, investAmount: null, sharesOverride: null,
    orderActive: false, orderPrice: null, orderUntil: null, ...NO_SELL, notes: 'vieja', mutedUntil: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
  // `lose`: el siguiente guardado llega y su respuesta no. `stale`: la cartera no se puede volver a leer.
  const t = { inst, item, items: watched ? [item] : [], lose: false, stale: false, sent: [] as Record<string, unknown>[] };
  const list = { id: 1, name: 'En cartera', itemCount: 1 };
  const answer = async (route: Route, json: unknown) => {
    if (t.lose) { t.lose = false; await route.abort('connectionreset'); } else await route.fulfill({ json });
    return true;
  };
  s.intercept = async (route, path, method) => {
    const body = route.request().postData() ? route.request().postDataJSON() : null;
    const json = async (data: unknown) => { await route.fulfill({ json: data }); return true; };
    if (path === '/api/bootstrap') { await route.fulfill({ status: 500, json: {} }); return true; }
    if (path === '/api/portfolio') {
      if (t.stale) { await route.abort(); return true; }
      return json({ ...portfolio(s), instruments: [{ ...inst }], quotes: { 'ALFA.MC': quote } });
    }
    if (path === '/api/lists') return json([list]);
    if (path === '/api/items' && method === 'GET') return json(t.items);
    if (path === '/api/items') { t.items = [Object.assign(item, body)]; return answer(route, item); }
    if (path === '/api/items/7' && method === 'PATCH') { t.sent.push(body); Object.assign(item, body); return answer(route, item); }
    if (path.endsWith('/watchlist')) {
      return json({ list, fx: { EUR: 1 }, settings: SETTINGS, generatedAt: new Date().toISOString(), rows: t.items.map(() => ({ item, quote, targets: null, metrics: {
        levels: item.buyPrices.map((price) => ({ price, distancePct: price / 10 - 1, status: 'near' })), status: 'near', nearestDistancePct: -0.1, fxRate: 1, investAmount: 2500, sharesCalc: 277, shares: 278, entryPrice: 9,
        netNative: 2502, netBase: 2502, diffBase: 278, upsideBrokerPct: null, upsideConsensusPct: null, orderDaysLeft: null, orderExpired: false, sellLevels: [], sellStatus: 'unknown', sellNearestDistancePct: null,
        sellOrderDaysLeft: null, sellOrderExpired: false } })) });
    }
    if (path === '/api/instruments/ALFA') { t.sent.push(body); Object.assign(inst, body); return answer(route, inst); }
    if (path === '/api/operations/1' && method === 'PUT') {
      t.sent.push(body.instrument);
      Object.assign(inst, body.instrument);
      const op = Object.assign(s.ops[0]!, body.operation, { version: s.ops[0]!.version + 1 });
      return answer(route, op);
    }
    if (path === '/api/market/quotes') return json([quote, { ...quote, symbol: 'BETA.MC', name: 'Beta' }].filter((q) => route.request().url().includes(q.symbol)));
    return false;
  };
  return { ...t, t, s };
}
const holding = async (page: Page, tab: string | RegExp) => {
  await page.goto('/cartera/abiertas');
  await page.locator('tr.row .name-btn').click();
  await page.locator('.xp--cartera').getByRole('tab', { name: tab }).click();
};

for (const lost of [false, true]) test(`«Datos» del valor: volver a lo de antes ${lost ? 'con la respuesta perdida' : 'nada más guardar'} se manda, y solo eso`, async ({ page }) => {
  const { t, inst } = await start(page);
  await holding(page, 'Datos');
  const sector = page.getByLabel('Sector', { exact: true });
  const save = page.getByRole('button', { name: 'Guardar datos' });
  await sector.fill('Banca');
  t.stale = true;
  t.lose = lost;
  await save.click();
  await expect(page.getByText(lost ? /^No se pudo guardar/ : 'Guardado.')).toBeVisible();
  inst.notes = 'de la otra persona';
  await sector.fill('Moda');
  await save.click();
  await expect.poll(() => t.sent).toEqual([{ sector: 'Banca' }, { sector: 'Moda' }]);
  await expect(page.getByText('Guardado.')).toBeVisible();
  // Ya contestado: lo siguiente no lo repite.
  await page.getByLabel('Nombre', { exact: true }).fill('Alfa SA');
  await save.click();
  await expect.poll(() => t.sent.at(-1)).toEqual({ name: 'Alfa SA' });
  expect(inst).toMatchObject({ sector: 'Moda', notes: 'de la otra persona' });
});

test('la ficha de Vigilar, con la respuesta perdida: volver atrás se guarda y respeta el precio que cambió la otra persona', async ({ page }) => {
  const { t, item } = await start(page);
  await page.goto('/lista/1');
  await page.locator('.name-btn').first().click();
  await page.getByRole('button', { name: 'Editar precios, orden, objetivos y notas' }).click();
  const sheet = page.locator('.sheet--editing');
  await sheet.locator('[data-field="notes"]').fill('errata');
  await sheet.locator('[data-field="l0"]').fill('7');
  t.lose = true;
  await sheet.locator('.sheet__save:visible, button[type=submit]:visible').first().click();
  await expect(sheet.getByRole('alert')).toBeVisible();
  expect(item).toMatchObject({ notes: 'errata', buyPrices: [7, 8] });
  item.buyPrices = [7, 6];
  await sheet.locator('[data-field="notes"]').fill('vieja');
  await sheet.locator('[data-field="l0"]').fill('9');
  await sheet.locator('.sheet__save:visible, button[type=submit]:visible').first().click();
  await expect(sheet).toHaveCount(0);
  expect(item).toMatchObject({ notes: 'vieja', buyPrices: [9, 6] });
  expect(Object.keys(t.sent[1]!).sort()).toEqual(['buyPrices', 'notes']);
});

test('«Más opciones» de un valor, con la respuesta perdida: volver atrás se guarda', async ({ page }) => {
  const { t, item } = await start(page);
  await page.goto('/lista/1');
  await page.locator('.name-btn').first().click();
  await page.getByRole('button', { name: 'Editar precios, orden, objetivos y notas' }).click();
  await page.getByRole('button', { name: 'Más opciones' }).last().click();
  const dialog = page.getByRole('dialog', { name: 'Editar Alfa' });
  await dialog.locator('#lvl0').fill('7');
  t.lose = true;
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.locator('#lvl0').fill('9');
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(item.buyPrices).toEqual([9, 8]);
  expect(Object.keys(t.sent[1]!)).toEqual(['buyPrices']);
});

for (const watched of [true, false]) test(`«Tus precios de venta»${watched ? '' : ' de un valor sin vigilar'}, con la respuesta perdida: quitar lo puesto se guarda`, async ({ page }) => {
  const { t, item } = await start(page, watched);
  await holding(page, 'Resumen');
  await page.getByRole('button', { name: 'Editar los precios y la orden de venta' }).click();
  const plan = page.locator('.sell-plan');
  await plan.locator('[data-field="s0"]').fill('12');
  t.lose = true;
  await plan.locator('[data-field="s0"]').press('Enter');
  await expect(plan.getByRole('alert')).toBeVisible();
  expect(item.sellPrices).toEqual([12]);
  if (!watched) await expect(plan.locator('.sell-plan__where')).toHaveCount(0);
  await plan.locator('[data-field="s0"]').fill('');
  await plan.locator('[data-field="s0"]').press('Enter');
  await expect(plan.locator('.sheet__save')).toHaveCount(0);
  expect(item.sellPrices).toEqual([]);
});

test('corregir una operación con otra cotización, con la respuesta perdida: volver a la de antes se guarda', async ({ page }) => {
  const { t, inst } = await start(page);
  await page.goto('/cartera/registro');
  await page.getByRole('button', { name: /^Editar ALFA/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Editar operación' });
  const put = async (symbol: string) => {
    const change = dialog.getByRole('button', { name: 'Cambiar', exact: true });
    if (await change.count()) await change.click();
    await dialog.locator('#op-symbol').fill(symbol);
    await dialog.locator('#op-symbol').press('Tab');
    const anyway = dialog.getByLabel(/Guardar sin precio actualizado/);
    await page.waitForTimeout(800);
    if (await anyway.count()) await anyway.check();
    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  };
  t.lose = true;
  await put('BETA.MC');
  await expect(dialog.locator('.error-box')).toBeVisible();
  expect(inst.symbol).toBe('BETA.MC');
  await put('ALFA.MC');
  await expect(dialog).toHaveCount(0);
  expect(inst.symbol).toBe('ALFA.MC');
});

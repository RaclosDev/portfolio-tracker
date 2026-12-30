import { expect, test, type Page } from '@playwright/test';
import { mockServer, SETTINGS } from './mockServer';

type Side = 'buy' | 'sell';
type Item = Record<string, unknown> & { id: number };

const base = (side: Side): Item => ({
  id: 7, listId: 1, symbol: 'REP.MC', ticker: 'REP', isin: null, name: 'Repsol', createdAt: '2026-01-01T10:00:00Z', updatedAt: '2026-01-01T10:00:00Z',
  buyPrices: [14.5, 13], sellPrices: [18, 20], brokerTarget: null, brokerName: null, investAmount: null, sharesOverride: null, notes: null, mutedUntil: null,
  orderActive: side === 'buy', orderPrice: side === 'buy' ? 14.5 : null, orderUntil: side === 'buy' ? '2099-01-15' : null,
  sellOrderActive: side === 'sell', sellOrderPrice: side === 'sell' ? 18 : null, sellOrderUntil: side === 'sell' ? '2099-01-15' : null,
});

/** Un valor con su orden tocada. Las tocadas siguen las reglas del servidor: se olvidan al pedirlas con la orden quitada. */
async function touchedServer(page: Page, side: Side, fontSize = 'normal', held: (string | null)[] = side === 'sell' ? [null] : []) {
  const s = await mockServer(page);
  // La venta necesita acciones que vender. Cada bróker de `held` tiene más que el anterior.
  held.forEach((broker, i) => s.ops.push({ id: 50 + i, version: 0, date: '2026-01-10', ticker: 'REP', type: 'buy', shares: 100 + 100 * i, price: 10, fees: 0, fxRate: 1, amountEur: 1000 + 1000 * i, needsReview: false, source: 'manual', broker, notes: null }));
  const item = base(side);
  const price = side === 'buy' ? 14 : 18.2;
  const state = { item, record: 'pending' as 'pending' | 'dismissed' | null, failPatch: false, patches: 0 };
  const quote = { symbol: 'REP.MC', name: 'Repsol', price, currency: 'EUR', quoteType: 'EQUITY', fetchedAt: new Date().toISOString(), stale: false };
  const active = () => !!(side === 'buy' ? item.orderActive : item.sellOrderActive);
  const touched = () => {
    if (!active()) state.record = null;
    return state.record === 'pending' ? [{ itemId: 7, listId: 1, symbol: 'REP.MC', ticker: 'REP', isin: null, name: 'Repsol', currency: 'EUR', orderPrice: side === 'buy' ? 14.5 : 18, price, shares: side === 'buy' ? 10 : null, broker: 'Renta 4', at: new Date().toISOString(), side }] : [];
  };
  const list = { id: 1, name: 'Mi lista', itemCount: 1 };
  s.intercept = async (route, path, method) => {
    const json = async (data: unknown, status = 200) => { await route.fulfill({ status, json: data }); return true; };
    if (path === '/api/bootstrap') return json({}, 500);
    if (path === '/api/settings') return json({ ...SETTINGS, fontSize });
    if (path === '/api/lists') return json([list]);
    if (path === '/api/portfolio') return json({
      operations: s.ops, quotes: { 'REP.MC': quote }, fx: { EUR: 1 }, fxStale: [], generatedAt: new Date().toISOString(),
      instruments: s.ops.length ? [{ ticker: 'REP', symbol: 'REP.MC', name: 'Repsol', sector: null, currency: 'EUR', isin: null, notes: null, kind: null }] : [],
    });
    if (path === '/api/market/quotes') return json([quote]);
    if (path === '/api/lists/1/watchlist') return json({ list, rows: [], fx: { EUR: 1 }, settings: { ...SETTINGS, fontSize }, generatedAt: new Date().toISOString() });
    if (path === '/api/items') return json([item]);
    if (path === '/api/items/7') {
      state.patches++;
      if (state.failPatch) return json({}, 503);
      Object.assign(item, route.request().postDataJSON());
      return json(item);
    }
    if (path === '/api/orders/touched/check') {
      if (!state.record && active()) state.record = 'pending';
      return json(touched());
    }
    if (path === '/api/orders/touched') return json(touched());
    if (path === '/api/orders/touched/7' && method === 'DELETE') {
      if (state.record) state.record = 'dismissed';
      await route.fulfill({ status: 204 });
      return true;
    }
    return false;
  };
  await page.goto('/lista/1');
  return { s, state };
}

const pill = (page: Page) => page.getByRole('button', { name: 'Orden completada', exact: true });

async function review(page: Page) {
  await pill(page).click();
  await page.getByRole('button', { name: 'Revisar y apuntar' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nueva operación' });
  if (!(await dialog.getByLabel('Acciones', { exact: true }).inputValue())) await dialog.getByLabel('Acciones', { exact: true }).fill('10');
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog).toBeHidden();
}

for (const width of [360, 390, 700, 768, 1440]) {
  test(`los botones de «Orden completada» se leen y no se pisan (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await touchedServer(page, 'buy');
    await expect(pill(page)).toBeVisible();
    const label = pill(page).locator('.order-done__label');
    if (width < 1150) await expect(label).toBeHidden();
    else await expect(label).toBeVisible();
    await pill(page).click();
    const dialog = page.getByRole('dialog', { name: 'Orden completada' });
    const boxes = [];
    for (const name of ['No se ejecutó', 'Revisar y apuntar']) {
      const button = dialog.getByRole('button', { name });
      expect(await button.evaluate((e) => e.scrollWidth <= e.clientWidth), name).toBe(true);
      boxes.push((await button.boundingBox())!);
    }
    const [no, yes] = boxes as [NonNullable<(typeof boxes)[0]>, NonNullable<(typeof boxes)[0]>];
    expect(no.width).toBeGreaterThan(90);
    expect(yes.width).toBeGreaterThan(110);
    expect(no.x + no.width <= yes.x || no.y + no.height <= yes.y).toBe(true);
    expect(yes.x + yes.width).toBeLessThanOrEqual(width);
  });
}

test('a 360 px con la letra muy grande, los botones de «Orden completada» caben enteros', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await touchedServer(page, 'buy', 'xlarge');
  await pill(page).click();
  const dialog = page.getByRole('dialog', { name: 'Orden completada' });
  const frame = (await dialog.boundingBox())!;
  for (const name of ['No se ejecutó', 'Revisar y apuntar']) {
    const button = dialog.getByRole('button', { name });
    const box = (await button.boundingBox())!;
    expect(box.x + box.width, name).toBeLessThanOrEqual(frame.x + frame.width);
    expect(await button.evaluate((e) => e.scrollWidth <= e.clientWidth), name).toBe(true);
  }
  expect(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
});

for (const width of [820, 1200]) {
  test(`con letra muy grande y una orden tocada, el menú de listas se abre (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await touchedServer(page, 'buy', 'xlarge');
    await expect(pill(page)).toBeVisible();
    await page.locator('.list-menu__toggle').click({ timeout: 5000 });
    await expect(page.locator('.list-menu__toggle')).toHaveAttribute('aria-expanded', 'true');
  });
}

for (const side of ['buy', 'sell'] as const) {
  const levels = side === 'buy' ? 'Precios de compra' : 'Precios de venta';

  test(`deshacer la ${side === 'buy' ? 'compra' : 'venta'} de una orden tocada la devuelve con sus precios`, async ({ page }) => {
    const { s, state } = await touchedServer(page, side);
    const before = s.ops.length;
    await review(page);
    const dialog = page.getByRole('dialog', { name: levels });
    await expect(dialog).toBeVisible();
    await expect(pill(page)).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(state.item[side === 'buy' ? 'buyPrices' : 'sellPrices']).toHaveLength(1);

    await page.locator('.toast', { hasText: 'guardada' }).getByRole('button', { name: 'Deshacer' }).click();
    await expect(pill(page)).toBeVisible();
    expect(state.item).toEqual(base(side));
    expect(s.ops).toHaveLength(before);
  });
}

for (const late of [false, true]) test(`la guía de Cartera espera a «Precios de compra»${late ? ', también si ya estaba abierta' : ''}`, async ({ page }) => {
  await touchedServer(page, 'buy');
  await page.addInitScript(() => localStorage.removeItem('watchlist.cartera.tourSeen'));
  const levels = page.getByRole('dialog', { name: 'Precios de compra' });
  const tour = page.locator('.tour__pop');
  await page.goto('/cartera');
  if (late) await page.route('**/api/items', async (route) => {
    await tour.waitFor();
    await route.fallback();
  });
  await review(page);
  await expect(levels).toBeVisible();
  await page.waitForTimeout(700);
  await expect(tour).toHaveCount(0);
  await levels.getByLabel('Compra 1 (EUR)').fill('12');
  await page.keyboard.press('Tab');
  await expect(levels.getByLabel('Compra 2 (EUR)')).toBeFocused();
  await levels.getByRole('button', { name: 'Dejar como estaban' }).click();
  await expect(tour).toContainText('1 / ');
  await page.goBack();
  await expect(tour).toHaveCount(0);
  await expect(page).toHaveURL(/\/cartera$/);
});

for (const [side, held, broker] of [
  ['buy', ['MyInvestor', 'ING'], 'ING'], ['sell', ['MyInvestor', 'ING'], 'ING'], ['buy', ['ING'], 'ING'], ['sell', ['ING'], 'ING'], ['buy', [], ''], ['sell', [null], ''],
] as [Side, (string | null)[], string][]) {
  test(`el bróker de la ${side === 'buy' ? 'compra' : 'venta'} es el de la posición (${held.join(' y ') || 'ninguno'}), no el del objetivo`, async ({ page }) => {
    const { s } = await touchedServer(page, side, 'normal', held);
    await pill(page).click();
    await page.getByRole('button', { name: 'Revisar y apuntar' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nueva operación' });
    await expect(dialog.getByLabel('Bróker')).toHaveValue(broker);
    await dialog.getByLabel('Acciones', { exact: true }).fill('10');
    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(s.ops.at(-1)).toMatchObject({ type: side, broker: broker || null });
  });
}

test('si entre tanto se pone otra orden, «Deshacer» no la pisa', async ({ page }) => {
  const { state } = await touchedServer(page, 'buy');
  await review(page);
  await page.getByRole('dialog', { name: 'Precios de compra' }).getByRole('button', { name: 'Dejar como estaban' }).click();
  Object.assign(state.item, { orderActive: true, orderPrice: 12, orderUntil: null });
  const patches = state.patches;
  await page.locator('.toast', { hasText: 'guardada' }).getByRole('button', { name: 'Deshacer' }).click();
  await expect(page.locator('.toast')).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(state.item.orderPrice).toBe(12);
  expect(state.patches).toBe(patches);
});

test('si falla cerrar la orden, el aviso dice que la compra sí se guardó y «Reintentar» solo cierra la orden', async ({ page }) => {
  const { s, state } = await touchedServer(page, 'buy');
  state.failPatch = true;
  await review(page);
  const failed = page.locator('.toast', { hasText: 'La compra se ha guardado, pero no se pudo cerrar la orden de la ficha.' });
  await expect(failed).toBeVisible();
  // Vuelve a fallar: el mismo aviso, una sola vez.
  await failed.getByRole('button', { name: 'Reintentar' }).click();
  await expect.poll(() => state.patches).toBe(2);
  await expect(failed.getByRole('button', { name: 'Reintentar' })).toBeEnabled();
  await expect(failed).toHaveCount(1);
  await expect(page.locator('.toast__msg', { hasText: /^No se pudo/ })).toHaveCount(0);

  state.failPatch = false;
  await failed.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByRole('dialog', { name: 'Precios de compra' })).toBeVisible();
  expect(state.item.orderActive).toBe(false);
  expect(s.ops).toHaveLength(1);
  expect(s.calls.filter((c) => c.path === '/api/operations' && c.method === 'POST')).toHaveLength(1);
});

test('si se pierde la respuesta al deshacer, «Reintentar» termina de devolver la orden', async ({ page }) => {
  const { state } = await touchedServer(page, 'buy');
  await review(page);
  await expect.poll(() => state.item.orderActive).toBe(false);
  let sent = 0;
  await page.route('**/api/operations/*', async (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    // La primera la borra, pero la respuesta no llega; después ya no está.
    return ++sent === 1 ? route.abort('connectionreset') : route.fulfill({ status: 404, json: { error: 'Operación no encontrada' } });
  });
  await page.locator('.toast', { hasText: 'guardada' }).getByRole('button', { name: 'Deshacer' }).click();
  await page.locator('.toast').getByRole('button', { name: 'Reintentar' }).click();
  await expect.poll(() => state.item.orderActive).toBe(true);
  expect(state.item.orderPrice).toBe(14.5);
});

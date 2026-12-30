import { expect, test, type Locator, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS, type Op } from './mockServer';

/*
 * Mientras se guarda, el formulario no se deja cambiar: se cierra al responder y lo corregido entre medias se perdía.
 * Y los avisos con «Deshacer» no se meten en «¿Descartar los cambios?».
 */
const quote = { symbol: 'ALFA.MC', name: 'Alfa', price: 10, currency: 'EUR', quoteType: 'EQUITY', fetchedAt: new Date().toISOString(), stale: false };
const op = (id: number, ticker: string): Op => ({ id, version: 0, date: '2025-01-10', ticker, type: 'buy', shares: 100, price: 10, fees: 0, fxRate: 1, amountEur: 1000,
  withholdingEs: null, withholdingForeign: null, needsReview: false, source: 'manual', broker: 'DEGIRO', notes: null, dayOrder: null, transferRef: null });

/** Con `hold`, los guardados esperan hasta `answer(ok)`. */
async function start(page: Page) {
  const s = await mockServer(page);
  s.ops.push(op(1, 'ALFA'), op(2, 'BETA'));
  const item = { id: 7, listId: 1, symbol: 'ALFA.MC', ticker: 'ALFA', isin: null, name: 'Alfa', buyPrices: [9], brokerTarget: null, brokerName: null, investAmount: null, sharesOverride: null, orderActive: false,
    orderPrice: null, orderUntil: null, sellPrices: [] as number[], sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null, notes: null, mutedUntil: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
  const t = { item, hold: true, answer: (_ok: boolean) => {}, held: 0 };
  const list = { id: 1, name: 'En cartera', itemCount: 1 };
  s.intercept = async (route, path, method) => {
    const json = async (data: unknown) => { await route.fulfill({ json: data }); return true; };
    if (method !== 'GET' && /^\/api\/(operations|items|prefs)/.test(path) && t.hold && !(path === '/api/prefs' && !route.request().postData()!.includes('efectivo'))) {
      t.held++;
      if (!await new Promise<boolean>((done) => { t.answer = done; })) { await route.fulfill({ status: 400, json: { error: 'Ahora no.' } }); return true; }
    }
    if (path === '/api/bootstrap') { await route.fulfill({ status: 500, json: {} }); return true; }
    if (path === '/api/portfolio') return json({ ...portfolio(s), instruments: ['ALFA', 'BETA'].map((ticker) => ({ ticker, symbol: `${ticker}.MC`, name: ticker, sector: null, currency: 'EUR', isin: null, notes: null, kind: null })), quotes: { 'ALFA.MC': quote } });
    if (path === '/api/prefs') return json({ 'cartera.tarjetas': { wealth: true, targets: false } });
    if (path === '/api/lists') return json([list]);
    if (path === '/api/items' && method === 'GET') return json([item]);
    if (path === '/api/items/7' && method === 'PATCH') { Object.assign(item, route.request().postDataJSON()); return json(item); }
    if (path.endsWith('/watchlist')) {
      return json({ list, fx: { EUR: 1 }, settings: SETTINGS, generatedAt: new Date().toISOString(), rows: [{ item, quote, targets: null, metrics: {
        levels: [{ price: 9, distancePct: -0.1, status: 'near' }], status: 'near', nearestDistancePct: -0.1, fxRate: 1, investAmount: 2500, sharesCalc: 277, shares: 278, entryPrice: 9, netNative: 2502, netBase: 2502, diffBase: 278,
        upsideBrokerPct: null, upsideConsensusPct: null, orderDaysLeft: null, orderExpired: false, sellLevels: [], sellStatus: 'unknown', sellNearestDistancePct: null, sellOrderDaysLeft: null, sellOrderExpired: false } }] });
    }
    if (path === '/api/market/quotes') return json([quote]);
    return false;
  };
  return { s, t };
}

/** Guarda con Intro y, mientras tanto, intenta corregir ese campo: ni cambia, ni pierde el foco, ni se ve distinto. */
async function typeWhileSaving(page: Page, t: Awaited<ReturnType<typeof start>>['t'], field: Locator, value: string, save = 'Enter') {
  await field.fill(value);
  const look = () => field.evaluate((e) => { const c = getComputedStyle(e); return [c.color, c.backgroundColor, c.borderColor, c.opacity].join(); });
  await page.waitForTimeout(300);
  const before = await look();
  const n = t.held;
  await field.press(save);
  await expect.poll(() => t.held).toBe(n + 1);
  await page.waitForTimeout(100);
  await page.keyboard.type('00');
  expect(await field.inputValue()).toBe(value);
  await expect(field).toBeFocused();
  expect(await look()).toBe(before);
}

test('una operación: ni cifras, ni listas, ni botones cambian mientras se guarda; si falla, se corrige y se reintenta', async ({ page }) => {
  const { s, t } = await start(page);
  await page.goto('/cartera/registro');
  await page.getByRole('button', { name: /^Editar ALFA/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Editar operación' });
  const shares = dialog.locator('#op-shares');
  await typeWhileSaving(page, t, shares, '10');
  const sell = (await dialog.getByRole('button', { name: 'Venta', exact: true }).boundingBox())!;
  await page.mouse.click(sell.x + 5, sell.y + 5);
  await expect(dialog.getByRole('button', { name: 'Compra', exact: true })).toHaveAttribute('aria-pressed', 'true');
  t.answer(false);
  await expect(dialog.getByRole('alert')).toContainText('Ahora no.');
  await expect(shares).toHaveValue('10');
  await shares.fill('100');
  await shares.press('Enter');
  await expect.poll(() => t.held).toBe(2);
  t.answer(true);
  await expect(dialog).toHaveCount(0);
  expect(s.ops[0]!.shares).toBe(100);
});

test('«Tus precios de venta»: si falla, el foco sigue donde estaba', async ({ page }) => {
  const { t } = await start(page);
  await page.goto('/cartera/abiertas');
  await page.locator('tr.row', { hasText: 'ALFA' }).locator('.name-btn').click();
  await page.locator('.xp--cartera').getByRole('tab', { name: 'Resumen' }).click();
  await page.getByRole('button', { name: 'Editar los precios y la orden de venta' }).click();
  const plan = page.locator('.sell-plan');
  await typeWhileSaving(page, t, plan.locator('[data-field="s0"]'), '12');
  t.answer(false);
  await expect(plan.getByRole('alert')).toBeVisible();
  await expect(plan.locator('[data-field="s0"]')).toBeFocused();
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await expect.poll(() => t.held).toBe(2);
  t.answer(true);
  await expect(plan.locator('[data-field="s0"]')).toHaveCount(0);
  expect(t.item.sellPrices).toEqual([125]);
});

test('la ficha de Vigilar no se deja cambiar mientras se guarda, y «Cancelar» sigue funcionando', async ({ page }) => {
  const { t } = await start(page);
  await page.goto('/lista/1');
  await page.locator('.name-btn').first().click();
  await page.getByRole('button', { name: 'Editar precios, orden, objetivos y notas' }).click();
  const sheet = page.locator('.sheet--editing');
  await typeWhileSaving(page, t, sheet.locator('[data-field="notes"]'), 'una', 'Control+Enter');
  await sheet.getByRole('button', { name: 'Cancelar' }).locator('visible=true').first().click();
  await expect(sheet).toHaveCount(0);
  t.answer(true);
});

test('el efectivo por bróker no se deja cambiar mientras se guarda', async ({ page }) => {
  const { t } = await start(page);
  await page.goto('/cartera');
  await page.getByRole('button', { name: /^(Añadir|Editar) efectivo$/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Efectivo por bróker' });
  const field = dialog.locator('input').first();
  await field.fill('500');
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect.poll(() => t.held).toBe(1);
  await field.click({ force: true });
  await page.keyboard.type('00');
  await expect(field).toHaveValue('500');
  t.answer(true);
  await expect(dialog).toHaveCount(0);
});

test('«Deshacer» se queda debajo de «¿Descartar los cambios?», con su tiempo parado, y vuelve al cerrarla', async ({ page }) => {
  const { s, t } = await start(page);
  t.hold = false;
  await page.goto('/cartera/registro');
  await page.getByRole('button', { name: /^Editar ALFA/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Editar operación' });
  await dialog.locator('#op-shares').fill('90');
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: /^Editar BETA/ }).first().click();
  await dialog.locator('#op-shares').fill('80');
  const toast = page.locator('.toast', { hasText: 'Cambios guardados' });
  await toast.evaluate((e) => { (e as HTMLElement).dataset.mark = 'el mismo'; });
  await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
  const ask = page.locator('.dialog--confirm');
  await expect(ask).toBeVisible();
  // Más de lo que dura un aviso: aquí no se puede pulsar, así que no se gasta.
  await page.waitForTimeout(15_500);
  await expect(ask.locator('.toast')).toHaveCount(0);
  await expect(toast).toHaveAttribute('data-mark', 'el mismo');
  await ask.getByRole('button', { name: 'Descartar', exact: true }).click({ timeout: 3000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await toast.getByRole('button', { name: 'Deshacer' }).click({ timeout: 3000 });
  await expect.poll(() => s.ops[0]!.shares).toBe(100);
});

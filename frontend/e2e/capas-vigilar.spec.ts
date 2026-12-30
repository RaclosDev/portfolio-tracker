import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS, USER } from './mockServer';

/* Ventanas una encima de otra en Vigilar (Escape, «Atrás» y toques) y lo escrito en la tabla cuando caduca la sesión. */

const preview = (page: Page) => page.locator('.dialog--preview');
const alertForm = (page: Page) => page.getByRole('dialog', { name: /^(Nuevo|Editar) aviso/ });
const bell = (page: Page) => page.getByRole('button', { name: /^Aviso( · \d+)?$/ }).last();

test('con un aviso flotante a la vista, Escape cierra solo la ventana de encima', async ({ page, isMobile }) => {
  await page.goto('/demo/lista/2');
  if (isMobile) await page.locator('.bottombar').getByRole('button', { name: 'Buscar' }).click();
  await page.locator('#buscar-cualquier-valor').fill('bbva');
  await page.locator('.topbar__search').getByRole('option').first().click();
  await expect(preview(page).locator('.xp')).toBeVisible();
  const create = async (price: string) => {
    await bell(page).click();
    await alertForm(page).locator('#price-alert-price').fill(price);
    await alertForm(page).getByRole('button', { name: 'Crear aviso' }).click();
    await expect(alertForm(page)).toHaveCount(0);
  };
  await create('5');
  await expect(page.locator('.toast')).toBeVisible();
  await bell(page).click();
  await page.keyboard.press('Escape');
  await expect(alertForm(page)).toHaveCount(0);
  await expect(preview(page)).toBeVisible();

  // En el móvil, dos avisos apilados tapan la campanita.
  await expect(page.locator('.toast')).toHaveCount(0);
  await create('6');
  await bell(page).click();
  await alertForm(page).locator('#price-alert-price').fill('7');
  await expect(page.locator('.toast').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(alertForm(page).locator('#price-alert-price')).toHaveValue('7');
  await expect(preview(page)).toBeVisible();
});

test('en la lista, un aviso flotante no impide cerrar la ficha con Escape', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Escape es del teclado');
  await page.goto('/demo/lista/4');
  await page.locator('.name-btn').first().click();
  await bell(page).click();
  await alertForm(page).locator('#price-alert-price').fill('5');
  await alertForm(page).getByRole('button', { name: 'Crear aviso' }).click();
  await expect(alertForm(page)).toHaveCount(0);
  await expect(page.locator('.toast')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Cerrar el detalle' })).toHaveCount(0);
});

async function own(page: Page, rows = 1) {
  const s = await mockServer(page);
  const quote = { symbol: 'SAN.MC', name: 'Banco Santander', price: 10, currency: 'EUR', quoteType: 'EQUITY', fetchedAt: new Date().toISOString(), stale: false };
  const item = { id: 7, listId: 1, symbol: 'SAN.MC', ticker: null, isin: null, name: 'Banco Santander', buyPrices: [9], brokerTarget: null, brokerName: null, investAmount: null, sharesOverride: null, orderActive: false, orderPrice: null, orderUntil: null, sellPrices: [], sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null, notes: null, mutedUntil: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
  const state = { lists: [{ id: 1, name: 'Mi lista', itemCount: rows }, { id: 2, name: 'Otra', itemCount: 0 }], signedIn: true, item, holdPortfolio: null as Promise<void> | null };
  const view = (id: number) => ({
    list: state.lists.find((l) => l.id === id)!, fx: { EUR: 1 }, settings: SETTINGS, generatedAt: new Date().toISOString(),
    rows: id !== 1 ? [] : [{ item, quote, targets: null, metrics: {
      levels: item.buyPrices.map((price) => ({ price, distancePct: price / 10 - 1, status: 'near' })), status: 'near', nearestDistancePct: -0.1, fxRate: 1, investAmount: 2500, sharesCalc: 277, shares: 278, entryPrice: 9, netNative: 2502, netBase: 2502, diffBase: 278,
      upsideBrokerPct: null, upsideConsensusPct: null, orderDaysLeft: null, orderExpired: false, sellLevels: [], sellStatus: 'unknown', sellNearestDistancePct: null, sellOrderDaysLeft: null, sellOrderExpired: false } }],
  });
  s.intercept = async (route, path, method) => {
    const json = async (data: unknown, status = 200) => { await route.fulfill({ status, json: data }); return true; };
    if (path === '/api/auth/password/login') state.signedIn = true;
    if (!state.signedIn && path !== '/api/auth/config') return json({ error: 'Tienes que iniciar sesión' }, 401);
    if (path === '/api/bootstrap') return json({}, 500);
    if (path === '/api/portfolio') { await state.holdPortfolio; return json({ ...portfolio(s), quotes: { 'SAN.MC': quote } }); }
    if (path === '/api/lists') return json(state.lists);
    const list = Number(/^\/api\/lists\/(\d+)/.exec(path)?.[1]);
    if (list && method === 'DELETE') {
      state.lists = state.lists.filter((l) => l.id !== list);
      await route.fulfill({ status: 204 });
      return true;
    }
    if (list) return state.lists.some((l) => l.id === list) ? json(view(list)) : json({ error: 'Lista no encontrada.' }, 404);
    if (path === '/api/items') return json([item]);
    if (path === '/api/items/7' && method === 'PATCH') { Object.assign(item, route.request().postDataJSON()); return json(item); }
    return false;
  };
  return { s, state };
}

for (const how of ['a medio escribir', 'recién guardado']) test(`la sesión caduca con un precio ${how} en la tabla: al volver a entrar se guarda`, async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil se edita en la ficha');
  const { state } = await own(page);
  await page.goto('/lista/1');
  await page.getByRole('button', { name: /^Cambiar compra 1/ }).click();
  await page.locator('.cell-input').fill('8,5');
  state.signedIn = false;
  if (how === 'recién guardado') await page.keyboard.press('Enter');
  else await page.evaluate(() => window.dispatchEvent(new Event('watchlist:sin-sesion')));
  const expired = page.getByRole('dialog', { name: 'Tu sesión ha caducado' });
  await expect(expired).toBeVisible();
  await expired.getByLabel('Email', { exact: true }).fill(USER.email);
  await expired.getByLabel('Contraseña', { exact: true }).fill('la-de-siempre-larga');
  await expired.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(expired).toHaveCount(0);
  await expect.poll(() => state.item.buyPrices).toEqual([8.5]);
  await expect(page.getByRole('button', { name: /^Cambiar compra 1: 8,50/ })).toBeVisible();
});

test('«Reintentar» un precio que no se guardó no deshace otro cambiado después', async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil se edita en la ficha');
  const { s, state } = await own(page);
  state.item.buyPrices = [9, 8];
  const answer = s.intercept!;
  let fail = true;
  s.intercept = async (route, path, method) => {
    if (!fail || method !== 'PATCH' || path !== '/api/items/7') return answer(route, path, method);
    fail = false;
    await route.abort();
    return true;
  };
  await page.goto('/lista/1');
  const change = async (n: number, value: string) => {
    await page.getByRole('button', { name: new RegExp(`^Cambiar compra ${n}`) }).click();
    await page.locator('.cell-input').fill(value);
    await page.keyboard.press('Enter');
  };
  await change(1, '8,5');
  const retry = page.locator('.toast').getByRole('button', { name: 'Reintentar' });
  await expect(retry).toBeVisible();
  await change(2, '7');
  await expect.poll(() => state.item.buyPrices).toEqual([9, 7]);
  await retry.click();
  await expect.poll(() => state.item.buyPrices).toEqual([8.5, 7]);
});

test('tras borrar en Ajustes la lista abierta, «Atrás» cierra Ajustes y no sale de la app', async ({ page }) => {
  await own(page);
  await page.goto('/cartera');
  await page.goto('/lista/1');
  await page.locator('button[title="Ajustes"]:visible').click();
  const settings = page.getByRole('dialog', { name: /^(Ajustes|Listas)$/ });
  await settings.getByRole('tab', { name: /Listas/ }).or(settings.getByRole('button', { name: /^Listas/ })).first().click();
  await settings.getByRole('button', { name: /Borrar.*Mi lista/ }).click();
  await page.getByRole('button', { name: 'Borrar lista', exact: true }).click();
  await expect(page).toHaveURL(/\/lista\/2$/);
  await expect(settings).toBeVisible();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (history.state as { dlg?: number }).dlg)).toBeGreaterThan(0);
  while (await settings.count()) {
    await page.goBack();
    await page.waitForTimeout(300);
  }
  await expect(page).toHaveURL(/\/lista\/2$/);
  expect(await page.evaluate(() => (history.state as { dlg?: number }).dlg ?? 0)).toBe(0);
});

test('«Compra» en la ficha dice que está ocupada mientras llega la cartera', async ({ page }) => {
  const { state } = await own(page);
  let go = () => {};
  state.holdPortfolio = new Promise((done) => { go = done; });
  await page.goto('/lista/1');
  await page.locator('.name-btn').first().click();
  const buy = page.getByRole('button', { name: 'Compra', exact: true }).and(page.locator('.xp__tools .btn'));
  await buy.click();
  await expect(buy).toHaveAttribute('aria-busy', 'true');
  go();
  await expect(page.getByRole('dialog', { name: 'Nueva operación' })).toBeVisible();
  await expect(buy).not.toHaveAttribute('aria-busy');
});

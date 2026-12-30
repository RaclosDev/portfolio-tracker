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

test('en la tabla, cambiar un precio no deshace el que acaba de cambiar otro dispositivo, y «Deshacer» tampoco', async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil se edita en la ficha');
  const { state } = await own(page);
  state.item.buyPrices = [9, 8];
  await page.goto('/lista/1');
  await page.getByRole('button', { name: /^Cambiar compra 1/ }).click();
  await page.locator('.cell-input').fill('8,5');
  state.item.buyPrices = [9, 7];
  await page.keyboard.press('Enter');
  await expect.poll(() => state.item.buyPrices).toEqual([8.5, 7]);
  const undo = page.locator('.toast').getByRole('button', { name: 'Deshacer' });
  await expect(undo).toBeVisible();
  // El otro lo quita: ya no hay nada que devolver.
  state.item.buyPrices = [7];
  await undo.click();
  await expect(undo).toHaveCount(0);
  expect(state.item.buyPrices).toEqual([7]);
});

test('en la ficha, lo mismo; y si el otro quita el valor, lo escrito sigue y se dice al guardar', async ({ page }) => {
  const { s, state } = await own(page);
  state.item.buyPrices = [9, 8];
  let gone = false;
  let cut = false;
  const answer = s.intercept!;
  s.intercept = async (route, path, method) => {
    if (cut && path.startsWith('/api/lists/1')) await route.abort();
    else if (gone && path === '/api/items/7') await route.fulfill({ status: 404, json: { error: 'Valor no encontrado.' } });
    else if (gone && path === '/api/items') await route.fulfill({ json: [] });
    else if (gone && path.startsWith('/api/lists/1')) await route.fulfill({ json: { list: state.lists[0], fx: { EUR: 1 }, settings: SETTINGS, generatedAt: new Date().toISOString(), rows: [] } });
    else return answer(route, path, method);
    return true;
  };
  await page.goto('/lista/1');
  await page.locator('.name-btn').first().click();
  const sheet = page.locator('form.sheet');
  const edit = sheet.getByRole('button', { name: /^Editar precios/ });
  const save = sheet.getByRole('button', { name: 'Guardar', exact: true });
  const first = sheet.locator('[data-field="l0"]');
  await edit.click();
  await first.fill('8,5');
  state.item.buyPrices = [9, 7];
  await save.click();
  await expect.poll(() => state.item.buyPrices).toEqual([8.5, 7]);

  await edit.click();
  await first.fill('6');
  gone = true;
  await page.waitForResponse((r) => r.url().includes('/api/lists/1/watchlist'));
  await page.waitForResponse((r) => r.url().includes('/api/lists/1/watchlist'));
  await expect(first).toHaveValue('6');
  await save.click();
  await expect(sheet.getByRole('alert')).toHaveText('Valor no encontrado.');
  await expect(first).toHaveValue('6');
  // Al cancelar se cierra ya, sin esperar a otra lista.
  cut = true;
  await sheet.getByRole('button', { name: 'Cancelar', exact: true }).first().click();
  await expect(page.locator('.name-btn')).toHaveCount(0);
});

test('en la ficha, bajar los tres precios dos puestos guarda lo escrito', async ({ page }) => {
  const { state } = await own(page);
  state.item.buyPrices = [9, 8, 7];
  await page.goto('/lista/1');
  await page.locator('.name-btn').first().click();
  const sheet = page.locator('form.sheet');
  await sheet.getByRole('button', { name: /^Editar precios/ }).click();
  for (const [i, v] of ['7', '6', '5'].entries()) await sheet.locator(`[data-field="l${i}"]`).fill(v);
  await sheet.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(page.locator('.toast', { hasText: 'cambios guardados' })).toBeVisible();
  expect(state.item.buyPrices).toEqual([7, 6, 5]);
});

test('una errata corregida enseguida, con el primer envío perdido, no deja un precio de más ni un error', async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil se edita en la ficha');
  const { s, state } = await own(page);
  const answer = s.intercept!;
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  let first = true;
  s.intercept = async (route, path, method) => {
    if (first && method === 'PATCH' && path === '/api/items/7') { first = false; await held; await route.abort(); return true; }
    return answer(route, path, method);
  };
  await page.goto('/lista/1');
  for (const value of ['0,85', '8,5']) {
    await page.getByRole('button', { name: /^Cambiar compra 1/ }).click();
    await page.locator('.cell-input').fill(value);
    await page.keyboard.press('Enter');
  }
  release();
  await expect(page.locator('.toast', { hasText: 'cambiada' })).toBeVisible();
  await expect(page.locator('.toast')).toHaveCount(1);
  expect(state.item.buyPrices).toEqual([8.5]);
});

test('con dos precios sin guardar, «Reintentar» guarda los dos; y el aviso se va si se vuelve a escribir ese precio', async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil se edita en la ficha');
  const { s, state } = await own(page);
  state.item.buyPrices = [9, 8];
  const answer = s.intercept!;
  let fail = true;
  s.intercept = async (route, path, method) => {
    if (fail && method === 'PATCH' && path === '/api/items/7') { await route.abort(); return true; }
    return answer(route, path, method);
  };
  await page.goto('/lista/1');
  const change = async (n: number, value: string) => {
    await page.getByRole('button', { name: new RegExp(`^Cambiar compra ${n}`) }).click();
    await page.locator('.cell-input').fill(value);
    await page.keyboard.press('Enter');
  };
  const retry = page.locator('.toast').getByRole('button', { name: 'Reintentar' });
  const back = page.getByRole('button', { name: /^Cambiar compra 1: 9,00/ });
  await change(1, '8,5');
  await expect(retry).toBeVisible();
  await expect(back).toBeVisible();
  await change(2, '7');
  await expect(page.getByRole('button', { name: /^Cambiar compra 2: 8,00/ })).toBeVisible();
  await expect(retry).toHaveCount(1);
  fail = false;
  await retry.click();
  await expect.poll(() => state.item.buyPrices).toEqual([8.5, 7]);

  fail = true;
  await change(1, '6,5');
  await expect(retry).toBeVisible();
  fail = false;
  await change(1, '7,5');
  await expect.poll(() => state.item.buyPrices).toEqual([7.5, 7]);
  await expect(retry).toHaveCount(0);
});

for (const by of ['la ficha', '«Editar»', 'la ficha, quitándolo'] as const) test(`el aviso de un precio sin guardar se va al guardar ese precio desde ${by}`, async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil se edita en la ficha');
  const { s, state } = await own(page);
  state.item.buyPrices = [9, 8];
  const answer = s.intercept!;
  let fail = true;
  s.intercept = async (route, path, method) => {
    if (fail && method === 'PATCH' && path === '/api/items/7') { await route.abort(); return true; }
    if (path === '/api/market/quote/SAN.MC') { await route.fulfill({ json: { symbol: 'SAN.MC', name: 'Banco Santander', price: 10, currency: 'EUR', quoteType: 'EQUITY', fetchedAt: new Date().toISOString(), stale: false } }); return true; }
    return answer(route, path, method);
  };
  await page.goto('/lista/1');
  await page.getByRole('button', { name: /^Cambiar compra 1/ }).click();
  await page.locator('.cell-input').fill('8,5');
  await page.keyboard.press('Enter');
  const retry = page.locator('.toast').getByRole('button', { name: 'Reintentar' });
  await expect(retry).toBeVisible();
  fail = false;
  /** Guarda desde la ficha (o el diálogo) el precio de esa casilla. */
  const put = async (n: number, value: string) => {
    if (by === '«Editar»') {
      await page.getByRole('button', { name: 'Editar Banco Santander' }).click();
      await page.locator(`#lvl${n}`).fill(value);
      await page.getByRole('dialog').getByRole('button', { name: 'Guardar', exact: true }).click();
    } else {
      if (!await page.locator('.xp').count()) await page.locator('.name-btn').first().click();
      await page.getByRole('button', { name: /^Editar precios/ }).click();
      await page.locator(`[data-field="l${n}"]`).fill(value);
      await page.locator('.sheet__save').click();
    }
  };
  // Otro precio del mismo valor no lo quita: el primero sigue sin guardarse.
  await put(1, '7');
  await expect.poll(() => state.item.buyPrices).toEqual([9, 7]);
  await expect(retry).toBeVisible();
  if (by === 'la ficha, quitándolo') {
    await put(0, '');
    await expect.poll(() => state.item.buyPrices).toEqual([7]);
  } else {
    await put(0, '8,8');
    await expect.poll(() => state.item.buyPrices).toEqual([8.8, 7]);
  }
  await expect(retry).toHaveCount(0);
});

test('recargar mientras se guarda un precio de la tabla lo pregunta el navegador, y ya guardado no', async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil se edita en la ficha');
  const { s, state } = await own(page);
  const answer = s.intercept!;
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  let hold = false;
  s.intercept = async (route, path, method) => {
    if (hold && path === '/api/items') await held;
    return answer(route, path, method);
  };
  const asked: string[] = [];
  page.on('dialog', (d) => { asked.push(d.type()); void d.dismiss(); });
  await page.goto('/lista/1');
  await page.getByRole('button', { name: /^Cambiar compra 1/ }).click();
  await page.locator('.cell-input').fill('8,5');
  hold = true;
  await page.keyboard.press('Enter');
  await page.evaluate(() => { location.reload(); });
  await expect.poll(() => asked).toEqual(['beforeunload']);
  release();
  await expect.poll(() => state.item.buyPrices).toEqual([8.5]);
  await expect(page.locator('.toast', { hasText: 'cambiada' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: /^Cambiar compra 1: 8,50/ })).toBeVisible();
  expect(asked).toHaveLength(1);
});

test('mientras se reintenta un precio se ve el nuevo; si el valor ya no está, se dice sin ofrecer otro intento', async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil se edita en la ficha');
  const { s, state } = await own(page);
  const answer = s.intercept!;
  let mode: 'cut' | 'slow' | 'gone' = 'cut';
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  s.intercept = async (route, path, method) => {
    if (!path.startsWith('/api/items')) return answer(route, path, method);
    if (mode === 'cut' && method === 'PATCH') { await route.abort(); return true; }
    if (mode === 'slow') await held;
    if (mode === 'gone') { await route.fulfill(method === 'GET' ? { json: [] } : { status: 404, json: { error: 'Valor no encontrado.' } }); return true; }
    return answer(route, path, method);
  };
  await page.goto('/lista/1');
  const change = async (value: string) => {
    await page.getByRole('button', { name: /^Cambiar compra 1/ }).click();
    await page.locator('.cell-input').fill(value);
    await page.keyboard.press('Enter');
  };
  await change('8,5');
  const retry = page.locator('.toast').getByRole('button', { name: 'Reintentar' });
  await expect(retry).toBeVisible();
  await expect(page.getByRole('button', { name: /^Cambiar compra 1: 9,00/ })).toBeVisible();
  mode = 'slow';
  await retry.click();
  await expect(page.getByRole('button', { name: /^Cambiar compra 1: 8,50/ })).toBeVisible({ timeout: 1000 });
  release();
  await expect.poll(() => state.item.buyPrices).toEqual([8.5]);
  mode = 'gone';
  await change('8');
  await expect(page.locator('.toast', { hasText: 'Valor no encontrado.' })).toBeVisible();
  await expect(retry).toHaveCount(0);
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

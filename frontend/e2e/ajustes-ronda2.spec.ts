import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS, type Server } from './mockServer';

/* Ajustes: dos dispositivos a la vez, la divisa base fuera de euros y lo que se veía mal en sus apartados. */
type Json = Record<string, unknown>;
const dialog = (page: Page) => page.locator('dialog.dialog--settings');
const LIST = { id: 1, name: 'Mi lista', itemCount: 0 };
const isBlock = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

/** Un servidor que guarda los ajustes y los mezcla clave a clave, como el de verdad. `saved` es lo guardado. */
function live(s: Server, own: Json = {}, extra?: (path: string, url: URL) => unknown) {
  const state = { saved: { ...structuredClone(SETTINGS), ...own } as Json };
  const rates: Record<string, Json> = { EUR: { USD: 1.09 }, GBP: { USD: 1.27, EUR: 1.17 } };
  s.intercept = async (route, path, method) => {
    const json = async (data: unknown) => { await route.fulfill({ json: data }); return true; };
    const url = new URL(route.request().url());
    const fx = rates[state.saved.baseCurrency as string]!;
    const watchlist = () => ({ list: LIST, rows: [], fx: { EUR: fx.EUR ?? 1 }, settings: state.saved, generatedAt: new Date().toISOString() });
    const mine = extra?.(path, url);
    if (mine !== undefined) return json(mine);
    if (path === '/api/bootstrap') {
      return json({ settings: state.saved, lists: [LIST], visited: [], touchedOrders: [], listId: 1, watchlist: watchlist(), prefs: {},
        portfolio: { ...portfolio(s), fx: { EUR: 1, USD: 1.09 } } });
    }
    if (path === '/api/portfolio') return json({ ...portfolio(s), fx: { EUR: 1, USD: 1.09 } });
    if (path === '/api/portfolio/quotes') return json({ quotes: {}, fx: { EUR: 1, USD: 1.09 }, generatedAt: new Date().toISOString() });
    if (path.endsWith('/watchlist')) return json(watchlist());
    if (path === '/api/market/fx') return json(rates[url.searchParams.get('base') ?? state.saved.baseCurrency as string]);
    if (path !== '/api/settings') return false;
    if (method === 'PATCH') {
      const patch = route.request().postDataJSON() as Json;
      for (const [k, v] of Object.entries(patch)) state.saved = { ...state.saved, [k]: isBlock(v) ? { ...state.saved[k] as Json, ...v } : v };
    }
    return json(state.saved);
  };
  return state;
}
const open = (page: Page) => page.getByRole('button', { name: 'Ajustes', exact: true }).first().click();
async function go(page: Page, section: string) {
  const back = dialog(page).getByRole('button', { name: 'Volver', exact: true });
  if (await back.isVisible()) await back.click();
  await dialog(page).locator(`[data-section="${section}"]`).click();
}
const save = (page: Page) => dialog(page).getByRole('button', { name: 'Guardar', exact: true }).click();
const patches = (s: Server) => s.calls.filter((c) => c.path === '/api/settings' && c.method === 'PATCH').map((c) => c.body);
const near = (page: Page) => dialog(page).getByRole('switch', { name: 'Avisar muy cerca de la compra' });
const weekend = (page: Page) => dialog(page).getByRole('switch', { name: 'Saltar fin de semana' });

test('guardar no deshace lo cambiado en otro dispositivo dentro del mismo bloque', async ({ page }) => {
  const s = await mockServer(page);
  const state = live(s);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Ajustes', exact: true }).first()).toBeVisible();
  // El otro dispositivo cambia un aviso con esta app ya abierta: al abrir Ajustes se ve como está ahora.
  state.saved = { ...state.saved, notifications: { ...SETTINGS.notifications, skipWeekends: false } };
  await open(page);
  await go(page, 'notificaciones');
  await expect(weekend(page)).not.toBeChecked();
  await expect(dialog(page).getByRole('button', { name: 'Guardar', exact: true })).toHaveCount(0);
  // Y otro más mientras se edita aquí: se guarda solo lo tocado.
  state.saved = { ...state.saved, notifications: { ...state.saved.notifications as Json, orders: false } };
  await near(page).uncheck({ force: true });
  await save(page);
  await expect(dialog(page)).toHaveCount(0);
  expect(patches(s)).toEqual([{ notifications: { near: false, sellNear: true } }]);
  expect(state.saved.notifications).toMatchObject({ near: false, skipWeekends: false, orders: false });
});

test('con cambios sin guardar, lo que llega del servidor no pisa lo escrito', async ({ page }) => {
  const s = await mockServer(page);
  const state = live(s);
  let release = () => {};
  const wait = new Promise<void>((done) => { release = done; });
  const normal = s.intercept!;
  s.intercept = async (route, path, method) => {
    if (path === '/api/settings' && method === 'GET') await wait;
    return normal(route, path, method);
  };
  await page.goto('/');
  await open(page);
  await go(page, 'general');
  await dialog(page).getByLabel('Importe por defecto').fill('');
  await go(page, 'tema');
  await dialog(page).getByLabel('Tema', { exact: true }).selectOption('dark');
  await go(page, 'etiquetas');
  await dialog(page).getByLabel('Nombre de la etiqueta «ETF»').fill('Fondo');
  state.saved = { ...state.saved, defaultInvest: 9000, refreshSeconds: 90, theme: 'light', tagNames: { ...SETTINGS.tagNames, equity: 'Valor', etf: 'XX' } };
  release();
  await expect(dialog(page).getByLabel('Nombre de la etiqueta «Acción»')).toHaveValue('Valor');
  await expect(dialog(page).getByLabel('Nombre de la etiqueta «ETF»')).toHaveValue('Fondo');
  // La vista previa del tema sigue siendo la elegida aquí.
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await go(page, 'general');
  await expect(dialog(page).getByLabel('Importe por defecto')).toHaveValue('');
  await expect(dialog(page).getByLabel('Segundos entre actualizaciones')).toHaveValue('90');
  await dialog(page).getByLabel('Importe por defecto').fill('3000');
  await save(page);
  await expect(dialog(page)).toHaveCount(0);
  expect(patches(s)).toEqual([{ defaultInvest: 3000, theme: 'dark', tagNames: { etf: 'Fondo' } }]);
});

test('vaciar un nombre y «Volver a las de serie» siguen devolviendo el valor de serie', async ({ page }) => {
  const s = await mockServer(page);
  const state = live(s, { tagNames: { equity: 'Valor', etf: 'Fondo', muted: 'Sin avisos' }, colors: { equity: '#112233' } });
  await page.goto('/');
  await open(page);
  await go(page, 'etiquetas');
  await dialog(page).getByLabel('Nombre de la etiqueta «Acción»').fill('');
  await save(page);
  await expect(dialog(page)).toHaveCount(0);
  expect(state.saved.tagNames).toEqual({ equity: 'ACC', etf: 'Fondo', muted: 'Sin avisos' });
  await open(page);
  await go(page, 'etiquetas');
  await dialog(page).getByRole('button', { name: 'Volver a las de serie' }).click();
  await save(page);
  await expect(dialog(page)).toHaveCount(0);
  expect(patches(s)).toEqual([{ tagNames: { equity: 'ACC' } }, { tagNames: { etf: 'ETF' }, colors: { equity: '#64748b' } }]);
});

test('con otra divisa base, la cabecera de Cartera enseña los cambios del euro', async ({ page, isMobile }) => {
  test.skip(isMobile, 'los cambios solo salen en la cabecera de escritorio');
  live(await mockServer(page), { baseCurrency: 'GBP' });
  await page.goto('/cartera');
  await expect(page.locator('.chip').filter({ hasText: '/' })).toHaveText(['EUR/USD 1,0900']);
});

test('tras cambiar la divisa base, «Añadir valor» calcula con el cambio de ahora', async ({ page, isMobile }) => {
  test.skip(isMobile, 'el cálculo es el mismo');
  const s = await mockServer(page);
  const quote = { symbol: 'CVX', name: 'Chevron', price: 100, currency: 'USD', quoteType: 'EQUITY' };
  live(s, {}, (path) => path === '/api/market/quote/CVX' ? quote
    : path === '/api/market/search' ? [{ symbol: 'CVX', name: 'Chevron', exchange: 'NYSE', quoteType: 'EQUITY', type: 'EQUITY' }] : undefined);
  await page.goto('/');
  // 2.500 al cambio, entre 100 $: las acciones propuestas.
  const shares = async (expected: string) => {
    await page.getByRole('button', { name: 'Añadir el primer valor' }).click();
    const form = page.locator('dialog[open]').last();
    await form.getByRole('combobox').first().fill('CVX');
    await form.getByRole('option').first().click();
    await form.locator('#lvl0').fill('100');
    if (!(await form.locator('#sh').isVisible())) await form.locator('summary').first().click();
    await expect(form.locator('.field:has(#sh) .field__help')).toHaveText(expected);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Descartar', exact: true }).click();
  };
  await shares('Automático (27,25)');
  await open(page);
  await dialog(page).getByLabel('Divisa base').selectOption('GBP');
  await save(page);
  await expect(dialog(page)).toHaveCount(0);
  await shares('Automático (31,75)');
});

const DEVICES = [
  { id: 1, label: 'Chrome en Windows', endpointHost: 'fcm', createdAt: '2026-10-01T10:00:00Z', lastOkAt: null },
  { id: 2, label: 'Chrome en Windows', endpointHost: 'fcm', createdAt: '2026-11-05T10:00:00Z', lastOkAt: null },
];
const fixed = (path: string) => path === '/api/push/key' ? { publicKey: 'BA', enabled: true }
  : path === '/api/push/devices' ? DEVICES
  : path === '/api/snapshots' ? [1, 2].map((id) => ({ id, createdAt: `2026-12-2${id}T10:00:00Z`, reason: 'diaria', items: 1, operations: 1 }))
  : undefined;

test('«Enviar prueba» queda separado de los dispositivos y cada botón repetido dice de qué es', async ({ page, isMobile }) => {
  live(await mockServer(page), {}, fixed);
  await page.goto('/');
  await open(page);
  await go(page, 'notificaciones');
  const test_ = (await dialog(page).getByRole('button', { name: 'Enviar prueba' }).boundingBox())!;
  const list = (await dialog(page).locator('.list-admin').boundingBox())!;
  expect(list.y - test_.y - test_.height).toBeGreaterThanOrEqual(12);
  await expect(dialog(page).getByRole('button', { name: 'Quitar «Chrome en Windows», desde el 1/10/2026' })).toHaveText('Quitar');
  await expect(dialog(page).getByRole('button', { name: 'Quitar «Chrome en Windows», desde el 5/11/2026' })).toHaveText('Quitar');
  await go(page, 'listas');
  await expect(dialog(page).getByRole('button', { name: 'Renombrar «Mi lista»' })).toHaveText('Renombrar');
  await expect(dialog(page).getByRole('button', { name: 'Borrar «Mi lista»' })).toHaveText('Borrar');
  await go(page, 'copias');
  await expect(dialog(page).getByRole('button', { name: /^Descargar la copia del 21 dic 2026/ })).toHaveText('Descargar');
  await expect(dialog(page).getByRole('button', { name: /^Restaurar la copia del 22 dic 2026/ })).toHaveText('Restaurar');
  if (isMobile) return;
  const account = dialog(page).locator('.settings__account');
  await expect(account).not.toHaveAttribute('aria-current');
  await account.click();
  await expect(account).toHaveAttribute('aria-current', 'page');
  await expect(dialog(page).locator('nav [aria-current]')).toHaveCount(1);
});

test('el campo del nombre de una etiqueta no encoge al escribir y los umbrales no parten el «%»', async ({ page, isMobile }) => {
  live(await mockServer(page), { fontSize: 'xlarge' });
  await page.goto('/');
  for (const width of isMobile ? [360, 412] : [768, 1000, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    await go(page, 'etiquetas');
    const field = dialog(page).getByLabel('Nombre de la etiqueta «Acción»');
    const before = (await field.boundingBox())!;
    await field.fill('MMMMMMMMMMMMMMMM');
    expect((await field.boundingBox())!.width).toBeCloseTo(before.width, 0);
    expect(before.width).toBeGreaterThan(130);
    expect(await dialog(page).locator('.settings__panel').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
    await go(page, 'estados');
    // «0 % a» cabe entero en una línea del texto.
    expect(await dialog(page).locator('.bands__range-text').filter({ hasText: 'Le falta de' }).evaluateAll((els) => els.map((e) => {
      const text = Array.from(e.childNodes, (n) => n as Text);
      const range = document.createRange();
      range.setStart(text[1]!, 0);
      range.setEnd(text.at(-1)!, text.at(-1)!.length);
      return new Set(Array.from(range.getClientRects(), (r) => Math.round(r.top))).size;
    }))).toEqual([1, 1, 1]);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Descartar', exact: true }).click();
    await expect(dialog(page)).toHaveCount(0);
  }
});

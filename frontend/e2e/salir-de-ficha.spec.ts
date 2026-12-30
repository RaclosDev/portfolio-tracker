import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS, TODAY } from './mockServer';

/* Salir de una ficha: lo escrito se pregunta por cualquier camino, y la lista vuelve a su orden. */

async function dosListas(page: Page) {
  const s = await mockServer(page);
  // [id, lista, nombre, lo que falta hasta la compra]: el orden de alta no es el de cercanía.
  let values: [number, number, string, number][] = [[1, 1, 'Acerinox', 0.3], [2, 1, 'Bankinter', 0.01], [3, 1, 'Cellnex', 0.15], [4, 2, 'Danone', 0.25], [5, 2, 'Enagás', 0.02], [6, 2, 'Ferrovial', 0.12]];
  let alert = { itemId: 5, symbol: 'ENAG.MC', title: 'Enagás: en zona de compra' };
  const day = { time: `${TODAY}T08:00:00Z` };
  const lists = () => [1, 2].map((id) => ({ id, name: id === 1 ? 'Bolsa' : 'Dividendos', itemCount: values.filter((v) => v[1] === id).length }));
  const row = ([id, listId, name, gap]: (typeof values)[number]) => {
    const price = 10 * (1 - gap);
    const status = gap <= 0.05 ? 'veryNear' : gap <= 0.1 ? 'near' : 'veryFar';
    return {
      item: { id, listId, symbol: `${name.slice(0, 4).toUpperCase()}.MC`, ticker: null, isin: null, name, buyPrices: [price], brokerTarget: null, brokerName: null, investAmount: null, sharesOverride: null, orderActive: false, orderPrice: null, orderUntil: null, sellPrices: [], sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null, notes: null, mutedUntil: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
      quote: { symbol: `${name.slice(0, 4).toUpperCase()}.MC`, name, price: 10, changePct: 0.012, currency: 'EUR', quoteType: 'EQUITY', marketState: 'REGULAR', priceTime: id === 1 ? day.time : `${TODAY}T08:00:00Z`, fetchedAt: new Date().toISOString(), stale: false },
      targets: null,
      metrics: { levels: [{ price, distancePct: -gap, status }], status, nearestDistancePct: -gap, fxRate: 1, investAmount: 2500, sharesCalc: 250, shares: 250, entryPrice: price, netNative: 2500, netBase: 2500, diffBase: 0, upsideBrokerPct: null, upsideConsensusPct: null, orderDaysLeft: null, orderExpired: false, sellLevels: [], sellStatus: 'unknown', sellNearestDistancePct: null, sellOrderDaysLeft: null, sellOrderExpired: false },
    };
  };
  s.intercept = async (route, path, method) => {
    const json = async (data: unknown) => { await route.fulfill({ json: data }); return true; };
    if (path === '/api/bootstrap') { await route.fulfill({ status: 500, json: {} }); return true; }
    if (path === '/api/lists') return json(lists());
    const list = Number(/^\/api\/lists\/(\d)\/watchlist$/.exec(path)?.[1]);
    if (list) return json({ list: lists()[list - 1], fx: { EUR: 1 }, settings: SETTINGS, generatedAt: new Date().toISOString(), rows: values.filter((v) => v[1] === list).map(row) });
    if (path === '/api/items') return json(values.map((v) => row(v).item));
    if (path === '/api/market/search') return json(values.map((v) => ({ symbol: row(v).item.symbol, name: v[2], exchange: 'BME', type: 'EQUITY', isin: null })));
    if (path === '/api/visited') return json([]);
    if (path.startsWith('/api/market/targets')) return json({ targets: null });
    const quoted = /^\/api\/market\/quotes?\/(.+)$/.exec(path)?.[1];
    if (quoted) return json(values.map((v) => row(v).quote).find((x) => x.symbol === decodeURIComponent(quoted)) ?? null);
    const item = Number(/^\/api\/items\/(\d)$/.exec(path)?.[1]);
    if (item && method === 'DELETE') { values = values.filter((v) => v[0] !== item); await route.fulfill({ status: 204 }); return true; }
    if (path === '/api/portfolio') {
      const p = portfolio(s);
      return json({ ...p, instruments: p.instruments.map((i) => ({ ...i, symbol: 'CELL.MC' })), quotes: { 'CELL.MC': row([3, 1, 'Cellnex', 0.15]).quote } });
    }
    if (path === '/api/alerts') return json([{ at: new Date().toISOString(), kind: 'reached', body: 'Cotiza a 10 €.', host: 'servidor', ...alert }]);
    return false;
  };
  return { s, day, avisa: (a: typeof alert) => { alert = a; }, near: (id: number, gap: number) => { values = values.map((v) => (v[0] === id ? [v[0], v[1], v[2], gap] : v)); } };
}

const names = (page: Page) => page.locator('tr.row .name-btn__text');
const abre = (page: Page, name: string) => page.locator('tr.row .name-btn').filter({ hasText: name }).click();
const ask = (page: Page) => page.getByRole('dialog', { name: '¿Descartar los cambios?' });
const irALista = async (page: Page, name: string) => {
  await page.locator('.list-menu__toggle').click();
  await page.locator('.list-menu__item').filter({ hasText: name }).click();
};

test('con una ficha abierta, la otra lista sale en su orden', async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil la ficha ocupa la pantalla');
  await dosListas(page);
  await page.goto('/lista/1');
  await expect(names(page)).toHaveText(['Bankinter', 'Cellnex', 'Acerinox']);
  await abre(page, 'Cellnex');
  await irALista(page, 'Dividendos');
  await expect(names(page)).toHaveText(['Enagás', 'Ferrovial', 'Danone']);
});

test('al quitar un valor desde su ficha, los demás vuelven a colocarse', async ({ page }) => {
  const { near } = await dosListas(page);
  await page.goto('/lista/1');
  await abre(page, 'Cellnex');
  await page.locator('.xp').getByRole('button', { name: /^Editar precios/ }).click();
  await page.locator('.sheet__more').click();
  near(1, 0.005);
  await page.getByRole('button', { name: 'Quitar de la lista' }).click();
  await expect(names(page)).toHaveText(['Acerinox', 'Bankinter']);
});

test('cambiar de lista, ir a Cartera o abrir un aviso preguntan una vez si hay algo escrito', async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil la ficha ocupa la pantalla');
  const { s } = await dosListas(page);
  await page.goto('/lista/1');
  await abre(page, 'Cellnex');
  await page.locator('.xp').getByRole('button', { name: /^Editar precios/ }).click();
  const notes = page.locator('.xp [data-field=notes]');
  await notes.fill('Esperar a marzo');
  const ways = [
    () => irALista(page, 'Dividendos'),
    () => page.locator('.topbar [data-tour=portfolio]').click(),
    async () => { await page.getByRole('button', { name: 'Avisos', exact: true }).first().click(); await page.locator('.alert-row').click(); },
    () => page.goBack(),
  ];
  for (const go of ways) {
    await go();
    await ask(page).getByRole('button', { name: 'Seguir editando' }).click();
    await expect(ask(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/lista\/1$/);
    await expect(notes).toHaveValue('Esperar a marzo');
  }
  // Al aceptar se va, sin otra pregunta, y el aviso abre su ficha.
  await ways[2]!();
  await ask(page).getByRole('button', { name: 'Descartar' }).click();
  await expect(page).toHaveURL(/\/lista\/2$/);
  await expect(page.locator('.xp')).toContainText('Enagás');
  await expect(ask(page)).toHaveCount(0);
  expect(s.calls.some((c) => c.method === 'PATCH' && c.path.startsWith('/api/items'))).toBe(false);
  // Y sin nada escrito no pregunta nadie.
  await irALista(page, 'Bolsa');
  await expect(page).toHaveURL(/\/lista\/1$/);
});

test('en Cartera, cambiar de pestaña con los precios de venta a medias pregunta', async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil la ficha ocupa la pantalla');
  const { s } = await dosListas(page);
  s.ops.push({ id: 1, version: 0, date: '2025-01-10', ticker: 'CELL', type: 'buy', shares: 10, price: 4, fees: 0, fxRate: 1, amountEur: 40, needsReview: false, source: 'manual', broker: null, notes: null });
  await page.goto('/cartera/abiertas');
  await page.locator('[data-row-key="CELL"] .name-btn').click();
  await page.locator('.xp').getByRole('button', { name: 'Editar los precios y la orden de venta' }).click();
  await page.locator('.xp input[inputmode=decimal]').first().fill('19');
  await page.getByRole('tab', { name: 'Registro' }).click();
  await ask(page).getByRole('button', { name: 'Seguir editando' }).click();
  await expect(page).toHaveURL(/\/cartera\/abiertas$/);
  await page.getByRole('tab', { name: 'Registro' }).click();
  await ask(page).getByRole('button', { name: 'Descartar' }).click();
  await expect(page).toHaveURL(/\/cartera\/registro$/);
  await expect(ask(page)).toHaveCount(0);
});

test('buscar algo que no está lo dice también con una ficha abierta', async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil la ficha ocupa la pantalla');
  await dosListas(page);
  await page.goto('/lista/1');
  await abre(page, 'Cellnex');
  const search = page.getByLabel('Buscar en la lista');
  await search.click();
  await page.keyboard.type('acerinox');
  await expect(names(page).filter({ hasText: 'Acerinox' })).toBeVisible();
  await expect(page.getByText(/Sin resultados/)).toHaveCount(0);
  await page.keyboard.type('zzz');
  await expect(page.getByText('Sin resultados para «acerinoxzzz»')).toBeInViewport();
  await expect(search).toBeInViewport();
  await expect(page.locator('.xp')).toHaveCount(1);
});

test('la columna del precio se titula «Hoy» solo si todo es de hoy', async ({ page }) => {
  const { day } = await dosListas(page);
  await page.goto('/lista/1');
  const title = page.locator('.wl-table--watchlist th:is(.col-price, .col-mobile-price):visible');
  await expect(title).toHaveText('Hoy');
  const widths = () => page.locator('.wl-table--watchlist thead tr:last-child th:visible').evaluateAll((x) => x.map((e) => e.getBoundingClientRect().width));
  const before = await widths();
  day.time = '2026-01-02T16:35:00Z';
  await page.reload();
  await expect(title).toHaveText('Última sesión');
  expect(await title.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  for (const [i, w] of (await widths()).entries()) expect(Math.abs(w - before[i]!)).toBeLessThan(30);
});

/*
 * Se pregunta solo por lo que se cierra. Lo escrito: [en la ficha de debajo, en la del buscador]. Por cada salida, cuántas
 * preguntas salen y qué sigue escrito debajo.
 */
const buscador = async (page: Page, name: string) => {
  // Al cerrarse la de antes, el foco vuelve a su sitio y la lista del buscador puede cerrarse.
  await expect(async () => {
    await page.getByPlaceholder('Buscar cualquier valor').click();
    // Vacío antes: repetir el mismo texto no vuelve a abrir la lista.
    await page.getByPlaceholder('Buscar cualquier valor').fill('');
    await page.getByPlaceholder('Buscar cualquier valor').fill(name);
    await page.getByRole('option').filter({ hasText: name }).first().click({ timeout: 1500 });
  }).toPass();
  await expect(page.getByRole('dialog', { name: `Ficha de ${name}` })).toBeVisible();
};
const escribe = async (page: Page, box: string) => {
  await page.locator(`${box} .xp`).getByRole('button', { name: /^Editar precios/ }).click();
  await page.locator(`${box} [data-field=notes]`).fill('Esperar a marzo');
};
const DEBAJO = {
  'la ficha de Vigilar': { open: async (page: Page) => { await page.goto('/lista/1'); await abre(page, 'Cellnex'); await escribe(page, '.row-expand'); }, text: (page: Page) => page.locator('.row-expand [data-field=notes]'), value: 'Esperar a marzo' },
  'la ficha de Cartera': { open: async (page: Page) => {
    await page.goto('/cartera/abiertas');
    await page.locator('[data-row-key="CELL"] .name-btn').click();
    await page.locator('.xp').getByRole('button', { name: 'Editar los precios y la orden de venta' }).click();
    await page.locator('.xp input[inputmode=decimal]').first().fill('19');
  }, text: (page: Page) => page.locator('.xp--cartera input[inputmode=decimal]').first(), value: '19' },
};
const top = (page: Page) => page.locator('dialog[open]').last();
const SALIDAS: [string, (page: Page) => Promise<unknown>][] = [
  ['✕', (page) => top(page).getByRole('button', { name: /^Cerrar/ }).first().click()],
  ['Escape', async (page) => { await top(page).evaluate((e) => (e.querySelector<HTMLElement>('.xp') ?? e as HTMLElement).focus()); await page.keyboard.press('Escape'); }],
  ['Atrás', (page) => page.goBack()],
];

for (const [debajo, { open, text, value }] of Object.entries(DEBAJO)) {
  test(`editando ${debajo}, cerrar lo de encima no pregunta por ella`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'en el móvil la ficha ocupa la pantalla');
    const { s } = await dosListas(page);
    s.ops.push({ id: 1, version: 0, date: '2025-01-10', ticker: 'CELL', type: 'buy', shares: 10, price: 4, fees: 0, fxRate: 1, amountEur: 40, needsReview: false, source: 'manual', broker: null, notes: null });
    await open(page);
    const encima: [string, () => Promise<unknown>][] = [
      ['un valor sin lista', () => buscador(page, 'Danone')],
      ['un diálogo', async () => { await page.getByRole('button', { name: 'Avisos', exact: true }).first().click(); await expect(top(page)).toBeVisible(); }],
    ];
    for (const [que, abrir] of encima) for (const [salida, sale] of SALIDAS) {
      await abrir();
      await sale(page);
      await expect(page.locator('dialog[open]'), `${que}, ${salida}`).toHaveCount(0);
      await expect(text(page), `${que}, ${salida}`).toHaveValue(value);
    }
    // Con algo escrito también en la de encima: pregunta por esa, una vez, y la de debajo sigue igual.
    for (const [salida, sale] of SALIDAS) {
      await buscador(page, 'Cellnex');
      await escribe(page, 'dialog');
      if (salida === 'Atrás') {
        // El primer «Atrás» deja la edición; el segundo cierra la ficha sin más preguntas.
        await page.goBack();
        await ask(page).getByRole('button', { name: 'Seguir editando' }).click();
        await expect(page.locator('dialog [data-field=notes]')).toHaveValue('Esperar a marzo');
        await page.goBack();
        await ask(page).getByRole('button', { name: 'Descartar' }).click();
        await expect(page.locator('dialog [data-field=notes]')).toHaveCount(0);
        await sale(page);
      } else {
        await sale(page);
        await ask(page).getByRole('button', { name: 'Seguir editando' }).click();
        await expect(page.locator('dialog [data-field=notes]')).toHaveValue('Esperar a marzo');
        await sale(page);
        await ask(page).getByRole('button', { name: 'Descartar' }).click();
      }
      await expect(page.locator('dialog[open]'), salida).toHaveCount(0);
      await expect(text(page), salida).toHaveValue(value);
    }
    // Una notificación se lo lleva todo: con la ficha limpia encima, pregunta una vez por la de debajo.
    const aviso = () => page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'notification-open', url: '/lista/2?valor=ENAG.MC' } })));
    await buscador(page, 'Danone');
    await aviso();
    await ask(page).getByRole('button', { name: 'Seguir editando' }).click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(text(page)).toHaveValue(value);
    await aviso();
    await ask(page).getByRole('button', { name: 'Descartar' }).click();
    await expect(page).toHaveURL(/\/lista\/2$/);
    await expect(ask(page)).toHaveCount(0);
    await expect(page.locator('.xp')).toContainText('Enagás');
  });
}

test('abrir un aviso de un valor que los filtros esconden no los quita hasta que se acepta', async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil la ficha ocupa la pantalla');
  const { avisa } = await dosListas(page);
  avisa({ itemId: 1, symbol: 'ACER.MC', title: 'Acerinox: en zona de compra' });
  await page.goto('/lista/1');
  await abre(page, 'Cellnex');
  await escribe(page, '.row-expand');
  const search = page.getByLabel('Buscar en la lista');
  await search.fill('cell');
  await expect(names(page).filter({ hasText: 'Acerinox' })).toHaveCount(0);
  const aviso = async () => { await page.getByRole('button', { name: 'Avisos', exact: true }).first().click(); await page.locator('.alert-row').click(); };
  await aviso();
  await ask(page).getByRole('button', { name: 'Seguir editando' }).click();
  await expect(ask(page)).toHaveCount(0);
  await expect(search).toHaveValue('cell');
  await expect(names(page).filter({ hasText: 'Acerinox' })).toHaveCount(0);
  await expect(page.locator('.row-expand [data-field=notes]')).toHaveValue('Esperar a marzo');
  await aviso();
  await ask(page).getByRole('button', { name: 'Descartar' }).click();
  await expect(search).toHaveValue('');
  await expect(page.locator('.xp')).toHaveCount(1);
  await expect(page.locator('.row-expand .xp')).toContainText('Detalle de Acerinox');
  await expect(ask(page)).toHaveCount(0);
});

test('salir del buscador y volver enseguida no cierra la lista de lo que se escribe', async ({ page, isMobile }) => {
  test.skip(isMobile, 'en el móvil, salir del buscador lo recoge');
  await dosListas(page);
  await page.goto('/lista/1');
  const box = page.getByPlaceholder('Buscar cualquier valor');
  await box.click();
  await box.evaluate((e: HTMLInputElement) => { e.blur(); e.focus(); });
  await box.fill('Danone');
  await expect(page.getByRole('option').filter({ hasText: 'Danone' }).first()).toBeVisible();
  await page.waitForTimeout(200);
  await expect(page.getByRole('option').filter({ hasText: 'Danone' }).first()).toBeVisible();
});

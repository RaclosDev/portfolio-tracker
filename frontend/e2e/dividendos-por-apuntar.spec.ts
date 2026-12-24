import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, TODAY, type Op } from './mockServer';

const ago = (days: number) => new Date(Date.parse(TODAY) - days * 86_400_000).toISOString().slice(0, 10);
const op = (id: number, days: number, ticker: string, type: string, extra: object = {}): Op => ({
  id, version: 0, date: ago(days), ticker, type, shares: null, price: null, fees: 0, fxRate: 1, amountEur: 0, withholdingEs: null, withholdingForeign: null,
  splitRatio: null, needsReview: false, source: 'manual', sourceRef: null, lotRef: null, dayOrder: null, broker: 'ING', notes: null, ...extra,
});
const buy = (id: number, ticker: string, shares: number, extra: object = {}) => op(id, 300, ticker, 'buy', { shares, price: 50, amountEur: shares * 50, ...extra });

const NAMES: Record<string, string> = { KO: 'Coca-Cola', PEP: 'PepsiCo', IBE: 'Iberdrola' };
interface Options { splits?: object[]; rate?: number | null; paid?: Record<string, number>; /** Los splits no llegan hasta entonces. */ until?: Promise<void> }
async function open(page: Page, ops: Op[], { splits = [], rate = 1.05, paid = { KO: 20 }, until }: Options = {}) {
  const s = await mockServer(page);
  s.ops.push(...ops);
  const fx: string[] = [];
  const prefs: Record<string, unknown>[] = [];
  let saved: Record<string, unknown> = {};
  const view = () => {
    const p = portfolio(s);
    return {
      ...p, fx: { EUR: 1, USD: 2 }, // el de hoy, muy distinto: no puede acabar en el bruto
      instruments: p.instruments.map((i) => ({ ...i, symbol: i.ticker, name: NAMES[i.ticker], currency: i.ticker === 'IBE' ? 'EUR' : 'USD' })),
      quotes: Object.fromEntries(p.instruments.map((i) => [i.ticker, { symbol: i.ticker, name: NAMES[i.ticker], price: 60, currency: i.ticker === 'IBE' ? 'EUR' : 'USD', quoteType: 'EQUITY' }])),
    };
  };
  s.intercept = async (route, path, method) => {
    const json = async (data: unknown) => { await route.fulfill({ json: data }); return true; };
    if (path === '/api/bootstrap') { await route.fulfill({ status: 500, json: {} }); return true; }
    if (path === '/api/portfolio') return json(view());
    if (path === '/api/portfolio/quotes') return json({ quotes: view().quotes, fx: view().fx, generatedAt: new Date().toISOString() });
    if (path === '/api/portfolio/splits') { await until; return json(splits); }
    if (path === '/api/portfolio/dividends') return json(Object.fromEntries(Object.entries(paid).map(([t, days]) => [t, { dividends: [{ date: ago(days), amount: 0.51 }], stale: false }])));
    if (path === '/api/market/quotes') return json(Object.values(view().quotes));
    if (path === '/api/market/fx') {
      fx.push(new URL(route.request().url()).searchParams.get('date') ?? 'hoy');
      return json(rate == null ? { EUR: 1 } : { EUR: 1, USD: rate });
    }
    if (path === '/api/prefs') {
      if (method === 'PATCH') { const b = route.request().postDataJSON() as Record<string, unknown>; prefs.push(b); saved = { ...saved, ...b }; }
      return json(saved);
    }
    return false;
  };
  await page.goto('/cartera/dividendos');
  await expect(page.getByRole('heading', { name: 'Calendario' })).toBeVisible();
  return { s, fx, prefs };
}
const title = (page: Page) => page.getByRole('heading', { name: 'Por apuntar' });
const rows = (page: Page) => page.getByRole('button', { name: /^Apuntar dividendo de/ });

test('un dividendo sin apuntar abre la operación rellena, sin fecha de cobro, y al guardarla desaparece', async ({ page }) => {
  const { s, fx } = await open(page, [buy(1, 'KO', 70), op(2, 200, 'KO', 'dividend', { amountEur: 30 })]);
  await expect(page.locator('.dividend-calendar h3').first()).toHaveText('Por apuntar');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toHaveAccessibleName(/^Apuntar dividendo de Coca-Cola, \d+ [a-z]+$/);
  await expect(rows(page)).toContainText('34,00');
  // El cambio, solo el del día ex.
  expect([...new Set(fx)]).toEqual([ago(20)]);

  await rows(page).click();
  const dialog = page.getByRole('dialog', { name: 'Nueva operación' });
  await expect(dialog.getByRole('button', { name: 'Dividendo', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByRole('strong')).toBeVisible();
  await expect(dialog.getByLabel('Bróker')).toHaveValue('ING');
  await expect(dialog.getByLabel('Importe bruto')).toHaveValue('34,00');
  await expect(dialog.getByLabel('Retención España')).toHaveValue('');
  const date = dialog.locator('#op-date');
  await expect(date).toHaveText('Sin fecha');
  await expect(date).toBeFocused();

  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog.getByText('Elige la fecha.')).toBeVisible();
  await expect(date).toBeFocused();
  expect(s.ops).toHaveLength(2);

  await date.click();
  await page.getByRole('button', { name: 'Hoy', exact: true }).click();
  await expect(dialog.getByText('Elige la fecha.')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(s.ops.at(-1)).toMatchObject({ ticker: 'KO', type: 'dividend', date: TODAY, broker: 'ING', amountEur: 34, withholdingEs: null, withholdingForeign: null });
  await expect(title(page)).toHaveCount(0);
  await expect(page.locator('#dividends-calendar')).toBeFocused();
});

test('ocultar lo quita, guarda la preferencia y pasa el foco; «Deshacer» lo devuelve', async ({ page }) => {
  const { prefs } = await open(page, [buy(1, 'KO', 70), buy(2, 'KO', 10, { broker: 'MyInvestor' }), buy(3, 'PEP', 5), buy(4, 'IBE', 100), op(5, 200, 'KO', 'dividend', { amountEur: 30 })],
    { paid: { KO: 40, PEP: 30, IBE: 20 } });
  // Tres y el resto con un botón.
  await expect(rows(page)).toHaveCount(3);
  await page.getByRole('button', { name: 'Ver más' }).click();
  await expect(rows(page)).toHaveCount(4);
  await expect(rows(page).nth(3)).toBeFocused();
  await expect(rows(page).nth(0)).toHaveAccessibleName(/, ING$/);
  await expect(rows(page).nth(3)).toContainText('51,00');

  await page.getByRole('button', { name: /^Ocultar dividendo de Coca-Cola, .*, ING$/ }).click();
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).first()).toBeFocused();
  await expect(rows(page).first()).toHaveAccessibleName(/^Apuntar dividendo de Coca-Cola, \d+ [a-z]+, MyInvestor$/);
  await expect.poll(() => prefs.at(-1)?.['cartera.dividendos.ocultos']).toEqual([`KO:ing:${ago(40)}`]);
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(rows(page)).toHaveCount(4);
  await expect.poll(() => prefs.at(-1)?.['cartera.dividendos.ocultos']).toEqual([]);
});

test('sin cambio de ese día o con un split sin apuntar, el bruto queda vacío', async ({ page }) => {
  const ops = [buy(1, 'KO', 70), op(2, 200, 'KO', 'dividend', { amountEur: 30 })];
  await open(page, ops, { rate: null });
  await rows(page).click();
  const gross = page.getByRole('dialog', { name: 'Nueva operación' }).getByLabel('Importe bruto');
  await expect(gross).toHaveValue('');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await open(page, ops, { splits: [{ ticker: 'KO', date: ago(10), ratio: 2 }] });
  await expect(rows(page)).toHaveCount(1);
  await page.waitForLoadState('networkidle');
  await rows(page).click();
  await expect(gross).toHaveValue('');
});

test('abierto antes de que lleguen los splits, el bruto se rellena solo, sin mover el foco; lo ya tocado se respeta', async ({ page }) => {
  const ops = [buy(1, 'KO', 70), op(2, 200, 'KO', 'dividend', { amountEur: 30 })];
  const dialog = page.getByRole('dialog', { name: 'Nueva operación' });
  const gross = dialog.getByLabel('Importe bruto');
  const start = async () => {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    let arrive = () => {};
    await open(page, ops, { until: new Promise((done) => { arrive = done; }) });
    await rows(page).click();
    await expect(dialog.locator('#op-date')).toBeFocused();
    await expect(gross).toHaveValue('');
    // Llegan los splits: la fila de detrás ya tiene su importe.
    return async () => { arrive(); await expect(page.locator('[data-due]')).toContainText('34,00'); };
  };
  await (await start())();
  await expect(gross).toHaveValue('34,00');
  await expect(dialog.locator('#op-date')).toBeFocused();
  // Rellenarlo no es un cambio de quien escribe: se cierra sin preguntar.
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  let arrive = await start();
  await gross.fill('12');
  await gross.fill('');
  await arrive();
  await expect(gross).toHaveValue('');

  arrive = await start();
  await dialog.getByRole('button', { name: 'Compra', exact: true }).click();
  await arrive();
  await dialog.getByRole('button', { name: 'Dividendo', exact: true }).click();
  await expect(gross).toHaveValue('');
});

test('quien no apunta dividendos no ve nada, y en privado no salen las cifras', async ({ page }) => {
  await open(page, [buy(1, 'KO', 70)]);
  await expect(title(page)).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.addInitScript(() => localStorage.setItem('watchlist.privado', '1'));
  await open(page, [buy(1, 'KO', 70), op(2, 200, 'KO', 'dividend', { amountEur: 30 })]);
  await expect(rows(page)).toContainText('•••');
  await expect(rows(page)).not.toContainText(/34|70/);
});

test('la demo trae uno, con toques de 44 px que no se pisan', async ({ page }) => {
  await page.goto('/demo/cartera/dividendos');
  await expect(rows(page)).toHaveCount(1);
  const row = (await rows(page).boundingBox())!;
  const hide = (await page.getByRole('button', { name: /^Ocultar dividendo de/ }).boundingBox())!;
  expect(Math.min(row.height, hide.height, hide.width)).toBeGreaterThanOrEqual(44);
  expect(hide.x).toBeGreaterThanOrEqual(row.x + row.width);
});

test('importar después un cobro parecido al apuntado a mano lo marca como posible duplicada', async ({ page }) => {
  await open(page, [buy(1, 'IBE', 100), op(2, 12, 'IBE', 'dividend', { amountEur: 51 })], { paid: { IBE: 20 } });
  await expect(title(page)).toHaveCount(0);
  await page.goto('/cartera/registro');
  await page.getByRole('button', { name: 'Más opciones' }).click();
  await page.getByRole('menuitem', { name: 'Importar operaciones' }).click();
  const dialog = page.getByRole('dialog', { name: 'Importar operaciones' });
  const line = (days: number, amount: string) => `${ago(days).split('-').reverse().join('/')};Dividendo;IBE;${amount};EUR;ING`;
  await dialog.locator('#cartera-file').setInputFiles({
    name: 'ops.csv', mimeType: 'text/csv', buffer: Buffer.from(['Fecha;Tipo;Ticker;Importe (EUR);Divisa;Bróker', line(10, '50,20'), line(190, '50,20')].join('\n')),
  });
  await dialog.getByRole('button', { name: 'Ver vista previa' }).click();
  await expect(dialog.locator('.import-row-result').filter({ hasText: 'Posible duplicada' })).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: 'Añadir 1 operación' })).toBeEnabled();
  await dialog.getByLabel('Añadir también las coincidencias').check();
  await expect(dialog.getByRole('button', { name: 'Añadir 2 operaciones' })).toBeEnabled();
});

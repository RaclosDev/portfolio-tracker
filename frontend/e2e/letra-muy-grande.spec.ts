import { expect, test, type Locator, type Page } from '@playwright/test';
import { mockServer, portfolio, SETTINGS, TODAY } from './mockServer';

const FUND = 'IE00B03HCZ61';
const ago = (days: number) => new Date(Date.parse(TODAY) - days * 86_400_000).toISOString().slice(0, 10);
const INSTRUMENTS = [
  { ticker: 'ITX', symbol: 'ITX.MC', name: 'Industria de Diseño Textil', kind: 'EQUITY' },
  { ticker: FUND, symbol: 'VGSIF', name: 'Vanguard Global Stock Index Fund', kind: 'FUND' },
];

/** Una cartera con una acción que reparte y un fondo, con la letra que se pida. */
async function open(page: Page, fontSize: string) {
  const s = await mockServer(page);
  const op = (id: number, ticker: string, type: string, days: number, shares: number, price: number) =>
    ({ id, version: 0, date: ago(days), ticker, type, shares, price, fees: 0, fxRate: 1, amountEur: shares * price, needsReview: false, source: 'manual', broker: null, notes: null });
  s.ops.push(op(1, 'ITX', 'buy', 500, 1250, 31.42), op(2, FUND, 'buy', 500, 1234.567, 38.15), op(3, FUND, 'sell', 100, 34.567, 45.2), op(4, FUND, 'buy', 60, 800, 41.05));
  const settings = { ...SETTINGS, fontSize };
  const data = () => ({
    ...portfolio(s),
    instruments: INSTRUMENTS.map((i) => ({ ...i, sector: null, currency: 'EUR', isin: null, notes: null })),
    quotes: Object.fromEntries([['ITX.MC', 49.32], ['VGSIF', 45.2]].map(([symbol, price]) => [symbol, { symbol, price, currency: 'EUR', changePct: 0.01, quoteType: symbol === 'VGSIF' ? 'MUTUALFUND' : 'EQUITY' }])),
  });
  s.intercept = async (route, path) => {
    const list = { id: 1, name: 'Mi lista', itemCount: 0 };
    const json = path === '/api/settings' ? settings
      : path === '/api/portfolio' ? data()
        : path === '/api/portfolio/dividends' ? { ITX: { dividends: [{ date: ago(300), amount: 0.84 }, { date: ago(120), amount: 0.84 }], stale: false } }
          : path === '/api/bootstrap' ? { settings, lists: [list], visited: [], touchedOrders: [], listId: 1, watchlist: { list, rows: [], fx: {}, settings, generatedAt: new Date().toISOString() }, portfolio: data(), prefs: {} }
            : null;
    if (json) await route.fulfill({ json });
    return !!json;
  };
}

/** Textos que se pisan entre sí o se salen de la caja (lo recortado o desplazado fuera no cuenta). */
const clashes = (box: Locator) => box.evaluate((root) => {
  const out: string[] = [];
  const frame = root.getBoundingClientRect();
  const texts: { node: Node; text: string; r: { left: number; right: number; top: number; bottom: number } }[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const el = n.parentElement!;
    if (!n.textContent!.trim() || !el.checkVisibility({ visibilityProperty: true }) || el.closest('.sr-only, [role="tooltip"]')) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const { left, right, top, bottom, width } of Array.from(range.getClientRects())) {
      const r = { left, right, top, bottom };
      for (let p: Element | null = el; p && root.contains(p); p = p.parentElement) {
        const style = getComputedStyle(p);
        const c = p.getBoundingClientRect();
        if (style.overflowX !== 'visible') { r.left = Math.max(r.left, c.left); r.right = Math.min(r.right, c.right); }
        if (style.overflowY !== 'visible') { r.top = Math.max(r.top, c.top); r.bottom = Math.min(r.bottom, c.bottom); }
      }
      if (width > 1 && r.right - r.left > 1 && r.bottom - r.top > 3) texts.push({ node: n, text: n.textContent!.trim(), r });
    }
  }
  texts.forEach((a, i) => {
    if (a.r.left < frame.left - 1 || a.r.right > frame.right + 1) out.push(`se sale: ${a.text} (${Math.round(a.r.right - frame.right)} px)`);
    for (const b of texts.slice(i + 1)) {
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (a.node !== b.node && w > 1 && h > 3) out.push(`se pisan: ${a.text} / ${b.text}`);
    }
  });
  // Recortado con puntos suspensivos o más ancho que su hueco.
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('.name, dt, dd, label, button, .btn, strong'))) {
    if (!el.textContent!.trim() || !el.clientWidth) continue;
    const r = el.getBoundingClientRect();
    if (r.right > frame.right + 1 || el.scrollWidth > el.clientWidth + 1) out.push(`no cabe: ${el.textContent!.trim()} (${el.scrollWidth - el.clientWidth} px)`);
  }
  return out;
});

test.beforeEach(({ isMobile }) => test.skip(!isMobile, 'Solo móvil'));

async function ficha(page: Page) {
  await page.goto('/cartera/abiertas');
  await page.locator('.cartera-open tr.row', { hasText: 'Vanguard' }).click();
}

for (const width of [320, 360, 390]) {
  test.describe(() => {
    test.use({ viewport: { width, height: 640 } });

    test(`a ${width} px con la letra muy grande, el calendario de dividendos no pisa textos`, async ({ page }) => {
      await open(page, 'xlarge');
      await page.goto('/cartera/dividendos');
      const calendar = page.getByRole('region', { name: 'Calendario' });
      await expect(calendar.getByRole('heading', { level: 3 }).first()).toBeVisible();
      expect(await clashes(calendar)).toEqual([]);
    });

    test(`a ${width} px con la letra muy grande, «¿Y si vendo?» no pisa textos`, async ({ page }) => {
      await open(page, 'xlarge');
      await ficha(page);
      await page.getByRole('button', { name: /¿Y si vendo\?/ }).click();
      const dialog = page.getByRole('dialog', { name: /¿Y si vendo/ });
      await dialog.getByLabel('Precio (EUR)').fill('45,2');
      await expect(dialog.getByText('Te queda, con impuestos')).toBeVisible();
      // Lo desplazado fuera no cuenta: se mira primero el formulario y luego el resultado.
      await dialog.getByLabel(/tienes/).scrollIntoViewIfNeeded();
      expect(await clashes(dialog)).toEqual([]);
      await dialog.locator('.sell-sim__result').scrollIntoViewIfNeeded();
      expect(await clashes(dialog)).toEqual([]);
    });

    test(`a ${width} px con la letra muy grande, «Cerrar sesión» y «Cerrar todas» caben en su tarjeta`, async ({ page }) => {
      await open(page, 'xlarge');
      await page.goto('/cartera/abiertas');
      await page.getByRole('button', { name: 'Ajustes' }).first().click();
      const dialog = page.locator('.dialog--settings');
      await dialog.getByRole('button', { name: /^Cuenta/ }).last().click();
      for (const name of ['Cerrar sesión', 'Cerrar todas']) {
        const row = dialog.locator('.setting-row', { has: page.getByRole('button', { name }) });
        await expect(row).toBeVisible();
        expect(await clashes(row)).toEqual([]);
      }
    });
  });
}

test('la ficha de un fondo habla de participaciones', async ({ page }) => {
  await open(page, 'normal');
  await page.setViewportSize({ width: 390, height: 780 });
  await ficha(page);
  const sales = page.locator('.sheet__row', { has: page.locator('dt', { hasText: /^Ventas$/ }) });
  await expect(sales).toBeVisible();
  await expect(sales).toContainText('participaciones');
  await expect(page.locator('.sheet__row dt', { hasText: /^Participaciones$/ })).toBeVisible();
  await page.getByRole('button', { name: /¿Y si vendo\?/ }).click();
  const dialog = page.getByRole('dialog', { name: /¿Y si vendo/ });
  await expect(dialog.getByLabel(/^Participaciones \(tienes/)).toBeVisible();
  await expect(dialog).not.toContainText(/acciones/i);
});

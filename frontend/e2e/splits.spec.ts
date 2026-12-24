import { expect, test, type Page } from '@playwright/test';
import { mockServer, portfolio, TODAY } from './mockServer';

const eur = (s: string) => Number(s.replace(/[^\d,-]/g, '').replace(',', '.'));

test('Evolución: con un filtro, el histórico es solo de esos valores y no se desploma hoy', async ({ page }) => {
  await page.goto('/demo/cartera');
  const card = page.getByRole('region', { name: /Evolución/ });
  const start = card.locator('div, dl').filter({ hasText: /^Valor inicial/ }).last();
  await expect(card.locator('.portfolio-history__svg')).toBeVisible();
  const whole = eur(await start.innerText());

  await page.getByRole('button', { name: /^Filtros/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Filtros' });
  await dialog.getByRole('button', { name: 'USD' }).click();
  const asked = page.locator('.portfolio-history__svg');
  await dialog.getByRole('button', { name: 'Listo' }).click();
  await expect(asked).toBeVisible();
  await expect.poll(async () => eur(await start.innerText())).toBeLessThan(whole);
});

/** OHLA con un contrasplit sin apuntar y su precio en Vigilar. `fail`: los guardados de Vigilar que fallan. */
async function reverseSplit(page: Page, fail: (n: number) => boolean = () => false) {
  const s = await mockServer(page);
  s.ops.push({ id: 1, version: 0, date: '2026-01-10', ticker: 'OHLA', type: 'buy', shares: 1000, price: 0.4, fees: 0, fxRate: 1, amountEur: 400, needsReview: false, source: 'manual', broker: null, notes: null });
  const patches: unknown[] = [];
  s.intercept = async (route, path, method) => {
    const done = s.ops.some((o) => o.type === 'split');
    if (path === '/api/bootstrap') { await route.fulfill({ status: 500, json: {} }); return true; }
    if (path === '/api/portfolio') {
      const p = portfolio(s);
      await route.fulfill({ json: { ...p, instruments: p.instruments.map((i) => ({ ...i, name: 'OHLA', symbol: 'OHLA.MC' })) } });
      return true;
    }
    if (path === '/api/portfolio/splits') { await route.fulfill({ json: done ? [] : [{ ticker: 'OHLA', date: TODAY, ratio: 0.1 }] }); return true; }
    if (path === '/api/market/quotes') { await route.fulfill({ json: [{ symbol: 'OHLA.MC', name: 'OHLA', price: 4.03, currency: 'EUR', quoteType: 'EQUITY' }] }); return true; }
    if (path === '/api/items' && method === 'GET') {
      await route.fulfill({ json: [{ id: 7, listId: 1, symbol: 'OHLA.MC', ticker: 'OHLA', name: 'OHLA', buyPrices: [0.35], sellPrices: [], orderActive: false, orderPrice: null, sellOrderPrice: null, brokerTarget: null, sharesOverride: null }] });
      return true;
    }
    if (path === '/api/items/7') { patches.push(route.request().postDataJSON()); await route.fulfill(fail(patches.length) ? { status: 503, json: {} } : { json: {} }); return true; }
    return false;
  };
  await page.goto('/cartera/abiertas');
  return { s, patches };
}

test('un contrasplit sin apuntar se propone y se aplica en dos toques', async ({ page }) => {
  const { s, patches } = await reverseSplit(page);
  const notice = page.locator('.split-notice');
  await expect(notice).toContainText('OHLA ha agrupado sus acciones: 1 nueva por cada 10');
  await notice.getByRole('button', { name: 'Aplicar' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nueva operación' });
  await expect(dialog.getByLabel('Acciones nuevas por cada antigua')).toHaveValue('1:10');
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(s.ops.at(-1)).toMatchObject({ ticker: 'OHLA', type: 'split', splitRatio: 0.1, date: TODAY });
  await expect(notice).toHaveCount(0);
  // El precio de compra de Vigilar pasa también a la escala nueva.
  await expect.poll(() => patches.length).toBe(1);
  expect(patches[0]).toMatchObject({ buyPrices: [3.5] });
});

test('si falla ajustar Vigilar tras un split, el aviso dice qué se guardó y «Reintentar» hace solo lo que falta', async ({ page }) => {
  // Fallan el primer ajuste y la primera devolución.
  const { s, patches } = await reverseSplit(page, (n) => n === 1 || n === 3);
  await page.locator('.split-notice').getByRole('button', { name: 'Aplicar' }).click();
  await page.getByRole('dialog', { name: 'Nueva operación' }).getByRole('button', { name: 'Guardar', exact: true }).click();
  await page.locator('.toast', { hasText: 'El split se ha guardado, pero no se pudieron ajustar tus precios de Vigilar.' }).getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.locator('.toast', { hasText: 'Tus precios de Vigilar, ajustados al split.' })).toBeVisible();
  expect(patches).toHaveLength(2);
  expect(s.ops.filter((o) => o.type === 'split')).toHaveLength(1);

  await page.locator('.toast', { hasText: 'Split de OHLA' }).getByRole('button', { name: 'Deshacer' }).click();
  await page.locator('.toast', { hasText: 'El split se ha deshecho, pero no se pudieron devolver tus precios de Vigilar.' }).getByRole('button', { name: 'Reintentar' }).click();
  await expect.poll(() => patches.length).toBe(4);
  expect(patches[3]).toMatchObject({ buyPrices: [0.35] });
  expect(s.ops.filter((o) => o.type === 'split')).toHaveLength(0);
});

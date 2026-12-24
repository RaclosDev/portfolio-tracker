/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { mockServer } from './mockServer';

/** Las dos tarjetas están apagadas de serie: se encienden en Ajustes, como lo haría cualquiera. */
async function cards(page: Page, change: Record<string, boolean>) {
  await page.getByRole('button', { name: 'Ajustes' }).first().click();
  // En el móvil, Ajustes abre con la lista de apartados.
  const general = page.locator('dialog.dialog--settings [data-section="general"]');
  await expect(general).toBeVisible();
  await general.click();
  for (const [name, on] of Object.entries(change)) await page.getByRole('switch', { name }).setChecked(on, { force: true });
  await page.locator('dialog.dialog--settings').getByRole('button', { name: 'Guardar' }).click();
  await expect(page.locator('dialog.dialog--settings')).toHaveCount(0);
}

test('Patrimonio y Pesos objetivo salen apagados, se encienden por separado y no pierden lo apuntado', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => { if (/(WealthCard|TargetsCard)/.test(r.url())) asked.push(r.url()); });
  await page.goto('/demo/cartera');
  const wealth = page.getByRole('region', { name: 'Patrimonio' });
  const targets = page.getByRole('region', { name: 'Pesos objetivo' });
  await expect(page.getByLabel('Resumen de la cartera')).toBeVisible();
  await expect(page.locator('.portfolio-history__line').first()).toBeVisible();
  await expect(wealth).toHaveCount(0);
  await expect(targets).toHaveCount(0);
  expect(asked).toEqual([]);

  await cards(page, { 'Pesos objetivo': true });
  await expect(targets.locator('.target-list li')).toHaveCount(4);
  await expect(wealth).toHaveCount(0);
  // Sin «Patrimonio» no se propone el efectivo, que no se ve en ningún sitio.
  await expect(page.getByLabel('Aportación (€)')).toHaveValue('');

  await cards(page, { Patrimonio: true, 'Pesos objetivo': false });
  await expect(wealth.locator('.plan-totals')).toBeVisible();
  await expect(targets).toHaveCount(0);
  const cash = await wealth.locator('.plan-totals').textContent();

  await cards(page, { Patrimonio: false });
  await expect(wealth).toHaveCount(0);
  await cards(page, { Patrimonio: true, 'Pesos objetivo': true });
  await expect(wealth.locator('.plan-totals')).toHaveText(cash!);
  await expect(targets.locator('.target-list li')).toHaveCount(4);
});

test('el efectivo por bróker suma al patrimonio y propone cuánto repartir', async ({ page }) => {
  await page.goto('/demo/cartera');
  await cards(page, { Patrimonio: true, 'Pesos objetivo': true });
  const wealth = page.getByRole('region', { name: 'Patrimonio' });
  await expect(wealth.getByText('Libre para comprar')).toBeVisible();
  await wealth.getByRole('button', { name: 'Editar efectivo' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Efectivo en ING (€)').fill('1.000');
  await dialog.getByLabel('Efectivo en MyInvestor (€)').fill('');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(wealth.locator('.plan-totals')).toContainText('1.000,00');
  await expect(page.getByLabel('Aportación (€)')).toHaveValue('1000');
});

test('los pesos se eligen tocando tus valores, con lo que pesan hoy', async ({ page }) => {
  await page.goto('/demo/cartera');
  await cards(page, { 'Pesos objetivo': true });
  const card = page.getByRole('region', { name: 'Pesos objetivo' });
  await card.getByRole('button', { name: 'Editar' }).click();
  const dialog = page.getByRole('dialog');
  const mine = dialog.getByRole('group', { name: 'Tus valores' }).getByRole('button');
  const rows = dialog.getByLabel(/^Objetivo de/);
  const [chips, set] = [await mine.count(), await rows.count()];
  const name = await mine.first().getAttribute('title');
  await mine.first().click();
  await expect(mine).toHaveCount(chips - 1);
  await expect(rows).toHaveCount(set + 1);
  await expect(dialog.getByLabel(`Objetivo de ${name} (%)`)).toHaveValue(/^\d+(,\d)?$/);
  // No salta el teclado: se pueden tocar varios seguidos.
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('INPUT');
  await dialog.getByRole('button', { name: `Quitar ${name}` }).click();
  await expect(mine).toHaveCount(chips);
});

test('los pesos objetivo no pasan del 100 % y reparten la aportación', async ({ page }) => {
  await page.goto('/demo/cartera');
  await cards(page, { 'Pesos objetivo': true });
  const card = page.getByRole('region', { name: 'Pesos objetivo' });
  await card.getByRole('button', { name: 'Editar' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Añadir un valor').fill('Oro');
  await dialog.getByRole('button', { name: 'Añadir', exact: true }).click();
  await dialog.getByLabel('Objetivo de Oro (%)').fill('60');
  // El mismo valor escrito de otra manera no se repite.
  const rows = dialog.getByLabel(/^Objetivo de/);
  const before = await rows.count();
  for (const again of ['oro', 'banco santander', 'SAN.MC', 'san.mc']) {
    await dialog.getByLabel('Añadir un valor').fill(again);
    await dialog.getByRole('button', { name: 'Añadir', exact: true }).click();
    await expect(dialog.getByLabel('Añadir un valor')).toHaveValue('');
    await expect(dialog.getByLabel(again === 'oro' ? 'Objetivo de Oro (%)' : 'Objetivo de Banco Santander (%)')).toBeFocused();
  }
  expect(await rows.count()).toBe(before);
  await expect(dialog.getByText('no pueden pasar del 100 %')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Guardar' })).toBeDisabled();
  await dialog.getByLabel('Objetivo de Oro (%)').fill('5');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(card.locator('.target-list li')).toHaveCount(5);
  await card.getByLabel('Aportación (€)').fill('2000');
  await expect(card.locator('.contribution__list li').first()).toContainText('pasa al');
});

test('con el teclado, al quitar un valor el foco sigue en la lista; «Santander» es Banco Santander', async ({ page }) => {
  await page.goto('/demo/cartera');
  await cards(page, { 'Pesos objetivo': true });
  await page.getByRole('region', { name: 'Pesos objetivo' }).getByRole('button', { name: 'Editar' }).click();
  const dialog = page.getByRole('dialog');
  const remove = dialog.getByRole('button', { name: /^Quitar / });
  const n = await remove.count();
  await dialog.getByLabel('Añadir un valor').fill('Santander');
  await dialog.getByLabel('Añadir un valor').press('Enter');
  await expect(dialog.getByLabel('Objetivo de Banco Santander (%)')).toBeFocused();
  expect(await remove.count()).toBe(n);
  const second = await remove.nth(1).getAttribute('aria-label');
  await remove.first().focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: second!, exact: true })).toBeFocused();
  await remove.last().focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByLabel('Añadir un valor')).toBeFocused();
});

test('sin las preferencias de la cuenta, las tarjetas no se pueden cambiar: no se sabe cómo estaban', async ({ page, isMobile }) => {
  const s = await mockServer(page);
  s.intercept = async (route, path) => {
    if (path !== '/api/bootstrap' && !path.includes('prefs')) return false;
    await route.fulfill({ status: 500, json: {} });
    return true;
  };
  await page.goto('/cartera');
  await page.getByRole('button', { name: 'Ajustes' }).first().click();
  const dialog = page.locator('dialog.dialog--settings');
  if (isMobile) await dialog.locator('[data-section="general"]').click();
  await expect(dialog.getByRole('switch', { name: 'Patrimonio' })).toBeDisabled();
  await expect(dialog.getByRole('switch', { name: 'Pesos objetivo' })).toBeDisabled();
});

test('si los ajustes no se guardan, las tarjetas vuelven a como estaban', async ({ page, isMobile }) => {
  const s = await mockServer(page);
  s.intercept = async (route, path, method) => {
    if (path !== '/api/settings' || method === 'GET') return false;
    await route.fulfill({ status: 500, json: {} });
    return true;
  };
  await page.goto('/cartera');
  await page.getByRole('button', { name: 'Ajustes' }).first().click();
  const dialog = page.locator('dialog.dialog--settings');
  if (isMobile) await dialog.locator('[data-section="general"]').click();
  await dialog.getByRole('switch', { name: 'Patrimonio' }).dispatchEvent('click');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  const sent = () => s.calls.filter((c) => c.path.includes('prefs') && c.method !== 'GET').map((c) => JSON.stringify(c.body)).filter((b) => b.includes('cartera.tarjetas'));
  await expect.poll(() => sent().length).toBe(2);
  expect(sent()[1]).toContain('"wealth":false');
});

test('en una columna, el tabulador recorre las tarjetas en el orden en que se ven', async ({ page }) => {
  for (const width of [390, 820, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/demo/cartera');
    await expect(page.locator('.portfolio-mix')).toBeVisible();
    const tops = await page.locator('.portfolio-overview .pcard').evaluateAll((els) => els.map((e) => ({ y: e.getBoundingClientRect().top, x: e.getBoundingClientRect().left })));
    if (width < 1050) expect(tops.map((t) => t.y)).toEqual(tops.map((t) => t.y).sort((a, b) => a - b));
    else expect(new Set(tops.map((t) => Math.round(t.x))).size).toBeGreaterThan(1);
  }
});

test('girar la tableta conserva lo elegido en Evolución', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('/demo/cartera');
  const charts = page.locator('.portfolio-charts');
  await charts.getByRole('button', { name: '1M', exact: true }).click();
  await charts.getByRole('button', { name: 'Valor', exact: true }).click();
  const pressed = () => charts.locator('button[aria-pressed="true"], button.on').allTextContents();
  const chosen = await pressed();
  expect(chosen).toContain('1M');
  for (const [width, height] of [[1180, 820], [820, 1180]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    expect(await pressed()).toEqual(chosen);
  }
});

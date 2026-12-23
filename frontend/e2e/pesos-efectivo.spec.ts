/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

test('el efectivo por bróker suma al patrimonio y propone cuánto repartir', async ({ page }) => {
  await page.goto('/demo/cartera');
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

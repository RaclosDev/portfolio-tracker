import { expect, test } from '@playwright/test';

/* Atajos del icono (manifest) y el aviso de precios viejos dentro de la ficha. */
test('el atajo «Nueva operación» abre el formulario y recargar no lo repite', async ({ page }) => {
  await page.goto('/demo/cartera?atajo=operacion');
  const dialog = page.getByRole('dialog', { name: 'Nueva operación' });
  await expect(dialog).toBeVisible();
  expect(new URL(page.url()).search).toBe('');
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Resumen' })).toBeVisible();
  await page.waitForTimeout(800);
  await expect(dialog).toHaveCount(0);
});

test('el atajo «Buscar un valor» deja listo para escribir', async ({ page }) => {
  await page.goto('/demo/lista?atajo=buscar');
  await expect(page.locator('#buscar-cualquier-valor')).toBeFocused();
  await expect(page.locator('tr.row').first()).toBeVisible();
  expect(new URL(page.url()).search).toBe('');
});

test('sin conexión, la ficha del móvil dice que el precio es el guardado', async ({ page, context, isMobile }) => {
  test.skip(!isMobile, 'en escritorio la cabecera, que ya lo dice, sigue a la vista');
  await page.goto('/demo/lista/1');
  await page.locator('tr.row .name-btn').first().click();
  const price = page.locator('.xp__price');
  await expect(price).toBeVisible();
  const mark = price.getByRole('img', { name: 'Sin conexión: precio guardado' });
  await expect(mark).toHaveCount(0);
  // La ficha entra deslizándose: se mide ya quieta.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity));
  const text = page.locator('.xp__quote');
  const right = async () => { const b = (await text.boundingBox())!; return Math.round(b.x + b.width); };
  const before = await right();
  await context.setOffline(true);
  await expect(mark).toBeVisible();
  expect(await right()).toBe(before);
  await context.setOffline(false);
  await expect(mark).toHaveCount(0);
});

import { expect, test } from '@playwright/test';

test('con el menú abierto, el globo del botón no tapa la primera opción', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/demo/lista/4');
  await expect(page.locator('tr.row').first()).toBeVisible();
  const button = page.locator('.list-menu__btn--title');
  const tip = page.locator('.app-tip');
  await button.hover();
  await expect(tip).toBeVisible();
  await button.click();
  await expect(page.getByRole('menu').first()).toBeVisible();
  // El globo salía 350 ms después del clic: se espera de sobra antes de dar por bueno que no sale.
  await page.waitForTimeout(900);
  await expect(tip).toBeHidden();
  // Al cerrarlo, vuelve a salir al pasar por encima.
  await page.keyboard.press('Escape');
  await page.mouse.move(5, 700);
  await button.hover();
  await expect(tip).toBeVisible();
});

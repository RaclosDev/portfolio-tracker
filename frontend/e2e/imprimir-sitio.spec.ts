import { expect, test } from '@playwright/test';

test('tras imprimir con una ficha abierta, la página sigue en el mismo punto', async ({ page }) => {
  for (const tab of ['abiertas', 'cerradas', 'registro', 'dividendos']) {
    await page.goto(`/demo/cartera/${tab}`);
    await expect(page.locator('#cartera-panel .logo').first()).toBeVisible();
    if (['abiertas', 'cerradas'].includes(tab)) {
      await page.locator('#cartera-panel tr.row .name-btn').last().click();
      await expect(page.locator('.row-expand').first()).toBeVisible();
    }
    await page.waitForTimeout(700);
    // En el móvil la ficha se desliza por dentro.
    await page.evaluate(() => [document.documentElement, ...Array.from(document.querySelectorAll('.row-expand, .row-expand *'))].forEach((e) => { e.scrollTop = 1e5; }));
    const at = () => page.evaluate(() => [document.documentElement, ...Array.from(document.querySelectorAll('.row-expand, .row-expand *'))].map((e) => Math.round(e.scrollTop)).filter((y) => y > 1));
    await page.waitForTimeout(200);
    const before = await at();
    await page.pdf({ format: 'A4', preferCSSPageSize: true });
    await page.waitForTimeout(500);
    expect.soft(await at(), tab).toEqual(before);
  }
});

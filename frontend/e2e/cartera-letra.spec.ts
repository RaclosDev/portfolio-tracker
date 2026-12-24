/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 360, height: 800 } });

for (const font of ['large', 'xlarge']) {
  test(`a 360 px y con letra «${font}» nada se sale de las tarjetas del Resumen ni se pisa`, async ({ page }) => {
    await page.goto('/demo/cartera');
    await page.getByRole('button', { name: 'Ajustes' }).first().click();
    const settings = page.locator('dialog.dialog--settings');
    await settings.locator('[data-section="general"]').click();
    for (const name of ['Patrimonio', 'Pesos objetivo']) await page.getByRole('switch', { name }).setChecked(true, { force: true });
    await settings.getByRole('button', { name: 'Guardar' }).click();
    await expect(settings).toHaveCount(0);
    await page.evaluate((f) => { document.documentElement.dataset.font = f; }, font);
    await page.getByLabel('Aportación (€)').fill('3456');
    await expect(page.locator('.contribution__list li').first()).toBeVisible();
    for (const view of ['Valor', 'vs índice', 'Resultado']) {
      await page.getByRole('button', { name: view, exact: true }).click();
      await expect(page.locator('.portfolio-history__share')).toBeVisible();
      const r = await page.evaluate(() => {
        const box = (e: Element) => e.getBoundingClientRect();
        const text = (e: Element) => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect(); };
        const out = Array.from(document.querySelectorAll('.portfolio-charts__share, .contribution__list li > span'))
          .filter((e) => box(e).right > box(e.closest('.pcard')!).right).length;
        const dates = Array.from(document.querySelectorAll('.portfolio-history__svg > text')).map(box).sort((a, b) => a.left - b.left);
        const cash = Array.from(document.querySelectorAll('.portfolio-wealth .plan-table tr')).map((x) => text(x.children[2]!).left - text(x.children[1]!).right);
        return { out, dates: dates[1]!.left - dates[0]!.right, cash: Math.min(...cash), total: box(document.querySelector('.donut__center .num')!).width };
      });
      expect(r.out).toBe(0);
      expect(r.dates).toBeGreaterThan(4);
      expect(r.cash).toBeGreaterThan(4);
      expect(r.total).toBeLessThan(99);
    }
  });
}

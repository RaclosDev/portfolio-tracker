import type { Page } from '@playwright/test';

/** Abre «Nueva operación» como lo haría una persona: en el móvil, con el «+» de la barra de abajo. */
export async function addOperation(page: Page, isMobile: boolean) {
  if (isMobile) await page.locator('.bottombar').getByRole('button', { name: 'Añadir' }).click();
  else await page.getByRole('button', { name: 'Añadir operación' }).first().click();
}

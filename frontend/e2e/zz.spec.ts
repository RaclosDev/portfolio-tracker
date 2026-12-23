/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
const st=(page:any)=>page.evaluate(()=>({y:scrollY,max:document.documentElement.scrollHeight-innerHeight,top:Array.from(document.querySelectorAll('tr.row')).find(r=>/Inditex/.test(r.textContent!))?.getBoundingClientRect().top,bar:document.querySelector('.topbar')!.getBoundingClientRect().bottom}));
test('a', async ({ page, isMobile }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 420 });
  await page.goto('/demo/lista/4');
  await expect(page.locator('tr.row').first()).toBeVisible();
  await page.evaluate(()=>scrollTo({top:300,behavior:'instant'}));await page.waitForTimeout(200);
  const u=()=>page.evaluate(()=>location.pathname+' '+JSON.stringify(history.state)+' '+history.length);
  const L=isMobile?page.locator('.bottombar').getByRole('button',{name:'Lista',exact:true}):page.locator('.list-menu__open'), C=isMobile?page.locator('.bottombar').getByRole('button',{name:'Cartera',exact:true}):page.locator('.tabs [data-tour="portfolio"]');
  await C.click(); await page.waitForTimeout(800);
  if(isMobile){ await L.click(); await page.waitForTimeout(600); console.log('M vuelta',await st(page),await u());
   const index = await page.locator('tr.row').evaluateAll((rows) => rows.findIndex((r) => r.getBoundingClientRect().top > 130));
   await page.locator('tr.row').nth(index).locator('.name-btn').click(); console.log('M ab0',await st(page),await u()); await page.waitForTimeout(400); console.log('M abierta',await st(page),await u()); await page.goBack(); await page.waitForTimeout(500); console.log('M cerrada',await st(page),await u()); }
  else { await page.evaluate(()=>scrollTo({top:400,behavior:'instant'})); await page.waitForTimeout(200);
   await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'notification-open', url: '/demo/lista/4?valor=ITX.MC' } })));
   for(let i=0;i<4;i++){await page.waitForTimeout(500);console.log('E',await st(page));} }
});

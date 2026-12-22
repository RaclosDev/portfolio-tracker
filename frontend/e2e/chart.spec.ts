import { expect, test, type Page } from '@playwright/test';

// Sin servidor: la demo genera sus velas en el navegador.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
});

test('el gráfico de velas cambia de intervalo, y alterna dividendos sin errores', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'en el móvil los controles son otros: ver las pruebas con el dedo, abajo');
  // Cualquier excepción de la página (en el gráfico, sus indicadores o los dibujos) hace fallar la prueba.
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/demo');
  await expect(page.getByText('Modo demo.')).toBeVisible();
  await page.getByRole('cell', { name: /^Iberdrola IBE/ }).click({ position: { x: 8, y: 8 } });

  const chart = page.locator('.xp-candles');
  const canvas = chart.locator('.xp-candles__chart canvas').first();
  await expect(canvas).toBeVisible();
  // Como en TradingView, los intervalos están en un desplegable (los favoritos, además, a la vista).
  const pickStep = async (name: string) => {
    await chart.getByRole('button', { name: 'Todos los intervalos' }).click();
    await chart.getByRole('menuitemradio', { name, exact: true }).click();
    await expect(chart.getByRole('button', { name: 'Todos los intervalos' })).toHaveAttribute('aria-expanded', 'false');
  };

  for (const s of ['15 minutos', '1 hora', '4 horas', 'Semanal', 'Mensual', 'Diario']) {
    await pickStep(s);
    await expect(canvas).toBeVisible();
    await expect(chart.getByText(/No se han podido cargar|No hay velas/)).toHaveCount(0);
  }

  // Todos los tipos de gráfico, uno tras otro, y vuelta a las velas.
  const types = chart.getByRole('group', { name: 'Tipo de gráfico' });
  for (const t of ['Barras', 'Velas huecas', 'Heikin Ashi', 'Columnas', 'Línea', 'Línea con marcadores', 'Línea escalonada', 'Área', 'Línea base', 'Velas']) {
    await types.getByRole('button').first().click();
    await types.getByRole('menuitemradio', { name: t, exact: true }).click();
  }

  // La barra del gráfico puede quedar bajo la cabecera fija: se vuelve arriba.
  await page.evaluate('window.scrollTo(0, 0)');
  for (const s of ['1 hora', 'Diario']) await pickStep(s);
  // Lo de uso ocasional está en «⋯», con su marca: ajustar por dividendos se enciende y se apaga.
  const more = chart.getByRole('button', { name: 'Más opciones', exact: true });
  const dividends = chart.getByRole('menuitemcheckbox', { name: 'Ajustar por dividendos' });
  await more.click();
  const before = await dividends.getAttribute('aria-checked');
  await dividends.click();
  await more.click();
  await expect(dividends).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true');
  await page.keyboard.press('Escape');
  await expect(dividends).toBeHidden();
  await expect(canvas).toBeVisible();

  expect(errors).toEqual([]);
});

// --- Con el dedo --------------------------------------------------------------------------------------------------

// En el móvil la ficha ocupa la pantalla y es ella la que se desplaza, no la página.
const scrollY = (page: Page) => page.evaluate<number>("innerWidth <= 700 ? document.querySelector('.row-expand .xp').scrollTop : scrollY");
type XY = { x: number; y: number };

/** Desliza un dedo de verdad: por CDP, el navegador decide si el gesto es de la página (`pointercancel`) o del gráfico. */
async function swipe(page: Page, from: XY, to: XY) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: XY[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touch('touchStart', [from]);
  for (let i = 1; i <= 12; i++) {
    await touch('touchMove', [{ x: from.x + ((to.x - from.x) * i) / 12, y: from.y + ((to.y - from.y) * i) / 12 }]);
    await page.waitForTimeout(16);
  }
  await touch('touchEnd', []);
  await cdp.detach();
}

/** Abre el gráfico de Iberdrola en el móvil y devuelve dónde está su lienzo. */
async function openMobileChart(page: Page) {
  await page.goto('/demo');
  await expect(page.getByText('Modo demo.')).toBeVisible();
  await page.locator('tbody tr').filter({ hasText: 'Iberdrola' }).filter({ visible: true }).first().click({ position: { x: 60, y: 14 } });
  await page.getByRole('button', { name: 'Gráfico', exact: true }).click();
  const box = page.locator('.xp-candles__chart');
  await expect(box.locator('canvas').first()).toBeVisible();
  await expect(page.getByText(/Cargando (velas|tus dibujos)/)).toHaveCount(0);
  return box;
}

/** Espera a que la página deje de moverse y devuelve la caja del gráfico. */
async function settled(page: Page) {
  let last = NaN;
  await expect.poll(async () => {
    const y = await scrollY(page);
    const still = y === last;
    last = y;
    return still;
  }, { intervals: [120] }).toBe(true);
  return (await page.locator('.xp-candles__chart').boundingBox())!;
}

/** Con el gráfico arriba (si no, su centro cae bajo la cabecera o la barra de navegación), dónde está. */
async function chartBox(page: Page) {
  await settled(page);
  await page.evaluate("(innerWidth <= 700 ? document.querySelector('.row-expand .xp') : window).scrollBy({ top: document.querySelector('.xp-candles__chart').getBoundingClientRect().top - 130, behavior: 'instant' })");
  return settled(page);
}

/** Dibuja una línea horizontal tocando el centro del gráfico y la deja sin seleccionar. */
async function drawLine(page: Page) {
  const chart = page.locator('.xp-candles');
  await chart.getByRole('button', { name: 'Herramientas de dibujo', exact: true }).click();
  await chart.getByRole('button', { name: 'Más herramientas: Líneas' }).click();
  await chart.getByRole('menuitemradio', { name: /^Línea horizontal/ }).click();
  let b = await chartBox(page);
  const at = { x: b.width / 2, y: Math.round(b.height * 0.45) };
  await page.touchscreen.tap(b.x + at.x, b.y + at.y);
  const edit = chart.getByRole('toolbar', { name: 'Dibujo seleccionado' });
  await expect(edit).toBeVisible();
  // Un toque lejos de la línea la suelta.
  b = await chartBox(page);
  await page.touchscreen.tap(b.x + at.x, b.y + at.y - 90);
  await expect(edit).toHaveCount(0);
  return { chart, edit, at };
}

test('con el dedo, bajar la página sobre un dibujo no lo mueve; tocarlo lo selecciona y entonces se arrastra', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'el gesto es del móvil');
  await openMobileChart(page);
  // En una pantalla normal el gráfico cabe entero y no hay nada que bajar: se alarga la ficha para que lo haya.
  await page.addStyleTag({ content: '.row-expand .xp { padding-bottom: 600px !important; }' });
  const { chart, edit, at } = await drawLine(page);

  // Deslizar en vertical desde la línea baja la página y la línea se queda donde estaba, sin seleccionar.
  let b = await chartBox(page);
  const before = await scrollY(page);
  await swipe(page, { x: b.x + at.x, y: b.y + at.y }, { x: b.x + at.x, y: b.y + at.y - 120 });
  await settled(page);
  expect(await scrollY(page)).toBeGreaterThan(before + 60);
  await expect(edit).toHaveCount(0);
  // Un solo «Deshacer» quita la línea: el gesto no había guardado nada. Se rehace para seguir.
  await chart.getByRole('button', { name: 'Deshacer' }).click();
  await expect(chart.getByRole('button', { name: 'Deshacer' })).toBeDisabled();
  await chart.getByRole('button', { name: 'Rehacer' }).click();

  // El primer toque la selecciona, en el mismo sitio de antes.
  b = await chartBox(page);
  await page.touchscreen.tap(b.x + at.x, b.y + at.y);
  await expect(edit).toBeVisible();

  // Con ella seleccionada, deslizar lejos de la línea sigue bajando la página.
  b = await chartBox(page);
  const mid = await scrollY(page);
  await swipe(page, { x: b.x + at.x, y: b.y + at.y + 100 }, { x: b.x + at.x, y: b.y + at.y + 180 });
  await settled(page);
  expect(await scrollY(page)).toBeLessThan(mid - 40);
  await expect(edit).toBeVisible();

  b = await chartBox(page);
  // Y desde la línea, la arrastra sin mover la página.
  const still = await scrollY(page);
  await swipe(page, { x: b.x + at.x + 60, y: b.y + at.y }, { x: b.x + at.x + 60, y: b.y + at.y + 60 });
  await settled(page);
  expect(await scrollY(page)).toBe(still);
  await page.touchscreen.tap(b.x + at.x, b.y + at.y - 90);
  await expect(edit).toHaveCount(0);
  await page.touchscreen.tap(b.x + at.x, b.y + at.y + 60);
  await expect(edit).toBeVisible();
});

test('un segundo dedo suelta el dibujo que se arrastraba sin moverlo', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'el gesto es del móvil');
  await openMobileChart(page);
  const { chart, edit, at } = await drawLine(page);
  const b = await chartBox(page);
  await page.touchscreen.tap(b.x + at.x, b.y + at.y);
  await expect(edit).toBeVisible();

  const cdp = await page.context().newCDPSession(page);
  const p = (dx: number, dy: number, id: number) => ({ x: b.x + at.x + dx, y: b.y + at.y + dy, id });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p(0, 0, 0)] });
  for (const dy of [10, 25, 40]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p(0, dy, 0)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p(0, 40, 0), p(80, 40, 1)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p(-10, 50, 0), p(95, 50, 1)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

  // Solo está apuntado el dibujo: un «Deshacer» lo quita y no queda nada más.
  await chart.getByRole('button', { name: 'Deshacer' }).click();
  await expect(chart.getByRole('button', { name: 'Deshacer' })).toBeDisabled();
});

test('en el móvil, el gráfico cambia de intervalo y abre y cierra la pantalla completa sin errores', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'en escritorio ya lo cubre la primera prueba');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const box = await openMobileChart(page);
  const chart = page.locator('.xp-candles');
  for (const step of ['1h', '15m', 'W', 'M', 'D']) {
    await chart.getByLabel('Intervalo', { exact: true }).selectOption(step);
    await expect(box.locator('canvas').first()).toBeVisible();
    await expect(chart.getByText(/No se han podido cargar|No hay velas/)).toHaveCount(0);
  }
  await chart.getByRole('button', { name: 'Pantalla completa' }).click();
  await expect(chart).toHaveClass(/is-full/);
  await expect(box.locator('canvas').first()).toBeVisible();
  await chart.getByRole('button', { name: 'Salir de pantalla completa' }).click();
  await expect(chart).not.toHaveClass(/is-full/);
  expect(errors).toEqual([]);
});

test('a pantalla completa, «Salir» queda siempre dentro de la pantalla', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'es la barra del móvil');
  await page.setViewportSize({ width: 360, height: 740 });
  await openMobileChart(page);
  const chart = page.locator('.xp-candles');
  await expect(chart.getByRole('button', { name: 'Pantalla completa' })).toBeInViewport({ ratio: 1 });
  await chart.getByRole('button', { name: 'Pantalla completa' }).click();
  await expect(chart.getByRole('button', { name: 'Salir de pantalla completa' })).toBeInViewport({ ratio: 1 });
});

test('con el móvil girado las opciones van en una fila y las velas ocupan casi todo', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'es el móvil girado');
  await openMobileChart(page);
  await page.setViewportSize({ width: 740, height: 360 });
  const chart = page.locator('.xp-candles');
  await expect(chart).toHaveClass(/is-row/);
  await expect.poll(async () => (await chart.locator('.xp-candles__top').boundingBox())!.height).toBeLessThan(60);
  await expect.poll(async () => (await chart.locator('.xp-candles__stage').boundingBox())!.height).toBeGreaterThan(270);
  await expect(chart.getByRole('button', { name: 'Salir de pantalla completa' })).toBeInViewport({ ratio: 1 });
});

test('la barra del dibujo es una fila debajo del gráfico: no tapa la línea', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'en escritorio flota sobre el gráfico');
  await openMobileChart(page);
  const { edit, at } = await drawLine(page);
  const b = await chartBox(page);
  await page.touchscreen.tap(b.x + at.x, b.y + at.y);
  await expect(edit).toBeVisible();
  const bar = (await edit.boundingBox())!;
  const stage = (await page.locator('.xp-candles__stage').boundingBox())!;
  expect(bar.y).toBeGreaterThanOrEqual(stage.y + stage.height);
  expect(bar.height).toBeLessThan(60);
  await edit.getByRole('button', { name: 'Eliminar', exact: true }).click();
  await expect(edit).toHaveCount(0);
});

/**
 * Alto que tapa el teclado del iPhone (`--kb`): allí no encoge la página y las hojas pegadas abajo quedaban debajo de
 * él. En Android la página ya encoge (`interactive-widget` en index.html) y sale 0.
 */
export function trackKeyboardInset(): void {
  const vv = window.visualViewport;
  if (!vv) return;
  const update = () => {
    // Con la página ampliada con los dedos también se ve menos, y no es el teclado.
    const kb = vv.scale > 1.01 ? 0 : Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    document.documentElement.style.setProperty('--kb', `${kb > 80 ? kb : 0}px`);
  };
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
}

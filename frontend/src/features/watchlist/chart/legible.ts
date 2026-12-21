type RGB = [number, number, number];

/** `#rgb`, `#rrggbb` o `rgb(…)` / `rgba(…)` a sus tres canales (sin alfa); otra cosa, `null`. */
export function parseColor(css: string): RGB | null {
  const c = css.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c)?.[1];
  if (hex) {
    const h = hex.length === 3 ? hex.replace(/./g, (x) => x + x) : hex;
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(c);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function luminance([r, g, b]: RGB) {
  const ch = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}
/** Contraste WCAG entre dos colores (de 1 a 21). */
export function contrastRatio(a: RGB, b: RGB) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (l1 + 0.05) / (l2 + 0.05);
}

const cache = new Map<string, string>();
/**
 * Color de un texto del gráfico (el nombre y las cifras de un indicador en la leyenda) que se lee sobre `bg`: el
 * suyo tal cual si ya llega a 4,5:1; si no, acercado al blanco o al negro (lo que más contraste con el fondo) lo
 * justo para llegar. Los colores de TradingView se quedan en las líneas; solo se retoca su texto (el naranja #FF9800
 * daba 2,16:1 sobre blanco).
 */
export function legible(color: string, bg: string): string {
  const key = `${color}|${bg}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const fg = parseColor(color);
  const back = parseColor(bg);
  let out = color;
  if (fg && back && contrastRatio(fg, back) < 4.6) {
    const target: RGB = contrastRatio([255, 255, 255], back) >= contrastRatio([0, 0, 0], back) ? [255, 255, 255] : [0, 0, 0];
    for (let p = 4; p <= 100; p += 4) {
      const mixed = fg.map((v, i) => Math.round(v + (target[i]! - v) * (p / 100))) as RGB;
      if (contrastRatio(mixed, back) >= 4.6) {
        out = `rgb(${mixed[0]}, ${mixed[1]}, ${mixed[2]})`;
        break;
      }
    }
  }
  if (cache.size > 500) cache.clear();
  cache.set(key, out);
  return out;
}

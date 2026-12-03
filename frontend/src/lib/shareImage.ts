/**
 * Compartir una imagen: en el móvil abre la hoja nativa (WhatsApp, Telegram, Fotos…); donde no se puede compartir
 * un archivo (casi todo el escritorio), la descarga. Devuelve cómo acabó para avisar al usuario.
 */
export async function shareImage(canvas: HTMLCanvasElement, filename: string, title: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
  if (!blob) return 'cancelled';
  const file = new File([blob], filename, { type: 'image/png' });
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return 'shared';
    } catch (e) {
      // Cerrar la hoja sin elegir no es un error. Cualquier otro fallo (permiso del marco…) cae a descargar.
      if ((e as DOMException)?.name === 'AbortError') return 'cancelled';
    }
  }
  downloadImage(blob, filename);
  return 'downloaded';
}

export function downloadImage(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** ¿Este dispositivo puede compartir archivos? (Para decir «Compartir» o «Descargar» en el botón.) */
export const canShareFiles = () => {
  try {
    return typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([''], 'x.png', { type: 'image/png' })] });
  } catch {
    return false;
  }
};

export interface ImageText {
  text: string;
  color: string;
  weight?: number;
}

/**
 * Compone la imagen que se comparte: arriba el título (líneas que se encogen para caber), en medio la imagen del
 * gráfico y abajo un pie pequeño (fuente y retraso). Todo a la escala de `body` (la densidad real de la pantalla).
 * `rows` son líneas extra bajo el título, cada una con trozos de colores (la leyenda de los indicadores).
 */
export function composeImage(opts: {
  body: HTMLCanvasElement;
  /** Píxeles de la imagen por píxel CSS (la densidad con la que se hizo `body`). */
  scale: number;
  background: string;
  font: string;
  title: ImageText[];
  rows?: ImageText[][];
  footer: ImageText;
}): HTMLCanvasElement | null {
  const { body, scale: s, background, font, title, rows = [], footer } = opts;
  const pad = Math.round(12 * s);
  const titleLine = Math.round(22 * s);
  const rowLine = Math.round(17 * s);
  const footLine = Math.round(20 * s);
  const head = pad + title.length * titleLine + rows.length * rowLine + Math.round(6 * s);
  const canvas = document.createElement('canvas');
  canvas.width = body.width;
  canvas.height = head + body.height + footLine + Math.round(4 * s);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(body, 0, head);
  ctx.textBaseline = 'middle';
  const max = canvas.width - 2 * pad;
  const fit = (t: ImageText, base: number, y: number) => {
    let size = base;
    do ctx.font = `${t.weight ?? 500} ${Math.round(size-- * s)}px ${font}`;
    while (size > 8 && ctx.measureText(t.text).width > max);
    ctx.fillStyle = t.color;
    ctx.fillText(t.text, pad, y);
  };
  let y = pad + titleLine / 2;
  title.forEach((t, i) => {
    fit(t, i === 0 ? 17 : 13, y);
    y += titleLine;
  });
  // Leyenda: trozos seguidos en una línea; si no caben, se cortan con «…».
  for (const row of rows) {
    let x = pad;
    ctx.font = `600 ${Math.round(12 * s)}px ${font}`;
    for (const part of row) {
      const w = ctx.measureText(part.text + ' ').width;
      if (x + w > canvas.width - pad) {
        ctx.fillStyle = part.color;
        ctx.fillText('…', x, y - titleLine / 2 + rowLine / 2);
        break;
      }
      ctx.fillStyle = part.color;
      ctx.fillText(part.text, x, y - titleLine / 2 + rowLine / 2);
      x += w;
    }
    y += rowLine;
  }
  ctx.textAlign = 'right';
  ctx.font = `${footer.weight ?? 400} ${Math.round(11 * s)}px ${font}`;
  ctx.fillStyle = footer.color;
  ctx.fillText(footer.text, canvas.width - pad, head + body.height + footLine / 2);
  return canvas;
}

const SVG_PROPS = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'opacity', 'font-size', 'font-family', 'font-weight', 'text-anchor'];

/** Pinta un SVG de la página en un lienzo a `scale` píxeles por píxel CSS (la densidad de la pantalla). */
export async function svgToCanvas(svg: SVGSVGElement, scale: number): Promise<HTMLCanvasElement | null> {
  const box = svg.getBoundingClientRect();
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const from = [svg, ...svg.querySelectorAll('*')];
  const to = [clone, ...clone.querySelectorAll('*')];
  from.forEach((el, i) => {
    const cs = getComputedStyle(el);
    const target = to[i] as SVGElement;
    for (const prop of SVG_PROPS) target.style.setProperty(prop, cs.getPropertyValue(prop));
  });
  clone.setAttribute('width', String(box.width));
  clone.setAttribute('height', String(box.height));
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise((ok, ko) => { img.onload = ok; img.onerror = ko; img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(box.width * scale);
    canvas.height = Math.round(box.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// @ts-expect-error -- el tsconfig de la web no carga los tipos de Node, pero Vitest corre en Node (y ahí `?raw` de un
// .css llega vacío porque Vitest no procesa CSS).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string): string => readFileSync(new URL(file, import.meta.url), 'utf8');

/*
 * El tema oscuro se escribe dos veces en cada hoja: con el tema forzado (Ajustes → Oscuro, `data-theme='dark'`) y
 * con «Sistema» cuando Windows o el móvil están en oscuro (la media query). CSS no deja juntar un atributo y una media
 * query en la misma regla, y el tema no se puede fijar por JS antes del primer pintado sin un destello. Para que las
 * dos copias no se separen (un color cambiado solo en una), este test exige que digan lo mismo.
 */

/** Declaraciones `--token: valor` (y `color-scheme`) de la primera regla que empieza por `selector {`. */
function tokens(css: string, selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`No está la regla ${selector}`);
  const body = css.slice(start + selector.length + 2, css.indexOf('}', start));
  return new Map(
    [...body.matchAll(/(--[\w-]+|color-scheme)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]),
  );
}

const withoutScheme = (m: Map<string, string>) => new Map([...m].filter(([k]) => k !== 'color-scheme'));

describe('tokens del tema oscuro', () => {
  it('styles.css: el oscuro forzado y el del sistema son iguales', () => {
    const css = read('./styles.css');
    const forced = tokens(css, ":root[data-theme='dark']");
    const system = tokens(css, "  :root:not([data-theme='light'])");
    expect(forced.size).toBeGreaterThan(10);
    expect(withoutScheme(system)).toEqual(withoutScheme(forced));
  });

  it('skin-paper.css: el oscuro forzado y el del sistema son iguales', () => {
    const css = read('./skin-paper.css');
    const forced = tokens(css, ":root[data-skin='paper'][data-theme='dark']");
    const system = tokens(css, "  :root[data-skin='paper']:not([data-theme='light'])");
    expect(forced.size).toBeGreaterThan(10);
    expect(withoutScheme(system)).toEqual(withoutScheme(forced));
  });
});

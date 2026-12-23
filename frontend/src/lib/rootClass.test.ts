// @ts-expect-error -- el tsconfig de la web no carga los tipos de Node, pero Vitest corre en Node (como en themeTokens.test.ts).
import { readFileSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';

const classes = new Set<string>();
beforeEach(() => {
  classes.clear();
  vi.resetModules();
  vi.stubGlobal('document', { documentElement: { classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c) } } });
});

it('la clase sigue puesta mientras la use alguien, y soltarla dos veces no la quita a otro', async () => {
  const { holdRootClass } = await import('./rootClass.ts');
  const one = holdRootClass('has-ficha');
  const two = holdRootClass('has-ficha');
  one();
  one();
  expect(classes.has('has-ficha')).toBe(true);
  two();
  expect(classes.has('has-ficha')).toBe(false);
});

it.each(['styles.css', 'skin-paper.css'])('%s no lleva :has() en la raíz (repasa la página entera en cada cambio)', (file) => {
  const text: string = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  expect(text.length).toBeGreaterThan(1000);
  const css = text.replace(/\/\*[\s\S]*?\*\//g, '');
  expect(css).not.toMatch(/(?:html|:root|body)[\w.[\]='"-]*:has\(/);
});

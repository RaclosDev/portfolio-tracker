// ESLint del frontend: TypeScript recomendado y reglas de hooks de React. `npm run lint` falla con cualquier aviso
// (--max-warnings 0): un aviso que no rompe la CI se queda para siempre. Las reglas con tipos
// (recommendedTypeChecked) dan hoy 152 avisos, casi todos de estilo (aserciones de más, promesas de `navigate`);
// se dejan para cuando se puedan limpiar de una vez.
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'playwright-report/**', 'playwright-report-api/**', 'test-results/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  { files: ['vite.config.ts', 'playwright.config.ts', 'playwright.api.config.ts', 'e2e/**', 'e2e-api/**', 'scripts/**'], languageOptions: { globals: { ...globals.node } } },
  { files: ['public/sw.js'], languageOptions: { globals: { ...globals.serviceworker } } },
);

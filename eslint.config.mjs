// Lint rules for the whole repo. `npm run lint` must stay at zero problems (CI and the pre-commit hook run it).
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['studio/js/vendor/**', '**/.out/**', 'node_modules/**', 'supabase/**'] },
  js.configs.recommended,
  {
    rules: {
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
      'no-shadow': 'error', // a local named like an import hides it (e.g. `const seg = …` next to `import { seg }`)
      'no-var': 'error',
      'prefer-const': ['error', { destructuring: 'all' }],
      eqeqeq: ['error', 'smart'],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  // the app: ES modules in the browser
  { files: ['studio/**/*.js'], languageOptions: { sourceType: 'module', globals: { ...globals.browser } } },
  { files: ['studio/sw.js'], languageOptions: { sourceType: 'script', globals: { ...globals.serviceworker } } },
  // tooling and tests run in Node; e2e specs also send functions into the page (browser globals + __m)
  { files: ['tools/**/*.js', 'tests/**/*.js'], languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } } },
  { files: ['tests/**/*.js'], languageOptions: { globals: { ...globals.browser, __m: 'readonly' } } },
];

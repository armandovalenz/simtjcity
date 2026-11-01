import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import { defineConfig, globalIgnores } from 'eslint/config';

const FEATURES = ['editor', 'playback', 'realtime', 'comparison'];

/**
 * Forbid imports from sibling features (structure.md). Matches the import
 * string: `../playback/x`, `../../features/playback/x`, `@/features/playback`.
 * @param {string} feature
 */
const featureBoundary = (feature) => {
  const others = FEATURES.filter((f) => f !== feature).join('|');
  return {
    files: [`apps/web/src/features/${feature}/**/*.{ts,tsx}`],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: `(^|/)features/(${others})(/|$)|^(\\.\\./)+(${others})(/|$)`,
              message:
                'Features must not import sibling features (structure.md). Move shared code to src/shared.',
            },
          ],
        },
      ],
    },
  };
};

export default defineConfig(
  globalIgnores([
    '**/dist/',
    '**/build/',
    '**/coverage/',
    '**/cdk.out/',
    '**/node_modules/',
    'packages/contracts/schema/',
  ]),
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  { files: ['**/*.{js,mjs,cjs}'], extends: [tseslint.configs.disableTypeChecked] },
  ...FEATURES.map(featureBoundary),
  prettier,
);

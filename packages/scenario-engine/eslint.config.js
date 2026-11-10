// Root config plus the purity rules of the scenario engine (2d-editor 9.3): the
// package computes, it does not touch the DOM, the network, the file system or AWS.
import { defineConfig, globalIgnores } from 'eslint/config';
import root from '../../eslint.config.js';

const RESTRICTED_MODULES = [
  'react',
  'react-dom',
  'maplibre-gl',
  'three',
  'fs',
  'path',
  'http',
  'https',
];
const RESTRICTED_PATTERNS = [
  'react/*',
  'react-dom/*',
  'maplibre-gl/*',
  'three/*',
  '@aws-sdk/*',
  'node:*',
  'fs/*',
  'path/*',
  '@simtj/web',
  '@simtj/web/**',
];
const RESTRICTED_GLOBALS = [
  'window',
  'document',
  'navigator',
  'localStorage',
  'sessionStorage',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'process',
];

export default defineConfig(
  // Negative-check fixtures break the purity rules on purpose; purity-lint.test.ts lints them.
  globalIgnores(['eslint-fixtures/']),
  ...root,
  {
    files: ['src/**/*.ts', 'eslint-fixtures/**/*.ts'],
    ignores: ['src/**/*.test.ts', 'src/testing/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: RESTRICTED_MODULES.map((name) => ({
            name,
            message: 'scenario-engine is pure (2d-editor 9.3).',
          })),
          patterns: RESTRICTED_PATTERNS.map((group) => ({
            group: [group],
            message: 'scenario-engine is pure (2d-editor 9.3).',
          })),
        },
      ],
      'no-restricted-globals': [
        'error',
        ...RESTRICTED_GLOBALS.map((name) => ({
          name,
          message: 'scenario-engine is pure (2d-editor 9.3).',
        })),
      ],
    },
  },
);

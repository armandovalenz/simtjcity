/**
 * Playback_Core purity rules (X-04, Requirement 12.1): no renderer, UI framework,
 * Node builtin, DOM global, timer or wall clock. Shared by `eslint.config.js`
 * (applied to `src/**`) and by `src/purity-lint.test.ts` (applied to the fixtures).
 */
const FORBIDDEN_PATHS = ['maplibre-gl', 'three', 'react', 'react-dom', '@simtj/web'];
const FORBIDDEN_PATTERNS = ['@simtj/web/**', 'node:*'];
const FORBIDDEN_GLOBALS = [
  'window',
  'document',
  'navigator',
  'performance',
  'requestAnimationFrame',
  'fetch',
  'setTimeout',
  'setInterval',
  'Date',
];
const IMPORT_MESSAGE = 'Playback_Core is pure: no renderer, UI or Node imports (Requirement 12.1).';
const GLOBAL_MESSAGE = 'Playback_Core is pure: inject time and I/O (Requirement 12.1).';

/**
 * @param {string[]} files
 * @param {string[]} [ignores]
 */
export function purityRules(files, ignores = []) {
  return {
    files,
    ignores,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: FORBIDDEN_PATHS.map((name) => ({ name, message: IMPORT_MESSAGE })),
          patterns: [{ group: FORBIDDEN_PATTERNS, message: IMPORT_MESSAGE }],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...FORBIDDEN_GLOBALS.map((name) => ({ name, message: GLOBAL_MESSAGE })),
      ],
    },
  };
}

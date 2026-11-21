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

/** Modules that carry traffic data or traffic-derived state (Requirement 18.7, 18.8). */
const TRAFFIC_MODULES = [
  'interpolator',
  'track-window',
  'grouper',
  'view-model',
  'live-feed',
  'detail',
  'scene-summary',
  'focus-targets',
  'camera-rig',
];

/**
 * The pedestrian modules must not import any traffic module (Requirements 18.7, 18.8). The
 * purity rules are repeated here because a later `no-restricted-imports` block replaces an
 * earlier one for the same files.
 *
 * @param {string[]} files
 * @param {string[]} [ignores]
 * @param {string[]} [allowed] traffic modules this file may still import
 */
export function pedestrianIsolationRules(files, ignores = [], allowed = []) {
  const base = purityRules(files, ignores);
  const forbidden = TRAFFIC_MODULES.filter((m) => !allowed.includes(m));
  const message =
    'Ambient pedestrians read no traffic data: do not import traffic modules (Requirement 18.8).';
  const options = /** @type {any} */ (base.rules?.['no-restricted-imports'])?.[1] ?? {};
  return {
    ...base,
    rules: {
      ...base.rules,
      'no-restricted-imports': [
        'error',
        {
          paths: options.paths ?? [],
          patterns: [
            ...(options.patterns ?? []),
            {
              group: forbidden.flatMap((m) => [`**/${m}`, `**/${m}.js`, `**/${m}.ts`]),
              message,
            },
          ],
        },
      ],
    },
  };
}

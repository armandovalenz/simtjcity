// Web ESLint config: the root config plus the web-shell rules (feature isolation, src/shared and
// src/app import rules, i18n literal rules, no-console). Globs are relative to apps/web, because
// the root config's `apps/web/...` globs do not match when ESLint runs from this directory.
import { defineConfig, globalIgnores } from 'eslint/config';
import react from 'eslint-plugin-react';
import rootConfig from '../../eslint.config.js';

const FEATURES = ['editor', 'playback', 'realtime', 'comparison'];
const featureNames = (list) => list.join('|');

/** Sources that reach `src/app` from anywhere: `../../app/x`, `src/app/x`, `@/app/x`. */
const APP_IMPORT = '^(\\.\\./)+app(/|$)|(^|/)src/app(/|$)|^@/app(/|$)';

/** Sources that reach a Feature_Module directory: `../x`, `features/x`, `@/features/x`. */
const featureImport = (names) =>
  `(^|/)features/(${featureNames(names)})(/|$)|^(\\.\\./)+(${featureNames(names)})(/|$)`;

const NO_APP = {
  regex: APP_IMPORT,
  message: 'Only src/app/** may import src/app (structure.md, 4.3).',
};

const sameLevelFeature = (feature) => ({
  files: [`src/features/${feature}/**/*.{ts,tsx}`],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            regex: featureImport(FEATURES.filter((f) => f !== feature)),
            message:
              'Features must not import sibling features (structure.md). Move shared code to src/shared.',
          },
          { ...NO_APP, message: 'Features must not import src/app (4.3). Use src/shared.' },
        ],
      },
    ],
  },
});

/**
 * Task 42.6: the ambient-pedestrian modules stay independent of the traffic modules (Requirements
 * 23.7, 23.8). ESLint replaces, not merges, `no-restricted-imports` per matching block, so this
 * block repeats the playback sibling-feature and src/app patterns.
 */
const PEDESTRIAN_TRAFFIC_IMPORT =
  '(^|/)(layers/(vehicle|telemetry|congestion)-layer|session/(edge-metrics|live-feed-binding)|chunks)(/|$)|^\\./(vehicle|telemetry|congestion)-layer$';
const pedestrianIsolation = {
  files: [
    'src/features/playback/layers/pedestrian-*.{ts,tsx}',
    'src/features/playback/pedestrians/**/*.{ts,tsx}',
  ],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          ...sameLevelFeature('playback').rules['no-restricted-imports'][1].patterns,
          {
            regex: PEDESTRIAN_TRAFFIC_IMPORT,
            message:
              'Ambient pedestrian modules must not import the vehicle, telemetry or congestion layers, edge metrics, the live feed binding or chunks (23.7, 23.8).',
          },
        ],
      },
    ],
  },
};
const sharedBoundary = {
  files: ['src/shared/**/*.{ts,tsx}'],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          { ...NO_APP, message: 'src/shared must not import src/app (4.3).' },
          {
            regex: featureImport(FEATURES),
            message: 'src/shared must not import Feature_Modules (4.3).',
          },
        ],
      },
    ],
  },
};

const FEATURE_IMPORT_ANY = featureImport(FEATURES);

// src/app may reach a feature only from src/app/features/registry.ts and only through import().
const appBoundary = {
  files: ['src/app/**/*.{ts,tsx}'],
  ignores: ['src/app/features/registry.ts'],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            regex: FEATURE_IMPORT_ANY,
            message:
              'Only src/app/features/registry.ts may load a feature, through import() (WS-16).',
          },
        ],
      },
    ],
  },
};

const ATTRIBUTES = 'aria-label|aria-description|title|alt|placeholder';
const LITERAL_TYPES = 'Literal|TemplateLiteral';

const I18N_SELECTORS = [
  {
    selector: `JSXAttribute[name.name=/^(${ATTRIBUTES})$/][value.type='Literal']`,
    message: 'Take user-visible attribute text from the Message_Catalog (15.4, 15.5).',
  },
  {
    selector: `JSXAttribute[name.name=/^(${ATTRIBUTES})$/][value.type='JSXExpressionContainer'][value.expression.type=/^(${LITERAL_TYPES})$/]`,
    message: 'Take user-visible attribute text from the Message_Catalog (15.4, 15.5).',
  },
  {
    selector: `AssignmentExpression[left.type='MemberExpression'][left.object.name='document'][left.property.name='title'][right.type=/^(${LITERAL_TYPES})$/]`,
    message: 'Set document.title from the Message_Catalog (15.4, 15.5).',
  },
  {
    selector: `BinaryExpression[operator='+']:has(> CallExpression[callee.name='t'])`,
    message: 'Do not concatenate a catalog string with another value. Use a {placeholder} (15.11).',
  },
  {
    selector: `TemplateLiteral[expressions.length>=2]:has(> CallExpression[callee.name='t'])`,
    message:
      'Do not mix a catalog string with another value in a template. Use a {placeholder} (15.11).',
  },
];

// Static imports of a feature are forbidden even in the registry: it loads them with import().
const REGISTRY_SELECTORS = [
  ...I18N_SELECTORS,
  {
    selector: `ImportDeclaration[source.value=/(^|\\/)(${featureNames(FEATURES)})(\\/|$)/]`,
    message: 'The registry must load features with import(), not a static import (WS-16).',
  },
];

const I18N_FILES = ['src/{app,shared,features}/**/*.{ts,tsx}'];
const TEST_FILES = ['**/*.test.{ts,tsx}', '**/*.browser.test.{ts,tsx}'];

export const webRuleBlocks = [
  ...FEATURES.map(sameLevelFeature),
  pedestrianIsolation,
  sharedBoundary,
  appBoundary,
  {
    files: ['src/app/features/registry.ts'],
    rules: {
      'no-restricted-imports': 'off',
      'no-restricted-syntax': ['error', ...REGISTRY_SELECTORS],
    },
  },
  {
    files: I18N_FILES,
    ignores: [...TEST_FILES, 'src/app/features/registry.ts'],
    plugins: { react },
    settings: { react: { version: 'detect' } },
    rules: {
      // Text nodes and string children. The listed attributes are covered by the selectors below,
      // so structural props such as className="x" and role="alert" stay allowed.
      'react/jsx-no-literals': ['error', { noStrings: true, ignoreProps: true }],
      'no-restricted-syntax': ['error', ...I18N_SELECTORS],
    },
  },
  {
    files: ['src/app/features/registry.ts'],
    plugins: { react },
    settings: { react: { version: 'detect' } },
    rules: { 'react/jsx-no-literals': ['error', { noStrings: true, ignoreProps: true }] },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'test/**/*.{ts,tsx}'],
    rules: { 'no-console': 'error' },
  },
  {
    files: ['src/shared/logging/client-logger.ts'],
    rules: { 'no-console': 'off' },
  },
];

export default defineConfig(
  globalIgnores(['dist/', 'dist-test/', 'eslint-fixtures/']),
  rootConfig,
  ...webRuleBlocks,
);

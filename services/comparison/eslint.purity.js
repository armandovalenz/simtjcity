// Purity rules for the decision folders (design "Module dependencies"). They import
// nothing from app/ or adapters/, no AWS SDK, no filesystem, and never read a clock.
export const PURE_FOLDERS = ['engine', 'identity', 'access', 'eligibility', 'listing', 'request'];

export const purityConfig = {
  files: PURE_FOLDERS.map((f) => `src/${f}/**/*.ts`),
  ignores: ['**/*.test.ts'],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            group: ['**/app/**', '../app', '../app/*'],
            message: 'Pure code must not import app/.',
          },
          {
            group: ['**/adapters/**', '../adapters', '../adapters/*'],
            message: 'Pure code must not import adapters/.',
          },
          { group: ['@aws-sdk/*'], message: 'Pure code must not import the AWS SDK.' },
          { group: ['node:fs', 'fs', 'node:fs/*', 'fs/*'], message: 'Pure code must not use fs.' },
        ],
      },
    ],
    'no-restricted-syntax': [
      'error',
      {
        selector: "NewExpression[callee.name='Date']",
        message: 'Pure code must not read the clock (new Date).',
      },
      {
        selector: "MemberExpression[object.name='Date']",
        message: 'Pure code must not read the clock (Date.*).',
      },
    ],
  },
};

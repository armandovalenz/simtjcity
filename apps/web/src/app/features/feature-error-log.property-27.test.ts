// Feature: web-shell-auth, Property 27: Log entries carry no secret, token, email or long text
// Validates: Requirements 1.16, 12.4, 14.2, 14.3, 14.4, 18.15, 19.22
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  JWT_PATTERN,
  EMAIL_PATTERN,
  MAX_TEXT_LENGTH,
  REDACT_KEYS,
  REDACTED,
  sanitizeEntry,
} from '../../shared/logging/sanitize';
import type { LogEntry } from '../../shared/logging/types';
import { buildFeatureErrorLog } from './feature-error-log';
import type { FeatureName } from './retryable-lazy';

const REDACT_KEY_LIST = [...REDACT_KEYS];

const randomCase = (key: string): fc.Arbitrary<string> =>
  fc.array(fc.boolean(), { minLength: key.length, maxLength: key.length }).map((flags) =>
    Array.from(key)
      .map((c, i) => (flags[i] === true ? c.toUpperCase() : c))
      .join(''),
  );

const jwtLike = fc
  .tuple(...[0, 1, 2].map(() => fc.stringMatching(/^[A-Za-z0-9_-]{4,20}$/)))
  .map((parts) => parts.join('.'));
const emailLike = fc
  .tuple(fc.stringMatching(/^[a-z]{1,8}$/), fc.stringMatching(/^[a-z]{1,8}$/))
  .map(([a, b]) => `${a}@${b}.com`);
const longText = fc.string({ minLength: 300, maxLength: 2000 });
const errorWithPaths = fc
  .tuple(fc.string(), fc.stringMatching(/^[a-z]{3,10}$/))
  .map(([message, name]) => {
    const e = new Error(`${message} /home/dev/app/${name}.ts token=abc`);
    e.stack = `Error: ${message}\n    at /home/dev/app/${name}.ts:1:1`;
    return e;
  });

const leaf: fc.Arbitrary<unknown> = fc.oneof(
  fc.string({ maxLength: 40 }).filter((s) => !EMAIL_PATTERN.test(s) && !JWT_PATTERN.test(s)),
  fc.integer(),
  fc.boolean(),
  jwtLike,
  emailLike,
  longText,
  errorWithPaths,
);

const value: fc.Arbitrary<unknown> = fc.letrec((tie) => ({
  node: fc.oneof(
    { depthSize: 'small', maxDepth: 3 },
    leaf,
    fc.array(tie('node'), { maxLength: 5 }),
    fc.dictionary(fc.constantFrom('a', 'b', 'note', 'items'), tie('node'), { maxKeys: 3 }),
  ),
})).node;

function walk(
  v: unknown,
  visit: (key: string | null, v: unknown) => void,
  key: string | null = null,
): void {
  visit(key, v);
  if (Array.isArray(v))
    v.forEach((x) => {
      walk(x, visit, null);
    });
  else if (typeof v === 'object' && v !== null) {
    for (const [k, x] of Object.entries(v)) walk(x, visit, k);
  }
}

describe('Property 27: log entries carry no secret, token, email or long text', () => {
  it('sanitizeEntry redacts keys, JWTs and emails, truncates text and drops error text', () => {
    fc.assert(
      fc.property(
        fc.dictionary(fc.string({ maxLength: 8 }), value, { maxKeys: 4 }),
        fc.array(fc.tuple(fc.constantFrom(...REDACT_KEY_LIST).chain(randomCase), value), {
          maxLength: 3,
        }),
        (fields, redactables) => {
          const extra: Record<string, unknown> = {};
          for (const [k, v] of redactables) extra[k] = v;
          const entry = { ...fields, ...extra, level: 'info', event: 'x' } as LogEntry;
          const clean = sanitizeEntry(entry);
          walk(clean, (key, v) => {
            // An Error becomes `{ name: 'Error' }` and never carries its message or stack.
            const isErrorName = key === 'name' && v === 'Error';
            if (key !== null && REDACT_KEYS.has(key.toLowerCase()) && !isErrorName) {
              expect(v).toBe(REDACTED);
            }
            if (typeof v === 'string') {
              expect(v.length).toBeLessThanOrEqual(Math.max(MAX_TEXT_LENGTH, REDACTED.length));
              expect(EMAIL_PATTERN.test(v)).toBe(false);
              expect(JWT_PATTERN.test(v)).toBe(false);
              expect(v).not.toContain('/home/dev');
              expect(v).not.toContain('token=abc');
            }
          });
        },
      ),
    );
  });

  it('keeps fields that no rule covers', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z]{1,12}$/), fc.integer(), (event, durationMs) => {
        const clean = sanitizeEntry({ level: 'warn', event, durationMs, failureCategory: 'X' });
        expect(clean).toEqual({ level: 'warn', event, durationMs, failureCategory: 'X' });
      }),
    );
  });

  it('buildFeatureErrorLog holds only the five documented fields and no error text', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<FeatureName>('editor', 'playback', 'realtime', 'comparison'),
        fc.oneof(
          errorWithPaths,
          fc.string(),
          fc.constant(new TypeError('Failed to fetch dynamically imported module')),
        ),
        fc.uuid(),
        (feature, error, correlationId) => {
          const log = buildFeatureErrorLog(feature, error, correlationId);
          expect(Object.keys(log).sort()).toEqual(
            ['correlationId', 'errorName', 'event', 'failureCategory', 'feature', 'level'].sort(),
          );
          const text = JSON.stringify(sanitizeEntry(log));
          expect(text).not.toContain('/home/dev');
          expect(text).not.toContain('token=abc');
          expect(text).not.toContain('dynamically imported');
          expect(log.event).toBe('feature.error');
        },
      ),
    );
  });
});

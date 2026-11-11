// Feature: 3d-playback, Property 19: Playback logs carry only allowed fields
// Validates: Requirements 8.11
import fc from 'fast-check';
import { describe, it } from 'vitest';
import { buildPlaybackLog, PLAYBACK_LOG_CATEGORIES } from './logging';
import { expect } from 'vitest';

// `level` is part of every shell `LogEntry`; the other keys are the design's closed set.
const ALLOWED = new Set([
  'level',
  'event',
  'failureCategory',
  'runId',
  'projectId',
  'scenarioVersionId',
  'correlationId',
  'chunkIndex',
  'durationMs',
  'decodeMs',
  'count',
  'httpStatus',
]);

const idChars = '0123456789abcdef';
const arbHex = (n: number): fc.Arbitrary<string> =>
  fc
    .array(fc.constantFrom(...idChars.split('')), { minLength: n, maxLength: n })
    .map((a) => a.join(''));
const arbRunId = arbHex(8).map((h) => `run-${h}`);
const arbUrl = fc
  .webUrl()
  .map(
    (u) => `${u.replace(/^http:/, 'https:')}?X-Amz-Signature=${'a'.repeat(16)}&X-Amz-Credential=x`,
  );
const arbJwt = fc
  .tuple(arbHex(12), arbHex(12), arbHex(12))
  .map(([a, b, c]) => `eyJ${a}.eyJ${b}.${c}`);
const arbValue = fc.oneof(
  arbRunId,
  arbUrl,
  arbJwt,
  fc.double({ noNaN: false }),
  fc.string(),
  fc.constant(null),
  fc.constant(undefined),
);
const arbFields = fc.dictionary(
  fc.oneof(
    fc.constantFrom(
      'runId',
      'projectId',
      'scenarioVersionId',
      'correlationId',
      'chunkIndex',
      'durationMs',
      'decodeMs',
      'count',
      'httpStatus',
    ),
    fc.string({ minLength: 1, maxLength: 12 }),
  ),
  arbValue,
);

describe('Property 19: Playback logs carry only allowed fields', () => {
  it('copies only the closed key set and no URL, query string or JWT', () => {
    fc.assert(
      fc.property(fc.constantFrom(...PLAYBACK_LOG_CATEGORIES), arbFields, (category, fields) => {
        const entry = buildPlaybackLog(category, fields);
        for (const key of Object.keys(entry)) expect(ALLOWED.has(key)).toBe(true);
        for (const value of Object.values(entry)) {
          if (typeof value !== 'string') continue;
          expect(value).not.toMatch(/https:\/\/|X-Amz-|\?|^eyJ[\w-]+\.eyJ/);
        }
      }),
    );
  });
});

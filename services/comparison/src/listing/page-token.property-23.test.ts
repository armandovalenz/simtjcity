// Feature: scenario-comparison, Property 23: Page tokens round-trip and reject everything else
import { projectIdArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  comparisonsPartition,
  decodePageToken,
  encodePageToken,
  MAX_PAGE_TOKEN_LENGTH,
} from './page-token.js';

const keyArb = fc.record({
  PK: fc.string({ minLength: 1, maxLength: 60 }),
  SK: fc.string({ minLength: 1, maxLength: 20 }),
  GSI1SK: fc.string({ minLength: 1, maxLength: 80 }),
});

describe('Property 23: Page tokens round-trip and reject everything else', () => {
  it('Validates: Requirements 13.5', () => {
    fc.assert(
      fc.property(
        projectIdArbitrary,
        projectIdArbitrary,
        keyArb,
        fc.string(),
        fc.nat(),
        (p, other, k, junk, cut) => {
          const lastKey = { ...k, GSI1PK: comparisonsPartition(p) };
          const token = encodePageToken({ projectId: p, lastKey });
          expect(token.length).toBeLessThanOrEqual(MAX_PAGE_TOKEN_LENGTH);
          expect(decodePageToken(token, p)).toEqual(lastKey);
          if (other !== p) expect(decodePageToken(token, other)).toEqual({ error: 'INVALID' });
          // A token naming another partition is rejected even for the same projectId.
          const foreign = encodePageToken({
            projectId: p,
            lastKey: { ...lastKey, GSI1PK: comparisonsPartition(other) },
          });
          if (other !== p) expect(decodePageToken(foreign, p)).toEqual({ error: 'INVALID' });
          // A truncated token cannot decode.
          const truncated = token.slice(0, Math.max(0, token.length - 1 - (cut % token.length)));
          expect(decodePageToken(truncated, p)).toEqual({ error: 'INVALID' });
          // Arbitrary strings are rejected unless they are exactly this token.
          if (junk !== token) expect(decodePageToken(junk, p)).toEqual({ error: 'INVALID' });
          expect(decodePageToken(`${token}${'A'.repeat(MAX_PAGE_TOKEN_LENGTH)}`, p)).toEqual({
            error: 'INVALID',
          });
        },
      ),
    );
  });
});

// Feature: web-shell-auth, Property 36: Failed requests never change the displayed list
// Validates: Requirements 18.21, 19.21
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ApiResult, ClientError } from '../../shared/api/types';
import { applyRowResult } from './users-reducer';

interface Row {
  userSub: string;
  label: string;
}

const rowArb: fc.Arbitrary<Row> = fc.record({ userSub: fc.uuid(), label: fc.string() });
const rowsArb = fc.array(rowArb, { maxLength: 20 });

const failure: fc.Arbitrary<ApiResult<Row | null>> = fc
  .constantFrom<ClientError['source']>('server', 'gateway', 'network', 'client')
  .map((source) => ({
    ok: false as const,
    error: {
      envelope: {
        code: 'SERVICE_UNAVAILABLE' as const,
        message: 'x',
        correlationId: '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f',
        retryable: true,
      },
      status: 503,
      source,
    },
  }));

describe('Property 36: failed requests never change the displayed list', () => {
  it('returns the very same rows for any failed result, replace or remove', () => {
    fc.assert(
      fc.property(
        rowsArb,
        fc.uuid(),
        failure,
        fc.constantFrom('replace', 'remove'),
        (rows, target, result, op) => {
          expect(applyRowResult(rows, target, result, op)).toBe(rows);
        },
      ),
    );
  });

  it('replaces only the target row on success', () => {
    fc.assert(
      fc.property(rowsArb, rowArb, (rows, replacement) => {
        const result: ApiResult<Row | null> = {
          ok: true,
          status: 200,
          data: replacement,
          correlationId: 'c',
        };
        const next = applyRowResult(rows, replacement.userSub, result, 'replace');
        expect(next).toHaveLength(rows.length);
        next.forEach((row, i) => {
          const before = rows[i];
          expect(row).toBe(before?.userSub === replacement.userSub ? replacement : before);
        });
      }),
    );
  });

  it('removes only the target row on a successful 204', () => {
    fc.assert(
      fc.property(rowsArb, fc.uuid(), (rows, target) => {
        const result: ApiResult<Row | null> = {
          ok: true,
          status: 204,
          data: null,
          correlationId: 'c',
        };
        const next = applyRowResult(rows, target, result, 'remove');
        expect(next).toEqual(rows.filter((r) => r.userSub !== target));
      }),
    );
  });
});

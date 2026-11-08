import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  IDEMPOTENCY_LOCK_SECONDS,
  decideIdempotency,
  requestHash,
  type IdemRecord,
} from './gate.js';

const NOW = 1_800_000_000;
const HASH = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const RESERVED = { projectId: 'prj-01', areaId: 'area-01' };

const inProgress = (
  over: Partial<{ lockExpiresAt: number; expiresAt: number; hash: string }> = {},
): IdemRecord => ({
  state: 'IN_PROGRESS',
  requestHash: over.hash ?? HASH,
  reserved: RESERVED,
  lockExpiresAt: over.lockExpiresAt ?? NOW + 10,
  expiresAt: over.expiresAt ?? NOW + 1000,
});
const retryable: IdemRecord = {
  state: 'RETRYABLE',
  requestHash: HASH,
  reserved: RESERVED,
  expiresAt: NOW + 1000,
};
const completed: IdemRecord = {
  state: 'COMPLETED',
  requestHash: HASH,
  status: 201,
  body: '{"projectId":"prj-01"}',
  expiresAt: NOW + 1000,
};

describe('decideIdempotency examples', () => {
  it('no record: fresh PROCEED with no reserved IDs', () => {
    expect(decideIdempotency(null, HASH, NOW)).toEqual({
      kind: 'PROCEED',
      reserved: {},
      takeover: false,
    });
  });

  it('expired record counts as absent, even with a different hash', () => {
    const expired = { ...completed, expiresAt: NOW - 1 };
    expect(decideIdempotency(expired, OTHER, NOW)).toEqual({
      kind: 'PROCEED',
      reserved: {},
      takeover: false,
    });
  });

  it('a record expiring exactly now is still live', () => {
    expect(decideIdempotency({ ...completed, expiresAt: NOW }, HASH, NOW).kind).toBe('REPLAY');
  });

  it('COMPLETED with the same hash replays status and body', () => {
    expect(decideIdempotency(completed, HASH, NOW)).toEqual({
      kind: 'REPLAY',
      status: 201,
      body: '{"projectId":"prj-01"}',
    });
  });

  it('a different hash is CONFLICT in every state', () => {
    for (const record of [
      completed,
      retryable,
      inProgress(),
      inProgress({ lockExpiresAt: NOW - 5 }),
    ]) {
      expect(decideIdempotency(record, OTHER, NOW)).toEqual({ kind: 'CONFLICT' });
    }
  });

  it('RETRYABLE takes over and reuses the reserved IDs', () => {
    expect(decideIdempotency(retryable, HASH, NOW)).toEqual({
      kind: 'PROCEED',
      reserved: RESERVED,
      takeover: true,
    });
  });

  it('IN_PROGRESS with a live lock is BUSY', () => {
    expect(decideIdempotency(inProgress(), HASH, NOW)).toEqual({ kind: 'BUSY' });
    expect(decideIdempotency(inProgress({ lockExpiresAt: NOW }), HASH, NOW)).toEqual({
      kind: 'BUSY',
    });
  });

  it('IN_PROGRESS with an expired lock takes over and reuses the reserved IDs', () => {
    expect(decideIdempotency(inProgress({ lockExpiresAt: NOW - 1 }), HASH, NOW)).toEqual({
      kind: 'PROCEED',
      reserved: RESERVED,
      takeover: true,
    });
  });

  it('lock is 60 seconds', () => {
    expect(IDEMPOTENCY_LOCK_SECONDS).toBe(60);
  });
});

describe('requestHash', () => {
  const body = new TextEncoder().encode('{"name":"Zona Rio"}');

  it('is 64 lowercase hex characters', () => {
    expect(requestHash('POST /projects', {}, body)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('known value: changes with the route, a path parameter and the body', () => {
    const base = requestHash('POST /projects/{projectId}/areas', { projectId: 'prj-1' }, body);
    expect(
      requestHash('POST /projects/{projectId}/scenarios', { projectId: 'prj-1' }, body),
    ).not.toBe(base);
    expect(requestHash('POST /projects/{projectId}/areas', { projectId: 'prj-2' }, body)).not.toBe(
      base,
    );
    expect(
      requestHash('POST /projects/{projectId}/areas', { projectId: 'prj-1' }, new Uint8Array([1])),
    ).not.toBe(base);
  });

  it('does not depend on path parameter order', () => {
    expect(requestHash('r', { a: '1', b: '2' }, body)).toBe(
      requestHash('r', { b: '2', a: '1' }, body),
    );
  });

  it('cannot be confused by moving bytes between route and body', () => {
    expect(requestHash('r\n', {}, new Uint8Array())).not.toBe(
      requestHash('r', {}, new TextEncoder().encode('\n')),
    );
  });

  it('Property 11 (hash part): equal inputs hash equally; different bodies hash differently; Validates: Requirements 12.3, 12.4', () => {
    const params = fc.dictionary(fc.string({ maxLength: 8 }), fc.string({ maxLength: 8 }), {
      maxKeys: 4,
    });
    fc.assert(
      fc.property(
        fc.string({ maxLength: 20 }),
        params,
        fc.uint8Array({ maxLength: 64 }),
        fc.uint8Array({ maxLength: 64 }),
        (route, p, a, b) => {
          expect(requestHash(route, p, a)).toBe(requestHash(route, { ...p }, Uint8Array.from(a)));
          if (Buffer.compare(Buffer.from(a), Buffer.from(b)) !== 0) {
            expect(requestHash(route, p, a)).not.toBe(requestHash(route, p, b));
          }
        },
      ),
    );
  });
});

describe('decideIdempotency properties', () => {
  const hashArb = fc.constantFrom(HASH, OTHER);
  const recordArb: fc.Arbitrary<IdemRecord> = fc.oneof(
    fc.record({
      state: fc.constant('IN_PROGRESS' as const),
      requestHash: hashArb,
      reserved: fc.constant(RESERVED),
      lockExpiresAt: fc.integer({ min: NOW - 100, max: NOW + 100 }),
      expiresAt: fc.integer({ min: NOW - 100, max: NOW + 100 }),
    }),
    fc.record({
      state: fc.constant('RETRYABLE' as const),
      requestHash: hashArb,
      reserved: fc.constant(RESERVED),
      expiresAt: fc.integer({ min: NOW - 100, max: NOW + 100 }),
    }),
    fc.record({
      state: fc.constant('COMPLETED' as const),
      requestHash: hashArb,
      status: fc.constantFrom(200, 201, 400, 404),
      body: fc.string({ maxLength: 20 }),
      expiresAt: fc.integer({ min: NOW - 100, max: NOW + 100 }),
    }),
  );

  it('Property 11 (gate part): decision matches the model; Validates: Requirements 12.3, 12.4, 12.5', () => {
    fc.assert(
      fc.property(fc.option(recordArb, { nil: null }), hashArb, (record, hash) => {
        const d = decideIdempotency(record, hash, NOW);
        if (record === null || record.expiresAt < NOW) {
          expect(d).toEqual({ kind: 'PROCEED', reserved: {}, takeover: false });
        } else if (record.requestHash !== hash) {
          expect(d).toEqual({ kind: 'CONFLICT' });
        } else if (record.state === 'COMPLETED') {
          expect(d).toEqual({ kind: 'REPLAY', status: record.status, body: record.body });
        } else if (record.state === 'RETRYABLE' || record.lockExpiresAt < NOW) {
          expect(d).toEqual({ kind: 'PROCEED', reserved: RESERVED, takeover: true });
        } else {
          expect(d).toEqual({ kind: 'BUSY' });
        }
      }),
    );
  });
});

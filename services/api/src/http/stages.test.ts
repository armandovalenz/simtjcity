import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_CURSOR_LENGTH, MAX_REQUEST_BODY_BYTES, ROLES } from '@simtj/contracts';
import { parseGroupsClaim, resolveCaller } from './caller.js';
import { parseJsonBody, readIdempotencyKey, readRawBody } from './body.js';
import { DomainError } from './errors.js';
import { findIdentityFields } from './identity-fields.js';
import { decodeCursor, encodeCursor } from './cursor.js';

const SUB = '11111111-1111-4111-8111-111111111111';
const OTHER_SUB = '22222222-2222-4222-8222-222222222222';

function thrown(fn: () => unknown): DomainError {
  try {
    fn();
  } catch (e) {
    if (e instanceof DomainError) return e;
    throw e;
  }
  throw new Error('expected a DomainError');
}

describe('parseGroupsClaim / resolveCaller (Requirements 6.1 to 6.3)', () => {
  it('accepts a JSON array, a [a b] string, and a single name', () => {
    expect(parseGroupsClaim(['simtj-admin', 'x'])).toEqual(['simtj-admin', 'x']);
    expect(parseGroupsClaim('[simtj-admin simtj-player]')).toEqual(['simtj-admin', 'simtj-player']);
    expect(parseGroupsClaim('simtj-player')).toEqual(['simtj-player']);
    expect(parseGroupsClaim('["simtj-player","simtj-admin"]')).toEqual([
      'simtj-player',
      'simtj-admin',
    ]);
    expect(parseGroupsClaim('[]')).toEqual([]);
  });

  it('returns null for anything else', () => {
    for (const v of [
      undefined,
      null,
      5,
      {},
      '',
      '   ',
      'a b',
      'a,b',
      [1],
      ['a', 2],
      '[a,b]',
      '[a b',
    ]) {
      expect(parseGroupsClaim(v)).toBeNull();
    }
  });

  it('resolves sub and the highest role', () => {
    expect(resolveCaller({ sub: SUB, 'cognito:groups': '[simtj-player simtj-admin]' })).toEqual({
      sub: SUB,
      role: 'simtj-admin',
    });
  });

  it('401 UNAUTHENTICATED for a missing or malformed sub, before the role is looked at', () => {
    for (const claims of [
      undefined,
      {},
      { sub: 'nope' },
      { sub: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' },
      { sub: 7 },
    ]) {
      expect(thrown(() => resolveCaller(claims)).code).toBe('UNAUTHENTICATED');
    }
  });

  it('403 FORBIDDEN for missing, empty, unparseable or non-role groups', () => {
    for (const groups of [undefined, '[]', [], 'weird', 42, ['other-group']]) {
      expect(thrown(() => resolveCaller({ sub: SUB, 'cognito:groups': groups })).code).toBe(
        'FORBIDDEN',
      );
    }
  });

  it('property: every role value resolves from every claim spelling', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ROLES),
        fc.constantFrom('array', 'bracket', 'single'),
        (role, form) => {
          const groups = form === 'array' ? [role] : form === 'bracket' ? `[${role}]` : role;
          expect(resolveCaller({ sub: SUB, 'cognito:groups': groups }).role).toBe(role);
        },
      ),
    );
  });
});

describe('readRawBody / parseJsonBody (Requirement 16.3)', () => {
  it('returns an empty array for an absent body', () => {
    expect(readRawBody(undefined, false).byteLength).toBe(0);
    expect(parseJsonBody(new Uint8Array(0))).toBeUndefined();
  });

  it('accepts exactly the limit and rejects one byte more with 413', () => {
    const atLimit = 'a'.repeat(MAX_REQUEST_BODY_BYTES);
    expect(readRawBody(atLimit, false).byteLength).toBe(MAX_REQUEST_BODY_BYTES);
    expect(thrown(() => readRawBody(`${atLimit}a`, false)).code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('measures multi-byte UTF-8 in bytes, not characters', () => {
    const text = 'é'.repeat(MAX_REQUEST_BODY_BYTES / 2 + 1);
    expect(thrown(() => readRawBody(text, false)).code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('measures the decoded length of a base64 body', () => {
    const atLimit = Buffer.alloc(MAX_REQUEST_BODY_BYTES, 1).toString('base64');
    const over = Buffer.alloc(MAX_REQUEST_BODY_BYTES + 1, 1).toString('base64');
    expect(readRawBody(atLimit, true).byteLength).toBe(MAX_REQUEST_BODY_BYTES);
    expect(thrown(() => readRawBody(over, true)).code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('413 happens before JSON.parse: an oversized invalid-JSON body is 413, not 400', () => {
    expect(thrown(() => readRawBody('{'.repeat(MAX_REQUEST_BODY_BYTES + 1), false)).code).toBe(
      'PAYLOAD_TOO_LARGE',
    );
  });

  it('400 for invalid base64 and invalid JSON, without echoing input', () => {
    const b64 = thrown(() => readRawBody('!!!!', true));
    expect(b64.code).toBe('VALIDATION_ERROR');
    const json = thrown(() => parseJsonBody(new TextEncoder().encode('{"secret": ')));
    expect(json.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(json.fieldErrors)).not.toContain('secret');
  });

  it('property: base64 and plain bodies give the same bytes', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (s) => {
        const plain = readRawBody(s, false);
        const b64 = readRawBody(Buffer.from(s, 'utf8').toString('base64'), true);
        expect(Buffer.from(b64).equals(Buffer.from(plain))).toBe(true);
      }),
    );
  });
});

describe('readIdempotencyKey (Requirement 12.1)', () => {
  const GOOD = 'abcdefgh12345678';
  it('accepts 16 to 128 characters of [A-Za-z0-9_-], any header case', () => {
    expect(readIdempotencyKey({ 'Idempotency-Key': GOOD })).toBe(GOOD);
    expect(readIdempotencyKey({ 'idempotency-key': 'a'.repeat(128) })).toBe('a'.repeat(128));
    expect(readIdempotencyKey({ 'idempotency-key': 'A_-'.repeat(6) })).toBeTruthy();
  });

  it('400 at /headers/idempotency-key when missing', () => {
    const e = thrown(() => readIdempotencyKey({}));
    expect(e.code).toBe('VALIDATION_ERROR');
    expect(e.fieldErrors.map((f) => f.path)).toEqual(['/headers/idempotency-key']);
    expect(e.fieldErrors[0]?.code).toBe('REQUIRED');
  });

  it('400 at /headers/idempotency-key when malformed', () => {
    for (const v of [
      'short',
      'a'.repeat(129),
      'abcdefgh1234567!',
      'abcdefgh 2345678',
      GOOD + '\n',
      '',
    ]) {
      const e = thrown(() => readIdempotencyKey({ 'idempotency-key': v }));
      expect(e.fieldErrors.map((f) => f.path)).toEqual(['/headers/idempotency-key']);
    }
  });
});

describe('findIdentityFields (Requirement 6.17)', () => {
  it('flags every identity name at any depth, in arrays too', () => {
    const body = {
      ok: 1,
      ownerId: 'x',
      nested: {
        deep: [{ createdBy: 'y' }, { a: { userId: 'z', groups: [], 'cognito:groups': 1 } }],
      },
    };
    const paths = findIdentityFields(body, undefined, undefined).map((f) => f.path);
    expect(paths).toEqual([
      '/nested/deep/0/createdBy',
      '/nested/deep/1/a/cognito:groups',
      '/nested/deep/1/a/groups',
      '/nested/deep/1/a/userId',
      '/ownerId',
    ]);
  });

  it('flags query keys and header names but never authorization', () => {
    const found = findIdentityFields(
      undefined,
      { role: 'x', limit: '5' },
      { Authorization: 'Bearer t', Role: 'admin', 'X-Other': 'y', UserId: 'u' },
    );
    expect(found.map((f) => f.path)).toEqual(['/headers/role', '/headers/userid', '/query/role']);
    expect(found.every((f) => f.code === 'UNDECLARED_PROPERTY')).toBe(true);
  });

  it('allows role only at /role of an allowlist body', () => {
    const opts = { allowRoleField: true };
    expect(findIdentityFields({ role: 'simtj-player' }, undefined, undefined, opts)).toEqual([]);
    expect(
      findIdentityFields({ x: { role: 'a' } }, undefined, undefined, opts).map((f) => f.path),
    ).toEqual(['/x/role']);
    expect(findIdentityFields({ role: 'a' }, undefined, undefined).map((f) => f.path)).toEqual([
      '/role',
    ]);
    expect(
      findIdentityFields({ role: 'a' }, { role: 'a' }, undefined, opts).map((f) => f.path),
    ).toEqual(['/query/role']);
  });

  it('escapes JSON Pointer tokens and survives deep nesting', () => {
    expect(findIdentityFields({ 'a/b': { role: 1 } }, undefined, undefined)[0]?.path).toBe(
      '/a~1b/role',
    );
    let deep: unknown = { userId: 'x' };
    for (let i = 0; i < 50_000; i++) deep = [deep];
    expect(findIdentityFields(deep, undefined, undefined)).toHaveLength(1);
  });

  it('property: a clean body, query and headers yield no findings', () => {
    const clean = fc
      .string()
      .filter(
        (k) => !['ownerId', 'createdBy', 'userId', 'role', 'groups', 'cognito:groups'].includes(k),
      );
    fc.assert(
      fc.property(fc.dictionary(clean, fc.jsonValue()), (body) => {
        // jsonValue may hold identity keys deeper; only assert top-level cleanliness when none exist.
        const text = JSON.stringify(body);
        fc.pre(!/"(ownerId|createdBy|userId|role|groups|cognito:groups)"\s*:/.test(text));
        expect(findIdentityFields(body, {}, {})).toEqual([]);
      }),
    );
  });
});

describe('cursor codec (Requirement 8.5)', () => {
  const expected = {
    sub: SUB,
    partition: 'PROJECTS',
    lastKeyPatterns: { PK: /^PROJECT#prj-[a-z0-9]+$/, SK: /^META$/ },
  };
  const payload = {
    sub: SUB,
    partition: 'PROJECTS',
    lastKey: { PK: 'PROJECT#prj-abc', SK: 'META' },
  };

  it('round-trips', () => {
    expect(decodeCursor(encodeCursor(payload), expected)).toEqual(payload.lastKey);
  });

  const enc = (o: unknown): string => Buffer.from(JSON.stringify(o), 'utf8').toString('base64url');

  it('rejects another caller, another partition and a wrong version', () => {
    const token = encodeCursor(payload);
    expect(thrown(() => decodeCursor(token, { ...expected, sub: OTHER_SUB })).code).toBe(
      'VALIDATION_ERROR',
    );
    expect(thrown(() => decodeCursor(token, { ...expected, partition: 'MEMBER#x' })).code).toBe(
      'VALIDATION_ERROR',
    );
    expect(thrown(() => decodeCursor(enc({ v: 2, ...payload }), expected)).code).toBe(
      'VALIDATION_ERROR',
    );
  });

  it('rejects malformed tokens, shapes and lastKey values', () => {
    const bad = [
      '',
      '!!',
      'a'.repeat(MAX_CURSOR_LENGTH + 1),
      Buffer.from('not json').toString('base64url'),
      enc([]),
      enc({ v: 1, sub: SUB, partition: 'PROJECTS' }),
      enc({ v: 1, ...payload, extra: 1 }),
      enc({ v: 1, ...payload, lastKey: { PK: 'PROJECT#prj-abc' } }),
      enc({ v: 1, ...payload, lastKey: { PK: 'PROJECT#prj-abc', SK: 'META', X: 'y' } }),
      enc({ v: 1, ...payload, lastKey: { PK: 'MEMBER#x', SK: 'META' } }),
      enc({ v: 1, ...payload, lastKey: { PK: 5, SK: 'META' } }),
      enc({ v: 1, ...payload, lastKey: null }),
    ];
    for (const token of bad) {
      const e = thrown(() => decodeCursor(token, expected));
      expect(e.code).toBe('VALIDATION_ERROR');
      expect(e.fieldErrors.map((f) => f.path)).toEqual(['/cursor']);
    }
  });

  it('rejects a non-canonical spelling of a valid cursor', () => {
    const token = encodeCursor(payload);
    // Same bytes with base64 padding appended is not the canonical base64url form.
    expect(thrown(() => decodeCursor(`${token}=`, expected)).code).toBe('VALIDATION_ERROR');
  });

  it('property: any lastKey that matches the patterns round-trips; any other caller is rejected', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z0-9]{1,20}$/), (id) => {
        const p = {
          sub: SUB,
          partition: 'PROJECTS',
          lastKey: { PK: `PROJECT#prj-${id}`, SK: 'META' },
        };
        const token = encodeCursor(p);
        expect(decodeCursor(token, expected)).toEqual(p.lastKey);
        expect(() => decodeCursor(token, { ...expected, sub: OTHER_SUB })).toThrow(DomainError);
      }),
    );
  });
});

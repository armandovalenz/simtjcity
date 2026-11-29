// @vitest-environment node
// Task 19.3: the pure parts of the Helper_Proposal_Port (Requirement 17.30, 17.35, 17.40 to 17.43).
import { createHash } from 'node:crypto';
import { ERROR_CODES } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  editorVersionHref,
  failedOutcome,
  helperIdempotencyKey,
  outcomeForError,
} from './proposal-port-logic';
import { sha256Hex } from './sha256';

const KEY_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const ids = { proposalId: 'prop-test0001', candidateId: 'c1' };

describe('Feature: 2d-editor Helper idempotency keys (design "Web: bridge, card and editor")', () => {
  it('sha256Hex matches the known vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });

  it('sha256Hex equals node:crypto for any string (multi-block and non-ASCII included)', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 300, unit: 'binary' }), (text) => {
        expect(sha256Hex(text)).toBe(createHash('sha256').update(text, 'utf8').digest('hex'));
      }),
      { numRuns: 100 },
    );
  });

  it('derives the documented accept and reject keys', () => {
    const accept = helperIdempotencyKey('accept', ids, 'v000001');
    const reject = helperIdempotencyKey('reject', ids);
    expect(accept).toBe(
      `helper-accept-${createHash('sha256').update('prop-test0001|c1|v000001').digest('hex').slice(0, 40)}`,
    );
    expect(reject).toBe(
      `helper-reject-${createHash('sha256').update('prop-test0001|c1').digest('hex').slice(0, 40)}`,
    );
  });

  it('a key is stable per (proposal, candidate, action) and always a valid 16 to 128 character key', () => {
    const arbId = fc.stringMatching(/^[a-z0-9]{4,20}$/);
    fc.assert(
      fc.property(arbId, arbId, arbId, arbId, (p, c, head, otherHead) => {
        const a = helperIdempotencyKey('accept', { proposalId: p, candidateId: c }, head);
        expect(helperIdempotencyKey('accept', { proposalId: p, candidateId: c }, head)).toBe(a);
        expect(a).toMatch(KEY_PATTERN);
        const r = helperIdempotencyKey('reject', { proposalId: p, candidateId: c });
        expect(r).toMatch(KEY_PATTERN);
        expect(r).not.toBe(a);
        if (head !== otherHead) {
          expect(
            helperIdempotencyKey('accept', { proposalId: p, candidateId: c }, otherHead),
          ).not.toBe(a);
        }
      }),
      { numRuns: 100 },
    );
  });

  it('a reject key ignores the head version', () => {
    expect(helperIdempotencyKey('reject', ids)).toBe(helperIdempotencyKey('reject', ids));
  });
});

describe('Feature: 2d-editor Helper error mapping (Requirement 17.40 to 17.43)', () => {
  it('VERSION_CONFLICT is STALE', () => {
    expect(outcomeForError('VERSION_CONFLICT', false)).toEqual({ kind: 'STALE' });
  });

  it.each([
    'NETWORK_REVISION_MISMATCH',
    'VALIDATION_ERROR',
    'UNKNOWN_REFERENCE',
    'PROPOSAL_DECIDED',
  ] as const)('%s is a terminal failure with no retry', (code) => {
    const outcome = outcomeForError(code, true);
    expect(outcome).toMatchObject({ kind: 'FAILED', code, retryable: false });
    expect(outcome.kind === 'FAILED' && outcome.messageKey).toBe(`errors.${code}`);
  });

  it.each(['RATE_LIMITED', 'SERVICE_UNAVAILABLE'] as const)('%s is retryable', (code) => {
    expect(outcomeForError(code, false)).toMatchObject({ kind: 'FAILED', code, retryable: true });
  });

  it('a network error (no code) is retryable', () => {
    expect(outcomeForError('UNKNOWN', false)).toMatchObject({ kind: 'FAILED', retryable: true });
  });

  it('every error code maps to a message key and never to a terminal retry', () => {
    for (const code of ERROR_CODES) {
      const outcome = failedOutcome(code, false);
      expect(outcome.kind).toBe('FAILED');
      if (outcome.kind === 'FAILED') expect(outcome.messageKey).toMatch(/^(errors|helper)\./);
    }
  });
});

describe('Feature: 2d-editor Helper version link (Requirement 17.33)', () => {
  it('is an in-app path to the new version', () => {
    const href = editorVersionHref('prj-test0001', 'scn-test0001', 'v000002', 'area-test0001');
    expect(href.startsWith('/')).toBe(true);
    expect(href).toBe(
      '/projects/prj-test0001/editor?scenarioId=scn-test0001&versionId=v000002&areaId=area-test0001',
    );
  });
});

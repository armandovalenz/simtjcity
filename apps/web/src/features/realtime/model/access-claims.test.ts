import { describe, expect, it } from 'vitest';
import { readAccessClaims } from './access-claims';

const b64url = (v: unknown): string =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(v))))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
export const makeToken = (payload: unknown): string =>
  `${b64url({ alg: 'none' })}.${b64url(payload)}.sig`;

describe('readAccessClaims', () => {
  it('reads sub, exp and a single known role', () => {
    expect(
      readAccessClaims(
        makeToken({ sub: 'u-1', exp: 1_900_000_000, 'cognito:groups': ['simtj-scenario-runner'] }),
      ),
    ).toEqual({
      sub: 'u-1',
      exp: 1_900_000_000,
      role: 'simtj-scenario-runner',
    });
  });

  it('a token with two groups gives role null (RT-5)', () => {
    const claims = readAccessClaims(
      makeToken({ sub: 'u-1', exp: 5, 'cognito:groups': ['simtj-admin', 'simtj-player'] }),
    );
    expect(claims).toEqual({ sub: 'u-1', exp: 5, role: null });
  });

  it('unknown group, missing group claim and non-array group give role null', () => {
    for (const groups of [['nope'], undefined, 'simtj-admin', []]) {
      expect(
        readAccessClaims(makeToken({ sub: 'u', exp: 1, 'cognito:groups': groups }))?.role,
      ).toBeNull();
    }
  });

  it('returns null when malformed', () => {
    for (const t of [
      '',
      'a.b',
      'a.b.c.d',
      'a.!!!.c',
      makeToken({ exp: 1 }),
      makeToken({ sub: 'u' }),
      makeToken({ sub: '', exp: 1 }),
      makeToken([1]),
      makeToken({ sub: 'u', exp: 'x' }),
    ]) {
      expect(readAccessClaims(t)).toBeNull();
    }
  });
});

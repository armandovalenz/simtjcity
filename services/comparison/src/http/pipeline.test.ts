import { describe, expect, it } from 'vitest';
import { parseCaller, parseGroups, resolveCorrelationId } from './pipeline.js';

const SUB = '11111111-2222-4333-8444-555555555555';
const ids = { uuid: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };

describe('resolveCorrelationId', () => {
  it('reuses a valid header and replaces an invalid one', () => {
    expect(resolveCorrelationId(SUB, ids)).toBe(SUB);
    expect(resolveCorrelationId('not-a-uuid', ids)).toBe(ids.uuid());
    expect(resolveCorrelationId(undefined, ids)).toBe(ids.uuid());
  });
});

describe('parseGroups', () => {
  it('accepts an array and the API Gateway string form', () => {
    expect(parseGroups(['a', 'b'])).toEqual(['a', 'b']);
    expect(parseGroups('[simtj-admin simtj-player]')).toEqual(['simtj-admin', 'simtj-player']);
    expect(parseGroups('[]')).toEqual([]);
    expect(parseGroups(42)).toEqual([]);
  });
});

describe('parseCaller', () => {
  it('happy path: a UUID sub and a recognized group give the highest role', () => {
    expect(
      parseCaller({ sub: SUB, 'cognito:groups': '[simtj-player simtj-scenario-runner]' }),
    ).toEqual({
      ok: true,
      sub: SUB,
      role: 'simtj-scenario-runner',
    });
  });
  it('missing or malformed sub is UNAUTHENTICATED', () => {
    expect(parseCaller({})).toEqual({ ok: false, code: 'UNAUTHENTICATED' });
    expect(parseCaller({ sub: 'admin' })).toEqual({ ok: false, code: 'UNAUTHENTICATED' });
    expect(parseCaller(undefined)).toEqual({ ok: false, code: 'UNAUTHENTICATED' });
  });
  it('no recognized group keeps role null for the 403 step', () => {
    expect(parseCaller({ sub: SUB, 'cognito:groups': ['other'] })).toEqual({
      ok: true,
      sub: SUB,
      role: null,
    });
  });
  it('ignores any role-like claim other than cognito:groups', () => {
    expect(
      parseCaller({ sub: SUB, role: 'simtj-admin', 'custom:role': 'simtj-admin' }),
    ).toMatchObject({
      role: null,
    });
  });
});

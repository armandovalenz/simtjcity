import { describe, expect, it } from 'vitest';
import { validateCreateRequest } from './validate-create.js';

const P = 'prj-01aaaaaaaaaaaaaaaaaaaaaaaa';
const R = (n: number): string =>
  `run-01${String(n).padStart(24, '0').replace(/0/g, 'a').slice(0, 24)}`;
const valid = { projectId: P, baselineRunId: R(1), comparisonRunIds: [R(3), R(2)] };

describe('validateCreateRequest', () => {
  it('happy path: sorts candidates, defaults the kind, keeps the request order', () => {
    const v = validateCreateRequest(valid);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.kind).toBe('STREET_CHANGE');
    expect(v.sortedCandidateIds).toEqual([R(2), R(3)]);
    expect(v.request.comparisonRunIds).toEqual([R(3), R(2)]);
  });
  it('accepts requireComparable and an explicit DEMAND kind', () => {
    const v = validateCreateRequest({
      ...valid,
      requireComparable: true,
      comparisonKind: 'DEMAND',
    });
    expect(v.ok && v.kind).toBe('DEMAND');
  });
  it.each(['deltas', 'comparable', 'ownerId', 'createdBy', 'role'])(
    'rejects undeclared %s at its path',
    (key) => {
      const v = validateCreateRequest({ ...valid, [key]: 1 });
      expect(v).toEqual({
        ok: false,
        fieldErrors: [
          { path: `/${key}`, code: 'UNDECLARED_PROPERTY', message: expect.any(String) as string },
        ],
      });
    },
  );
  it('rejects 0 and 5 candidates at /comparisonRunIds', () => {
    const none = validateCreateRequest({ ...valid, comparisonRunIds: [] });
    const many = validateCreateRequest({
      ...valid,
      comparisonRunIds: [R(2), R(3), R(4), R(5), R(6)],
    });
    expect(!none.ok && none.fieldErrors[0]).toMatchObject({
      path: '/comparisonRunIds',
      code: 'TOO_FEW_ITEMS',
    });
    expect(!many.ok && many.fieldErrors[0]).toMatchObject({
      path: '/comparisonRunIds',
      code: 'TOO_MANY_ITEMS',
    });
  });
  it('reports DUPLICATE at the sent index for a repeat and for the baseline', () => {
    const v = validateCreateRequest({ ...valid, comparisonRunIds: [R(2), R(1), R(2)] });
    expect(!v.ok && v.fieldErrors.map((e) => [e.path, e.code])).toEqual([
      ['/comparisonRunIds/1', 'DUPLICATE'],
      ['/comparisonRunIds/2', 'DUPLICATE'],
    ]);
  });
  it('rejects a missing field, a bad id, a bad enum and a non-object', () => {
    expect(!validateCreateRequest({}).ok).toBe(true);
    const e = validateCreateRequest({ ...valid, baselineRunId: 'x', comparisonKind: 'OTHER' });
    expect(!e.ok && e.fieldErrors.map((f) => [f.path, f.code])).toEqual([
      ['/baselineRunId', 'INVALID_FORMAT'],
      ['/comparisonKind', 'INVALID_ENUM'],
    ]);
    expect(validateCreateRequest(null)).toMatchObject({ ok: false });
    expect(validateCreateRequest([])).toMatchObject({ ok: false });
  });
  it('reports a __proto__ key as undeclared with an escaped path', () => {
    const v = validateCreateRequest(JSON.parse(`{"projectId":"${P}","__proto__":1}`));
    expect(
      !v.ok &&
        v.fieldErrors.some((f) => f.path === '/__proto__' && f.code === 'UNDECLARED_PROPERTY'),
    ).toBe(true);
  });
});

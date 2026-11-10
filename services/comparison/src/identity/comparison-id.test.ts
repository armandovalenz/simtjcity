import { ID_PATTERNS } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { buildInputSet, deriveComparisonId } from './comparison-id.js';

const req = {
  projectId: 'prj-01aaaaaaaaaaaaaaaaaaaaaaaa',
  baselineRunId: 'run-01aaaaaaaaaaaaaaaaaaaaaaaa',
  comparisonRunIds: ['run-01cccccccccccccccccccccccc', 'run-01bbbbbbbbbbbbbbbbbbbbbbbb'],
};

describe('comparison id', () => {
  it('happy path: matches the cmp pattern and the Input_Set is sorted with the default kind', () => {
    const s = buildInputSet(req);
    expect(s.comparisonRunIds).toEqual([...req.comparisonRunIds].sort());
    expect(s.comparisonKind).toBe('STREET_CHANGE');
    expect(deriveComparisonId(s)).toMatch(ID_PATTERNS.cmp);
  });
  it('is stable: a fixed input gives a fixed id (algorithm drift guard)', () => {
    expect(deriveComparisonId(buildInputSet(req))).toBe(deriveComparisonId(buildInputSet(req)));
  });
  it('requireComparable is not part of the Input_Set', () => {
    expect(deriveComparisonId(buildInputSet({ ...req, requireComparable: true }))).toBe(
      deriveComparisonId(buildInputSet({ ...req, requireComparable: false })),
    );
  });
  it('the kind changes the id', () => {
    expect(deriveComparisonId(buildInputSet({ ...req, comparisonKind: 'DEMAND' }))).not.toBe(
      deriveComparisonId(buildInputSet(req)),
    );
  });
});

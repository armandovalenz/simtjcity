import { RUN_STATUSES } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { LIFECYCLE_RANK, initialDisplayedState, isTerminalStatus } from './displayed-state';

describe('displayed state', () => {
  it('LIFECYCLE_RANK follows RUN_STATUSES order: 0..5 forward, 6 for the three terminal states', () => {
    RUN_STATUSES.forEach((status, index) => {
      expect(LIFECYCLE_RANK[status]).toBe(Math.min(index, 6));
    });
  });

  it('isTerminalStatus is true exactly for SUCCEEDED, FAILED and CANCELLED', () => {
    expect(RUN_STATUSES.filter((s) => isTerminalStatus(s))).toEqual([
      'SUCCEEDED',
      'FAILED',
      'CANCELLED',
    ]);
    expect(isTerminalStatus(null)).toBe(false);
  });

  it('starts empty', () => {
    const s = initialDisplayedState('run-a', 'prj-a');
    expect(s).toMatchObject({
      status: null,
      lastEventAt: null,
      warnings: [],
      authoritativeRun: null,
    });
  });
});

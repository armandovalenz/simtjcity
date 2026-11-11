import { ROLES, PERMISSION_MATRIX } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { decideLiveAccess } from './live-access';

describe('decideLiveAccess', () => {
  it('follows the permission matrix for run.viewLive, and denies a null role', () => {
    for (const role of ROLES) {
      expect(decideLiveAccess(role)).toBe(PERMISSION_MATRIX[role]['run.viewLive'] === 'ALLOW');
    }
    expect(decideLiveAccess(null)).toBe(false);
  });

  it('denies the Player role, which has no live access', () => {
    expect(decideLiveAccess('simtj-player')).toBe(false);
    expect(decideLiveAccess('simtj-admin')).toBe(true);
  });
});

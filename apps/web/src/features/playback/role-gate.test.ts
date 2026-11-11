import { ROLES } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { createRoleGate, grantsFor } from './role-gate';

describe('createRoleGate', () => {
  it('denies every permission for a null role', () => {
    const gate = createRoleGate(null);
    expect(grantsFor(gate)).toEqual({ replay: false, viewLive: false, create: false, save: false });
  });

  it('denies every permission for an unknown role string', () => {
    const gate = createRoleGate('not-a-role' as unknown as (typeof ROLES)[number]);
    expect(grantsFor(gate)).toEqual({ replay: false, viewLive: false, create: false, save: false });
  });

  it('grants run.replay to every known role', () => {
    for (const role of ROLES) expect(createRoleGate(role)('run.replay')).toBe(true);
  });
});

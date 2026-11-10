// Feature: web-shell-auth, Property 10: Primary_Navigation shows exactly the tabs the matrix allows (exhaustive)
// Validates: Requirements 17.11, 17.12, 18.1
import { PERMISSION_MATRIX, ROLES, type Role } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { visibleTabs } from './route-decision';
import { PRIMARY_TABS, ROUTE_PERMISSION_TABLE } from './route-permissions';

describe('Property 10: Primary_Navigation shows exactly the tabs the matrix allows', () => {
  it('equals the PRIMARY_TABS entries the matrix grants, in order, for every role', () => {
    for (const role of ROLES) {
      const expected = PRIMARY_TABS.filter((tab) => {
        const entry = Object.values(ROUTE_PERMISSION_TABLE).find((e) => e.tab === tab);
        return entry !== undefined && PERMISSION_MATRIX[role][entry.permission] === 'ALLOW';
      });
      expect(visibleTabs(role)).toEqual(expected);
    }
  });

  it('is empty for a null role', () => {
    expect(visibleTabs(null)).toEqual([]);
  });

  it('shows simtj-player exactly Overview, Plan, Simulate and Compare', () => {
    expect(visibleTabs('simtj-player')).toEqual(['overview', 'plan', 'simulate', 'compare']);
  });

  it('shows Members only to simtj-admin', () => {
    for (const role of ROLES as readonly Role[]) {
      expect(visibleTabs(role).includes('members')).toBe(role === 'simtj-admin');
    }
  });
});

// Per-Role render tests (task 16.4, Requirements 14.1, 14.3, 14.4, 14.8). The Comparison_View is
// rendered once per Role from the Permission_Matrix. A control the Role lacks is absent from the
// DOM, not disabled. The Report_Panel part of this task is blocked on the CR-13 contracts.
import { PERMISSION_MATRIX, ROLES, type Role } from '@simtj/contracts';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { jsonResponse } from '../../shared/api/testing';
import type { RunSource } from './api/run-source';
import { comparableFixture } from './testing/fixtures';
import { CORRELATION_ID, PROJECT_ID, renderComparison } from './testing/harness';
import { ComparisonDetail } from './views/ComparisonDetail';
import { ComparisonRoutes } from './views/ComparisonRoutes';

const ok = <T,>(data: T) =>
  Promise.resolve({ ok: true as const, status: 200, data, correlationId: CORRELATION_ID });
const SOURCE: RunSource = {
  listScenarios: () => ok({ items: [], nextCursor: null }),
  listRuns: () => ok({ items: [], nextCursor: null }),
};

const canCreate = (role: Role): boolean => PERMISSION_MATRIX[role]['comparison.create'] === 'ALLOW';

function renderIndex(role: Role) {
  return renderComparison(<ComparisonRoutes projectId={PROJECT_ID} runSource={SOURCE} />, {
    role,
    path: `/projects/${PROJECT_ID}/comparisons`,
    routePath: '/projects/:projectId/comparisons/*',
    responder: () => jsonResponse(200, { items: [], nextToken: null }),
  });
}

/** Ids from `useId` differ per render; the structure and text do not. */
const normalized = (html: string): string => html.replace(/_r_[0-9a-z]+_/gu, '_id_');

describe('Feature: scenario-comparison', () => {
  describe('per-Role render (14.1, 14.3, 14.4, 14.8)', () => {
    it.each(ROLES)(
      '%s: run selection and Compare controls exist exactly when comparison.create is granted',
      async (role) => {
        renderIndex(role);
        await screen.findByText('No comparisons yet in this project.');
        const has = (el: HTMLElement | null): boolean => el !== null;
        const picker = has(screen.queryByRole('combobox', { name: 'Scenario' }));
        const compare = has(screen.queryByRole('button', { name: 'Compare' }));
        const demand = has(screen.queryByRole('button', { name: 'Compare demand revisions' }));
        expect([picker, compare, demand]).toEqual([
          canCreate(role),
          canCreate(role),
          canCreate(role),
        ]);
        // The role notice shows exactly when the controls do not.
        expect(has(screen.queryByText(/Your role can't create comparisons\./u))).toBe(
          !canCreate(role),
        );
        // No edit, delete or re-run control for any Role (14.4).
        expect(screen.queryByRole('button', { name: /edit|delete|remove|re-?run/iu })).toBeNull();
        expect(document.querySelector('[disabled][data-role-hidden]')).toBeNull();
      },
    );

    it('the PERMISSION_MATRIX grants comparison.create to three Roles and not to the 3D Player', () => {
      expect(ROLES.filter(canCreate).sort()).toEqual([
        'simtj-admin',
        'simtj-scenario-admin',
        'simtj-scenario-runner',
      ]);
    });

    it('a 3D Player and a Scenario Runner see the same read-only DOM for one result (14.3)', async () => {
      const result = comparableFixture();
      const html: Record<string, string> = {};
      for (const role of ['simtj-player', 'simtj-scenario-runner'] as const) {
        renderComparison(
          <ComparisonDetail projectId={PROJECT_ID} lineageReader={() => Promise.resolve(null)} />,
          {
            role,
            path: `/projects/${PROJECT_ID}/comparisons/${result.comparisonId}`,
            routePath: '/projects/:projectId/comparisons/:comparisonId',
            state: { result },
          },
        );
        await waitFor(() => {
          expect(screen.getAllByText('Lineage incomplete').length).toBeGreaterThan(0);
        });
        // The view only: the Live_Region text depends on animation-frame timing, not on the Role.
        html[role] = normalized(document.querySelector('article')?.outerHTML ?? '');
        expect(screen.queryByRole('button', { name: /edit|delete|remove|re-?run/iu })).toBeNull();
        cleanup();
      }
      expect(html['simtj-player']).toBe(html['simtj-scenario-runner']);
      expect(html['simtj-player']?.length).toBeGreaterThan(1000);
    });
  });
});

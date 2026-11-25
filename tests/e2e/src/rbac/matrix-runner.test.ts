import { describe, expect, it } from 'vitest';
import { planMatrixCalls } from './call-plan.js';
import { runMatrix } from './matrix-runner.js';
import { expectedOutcome } from './expected-outcome.js';
import type { RouteEntry } from './route-catalog.js';

const routes: RouteEntry[] = [
  { method: 'POST', pathTemplate: '/projects/{projectId}/areas', permission: 'studyArea.prepare', projectScoped: true, usesRunCreator: false, destructive: false },
  { method: 'GET', pathTemplate: '/fixture-boundary', permission: 'project.view', projectScoped: false, usesRunCreator: false, destructive: false },
];
const oracleClient = () => {
  return {
    call(c: ReturnType<typeof planMatrixCalls>[number]) {
      const o = expectedOutcome({ role: c.role, permission: c.route.permission, projectScoped: c.route.projectScoped, isProjectMember: c.isProjectMember, isRunCreator: c.isRunCreator });
      return Promise.resolve(o.kind === 'allowed' ? { status: 200, code: null as string | null } : { status: o.status, code: o.status === 404 ? 'NOT_FOUND' : 'FORBIDDEN' });
    },
  };
};
const noSnap = { take: () => Promise.resolve(0), diff: () => [] as string[] };

// @req REQ-INTEGRATED-E2E-13
describe('runMatrix', () => {
  it('returns the rbacMatrix numbers when every call matches', async () => {
    const plan = planMatrixCalls(routes);
    const r = await runMatrix(plan, oracleClient(), noSnap);
    expect(r).toMatchObject({ routes: 2, calls: plan.length, mismatches: 0 });
  });
  it('awaits every call and fails once with RBAC_MATRIX_MISMATCH listing all mismatches', async () => {
    const plan = planMatrixCalls(routes);
    let calls = 0;
    // Always 200: every denied Expected_Outcome mismatches.
    const client = { call() { calls++; return Promise.resolve({ status: 200, code: null as string | null }); } };
    await expect(runMatrix(plan, client, noSnap)).rejects.toThrow(/RBAC_MATRIX_MISMATCH/);
    expect(calls).toBe(plan.length);
  });
  it('a changed snapshot after a denied write fails', async () => {
    const plan = planMatrixCalls(routes);
    let t = 0;
    const snap = { take: () => Promise.resolve(t++), diff: (a: number, b: number) => (a === b ? [] : ['projects changed']) };
    await expect(runMatrix(plan, oracleClient(), snap)).rejects.toThrow(/SNAPSHOT_CHANGED/);
  });
});

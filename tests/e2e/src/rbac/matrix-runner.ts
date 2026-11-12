import { CURRENT_SCHEMA_VERSION } from '@simtj/contracts';
import type { PlannedCall } from './call-plan.js';
import { routeId } from './call-plan.js';
import { expectedOutcome } from './expected-outcome.js';
import { collectMismatches, mismatchTable, type CallResult } from './mismatch.js';

export interface MatrixClient {
  call(c: PlannedCall): Promise<{ status: number; code: string | null }>;
}
export interface SnapshotPort<S> {
  take(c: PlannedCall): Promise<S>;
  /** Returns the differences between two snapshots; empty when identical. */
  diff(before: S, after: S): readonly string[];
}
export interface RbacMatrixNumbers {
  readonly routes: number;
  readonly calls: number;
  readonly mismatches: number;
  readonly schemaVersion: typeof CURRENT_SCHEMA_VERSION;
}

export function callIdOf(c: PlannedCall, index: number): string {
  return `${routeId(c.route)} as ${c.role} member=${String(c.isProjectMember)} creator=${String(c.isRunCreator)} #${String(index)}`;
}

/** Awaits every planned call (no early exit). Fails once with RBAC_MATRIX_MISMATCH. */
export async function runMatrix<S>(
  plan: readonly PlannedCall[],
  client: MatrixClient,
  snapshots: SnapshotPort<S>,
): Promise<RbacMatrixNumbers> {
  const results: CallResult[] = [];
  const snapshotDiffs: string[] = [];
  for (const [i, c] of plan.entries()) {
    const expected = expectedOutcome({
      role: c.role,
      permission: c.route.permission,
      projectScoped: c.route.projectScoped,
      isProjectMember: c.isProjectMember,
      isRunCreator: c.isRunCreator,
    });
    const guarded = c.route.method !== 'GET' && expected.kind === 'denied';
    const before = guarded ? await snapshots.take(c) : null;
    const r = await client.call(c);
    const callId = callIdOf(c, i);
    results.push({ callId, expected, status: r.status, code: r.code });
    if (before !== null) {
      const after = await snapshots.take(c);
      for (const d of snapshots.diff(before, after)) snapshotDiffs.push(`${callId}: ${d}`);
    }
  }
  const mismatches = collectMismatches(results);
  const routes = new Set(plan.map((c) => routeId(c.route))).size;
  if (mismatches.length > 0 || snapshotDiffs.length > 0) {
    throw new Error(`RBAC_MATRIX_MISMATCH\n${mismatchTable(mismatches)}${snapshotDiffs.length ? `\nSNAPSHOT_CHANGED\n${snapshotDiffs.join('\n')}` : ''}`);
  }
  return { routes, calls: plan.length, mismatches: 0, schemaVersion: CURRENT_SCHEMA_VERSION };
}

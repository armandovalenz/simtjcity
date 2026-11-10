// Run item checks (Requirements 1.7, 1.8, 2.1): three ordered rules, the first that
// fires decides. A foreign or missing run is never distinguishable from a missing one.
import type { Run } from '@simtj/contracts';
import type { FieldError as ComparisonFieldError } from '@simtj/contracts';
import type { ProjectId, RunId } from '../ids.js';
import { sortUtf16 } from '../request/validate-create.js';

export type RunItemCheck =
  | { ok: true; runs: { baseline: Run; candidates: Run[] } }
  | { ok: false; code: 'NOT_FOUND' }
  | { ok: false; code: 'VALIDATION_ERROR'; fieldErrors: ComparisonFieldError[] };

export const BASELINE_PATH = '/baselineRunId';

export function checkRunItems(i: {
  requestProjectId: ProjectId;
  /** The baseline has path `/baselineRunId`; candidates `/comparisonRunIds/<k>`. */
  requested: readonly { path: string; runId: RunId }[];
  items: ReadonlyMap<RunId, Run | null>;
  visibleProjectIds: ReadonlySet<ProjectId>;
}): RunItemCheck {
  const found: { path: string; run: Run }[] = [];
  for (const r of i.requested) {
    const run = i.items.get(r.runId) ?? null;
    if (run === null || !i.visibleProjectIds.has(run.projectId)) {
      return { ok: false, code: 'NOT_FOUND' };
    }
    found.push({ path: r.path, run });
  }
  const mismatch = found.filter((f) => f.run.projectId !== i.requestProjectId);
  if (mismatch.length > 0) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      fieldErrors: mismatch.map((f) => ({
        path: f.path,
        code: 'RUN_PROJECT_MISMATCH' as const,
        message: 'The run belongs to another project.',
      })),
    };
  }
  const notDone = found.filter((f) => f.run.status !== 'SUCCEEDED');
  if (notDone.length > 0) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      fieldErrors: notDone.map((f) => ({
        path: f.path,
        code: 'RUN_NOT_SUCCEEDED' as const,
        message: `Run status is ${f.run.status}.`,
      })),
    };
  }
  const baseline = found.find((f) => f.path === BASELINE_PATH)?.run;
  if (baseline === undefined) return { ok: false, code: 'NOT_FOUND' };
  const candidates = found.filter((f) => f.path !== BASELINE_PATH).map((f) => f.run);
  const order = sortUtf16(candidates.map((c) => c.runId));
  const byId = new Map(candidates.map((c) => [c.runId, c] as const));
  return {
    ok: true,
    runs: {
      baseline,
      candidates: order.flatMap((id) => {
        const c = byId.get(id);
        return c ? [c] : [];
      }),
    },
  };
}

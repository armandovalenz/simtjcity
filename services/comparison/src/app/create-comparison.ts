// Create service (design "Create service"; Requirements 1.1, 2.x, 3.9, 3.10, 6.2–6.7,
// 6.14, 6.15, 8.1, 12.3, 16.7–16.14). Pipeline steps 1 to 6 have already run. The result
// object is written to S3 first (conditional), then the pointer is written in one
// transaction with the project-not-deleting check. Orchestration only: every decision is
// a call into a pure module.
import {
  comparisonResultKey,
  CURRENT_SCHEMA_VERSION,
  canonicalJson,
  demandManifestKey,
  parseContract,
  runMetricsKey,
  runResultManifestKey,
  SIMULATED,
  SYNTHETIC_DEMAND,
  type ComparisonMismatch,
  type ComparisonResult,
  type CreateComparisonRequest,
  type DemandPointer,
  type FieldError,
  type Role,
  type Run,
} from '@simtj/contracts';
import { toErrorEnvelope } from '../http/envelope.js';
import { loadVisibility } from '../http/pipeline.js';
import { buildInputSet, deriveComparisonId } from '../identity/comparison-id.js';
import { verifyDemandManifest, type DemandSnapshot } from '../eligibility/demand-manifest.js';
import { BASELINE_PATH, checkRunItems } from '../eligibility/run-items.js';
import { checksumOf, parseJsonBytes, verifyRunArtifacts } from '../eligibility/run-artifacts.js';
import { compareRuns } from '../engine/compare-runs.js';
import type { RunSnapshot } from '../engine/snapshots.js';
import type { DemandRevisionId, ProjectId, RunId } from '../ids.js';
import { guarded } from './guard.js';
import { readStoredResult } from './get-comparison.js';
import type { LogExtras, ServiceOutcome } from './outcome.js';
import {
  buildPointerItem,
  parsePointer,
  pointerKey,
  type ComparisonPointerItem,
} from './pointer.js';
import type { BlobStore, Clock, MetaStore } from './ports.js';
import { fromItem } from './stored.js';

export interface CreateDeps {
  meta: MetaStore;
  blobs: BlobStore;
  clock: Clock;
}

export interface CreateInput {
  caller: { sub: string; role: Role };
  request: CreateComparisonRequest;
  correlationId: string;
}

const NOT_FOUND_MESSAGE = 'Not found.';

/** `/comparisonRunIds/<k>` at the index the user sent. */
function candidatePath(request: CreateComparisonRequest, runId: RunId): string {
  return `/comparisonRunIds/${String(request.comparisonRunIds.indexOf(runId))}`;
}

function mismatchErrors(
  request: CreateComparisonRequest,
  mismatches: readonly { runId: RunId; field: string }[],
): FieldError[] {
  return mismatches.map((m) => ({
    path: candidatePath(request, m.runId),
    code: 'COMPARABILITY_MISMATCH' as const,
    message: `${m.field} differs from the baseline.`,
  }));
}

export async function createComparison(
  deps: CreateDeps,
  i: CreateInput,
): Promise<ServiceOutcome<ComparisonResult>> {
  return guarded(i.correlationId, () => run(deps, i));
}

async function run(deps: CreateDeps, i: CreateInput): Promise<ServiceOutcome<ComparisonResult>> {
  const { meta, blobs, clock } = deps;
  const { request, correlationId } = i;
  const projectId: ProjectId = request.projectId;
  const kind = request.comparisonKind ?? 'STREET_CHANGE';
  const base: LogExtras = {
    baselineRunId: request.baselineRunId,
    comparisonRunIds: [...request.comparisonRunIds],
    comparisonKind: kind,
  };
  const error = (
    status: number,
    code: Parameters<typeof toErrorEnvelope>[0],
    log: LogExtras = {},
    fieldErrors?: FieldError[],
  ): ServiceOutcome<ComparisonResult> => ({
    status,
    envelope: toErrorEnvelope(code, undefined, correlationId, fieldErrors),
    log: { ...base, ...log },
  });

  // 1. Run items (no run output is read).
  const requested = [
    { path: BASELINE_PATH, runId: request.baselineRunId },
    ...request.comparisonRunIds.map((runId, k) => ({
      path: `/comparisonRunIds/${String(k)}`,
      runId,
    })),
  ];
  const items = new Map<RunId, Run | null>();
  await Promise.all(
    requested.map(async (r) => {
      const item = await meta.get('simulations', { PK: `RUN#${r.runId}`, SK: 'META' });
      items.set(r.runId, item === null ? null : fromItem('Run', item));
    }),
  );
  const visibleProjectIds = new Set<ProjectId>([projectId]);
  const otherProjects = new Set(
    [...items.values()].flatMap((r) =>
      r !== null && r.projectId !== projectId ? [r.projectId] : [],
    ),
  );
  for (const other of otherProjects) {
    const v = await loadVisibility(meta, other, i.caller);
    if (v.projectExists && (i.caller.role === 'simtj-admin' || v.isProjectMember)) {
      visibleProjectIds.add(other);
    }
  }
  const checked = checkRunItems({
    requestProjectId: projectId,
    requested,
    items,
    visibleProjectIds,
  });
  if (!checked.ok) {
    return checked.code === 'NOT_FOUND'
      ? error(404, 'NOT_FOUND')
      : error(400, 'VALIDATION_ERROR', { failureCategory: 'REQUEST_INVALID' }, checked.fieldErrors);
  }

  // 2. Identity and the consistent pointer read.
  const comparisonId = deriveComparisonId(buildInputSet(request));
  const withId: LogExtras = { ...base, comparisonId };
  const existingItem = await meta.get('projects', pointerKey(comparisonId), { consistent: true });

  // 3. Replay.
  if (existingItem !== null) {
    const pointer = parsePointer(existingItem);
    if (pointer.projectId !== projectId) {
      return error(500, 'INTERNAL_ERROR', {
        comparisonId,
        failureCategory: 'COMPARISON_ARTIFACT_INVALID',
        failedCheck: 'IDENTITY',
      });
    }
    return replay(deps, i, pointer, withId);
  }

  // 4. Verify run artifacts, scenario versions and, for DEMAND, demand manifests.
  const allRuns = [checked.runs.baseline, ...checked.runs.candidates];
  const verifiedList = await Promise.all(
    allRuns.map(async (r) => {
      const manifestBytes = await blobs.get(runResultManifestKey({ projectId, runId: r.runId }));
      const metricsBytes =
        manifestBytes === null
          ? null
          : await blobs.get(runMetricsKey({ projectId, runId: r.runId }));
      return verifyRunArtifacts({ run: r, manifestBytes, metricsBytes });
    }),
  );
  const snapshots: RunSnapshot[] = [];
  for (const [index, v] of verifiedList.entries()) {
    const r = allRuns[index];
    if (r === undefined) continue;
    if (!v.ok) {
      return error(500, 'INTERNAL_ERROR', {
        ...withId,
        failureCategory: 'RUN_ARTIFACT_INVALID',
        failedCheck: v.failedCheck,
        failedRunId: r.runId,
      });
    }
    const versionItem = await meta.get('projects', {
      PK: `SCENARIO#${r.scenarioId}`,
      SK: `VERSION#${r.scenarioVersionId}`,
    });
    const version = versionItem === null ? null : fromItem('ScenarioVersion', versionItem);
    if (
      version === null ||
      version.versionId !== r.scenarioVersionId ||
      version.projectId !== r.projectId ||
      version.scenarioId !== r.scenarioId
    ) {
      return error(500, 'INTERNAL_ERROR', {
        ...withId,
        failureCategory: 'RUN_ARTIFACT_INVALID',
        failedCheck: 'VERSION',
        failedRunId: r.runId,
      });
    }
    snapshots.push({ ...v.verified, version });
  }
  const baselineSnap = snapshots[0];
  if (baselineSnap === undefined) return error(500, 'INTERNAL_ERROR', withId);
  const candidateSnaps = snapshots.slice(1);

  let demand: Map<DemandRevisionId, DemandSnapshot> | undefined;
  if (kind === 'DEMAND') {
    demand = new Map();
    const revisions = [...new Set(snapshots.map((s) => s.run.demandRevisionId))];
    for (const demandRevisionId of revisions) {
      const pointerItem = await meta.get('projects', {
        PK: `PROJECT#${projectId}`,
        SK: `DEMAND#${demandRevisionId}`,
      });
      const pointer: DemandPointer | null =
        pointerItem === null ? null : fromItem('DemandPointer', pointerItem);
      const bytes =
        pointer === null
          ? null
          : await blobs.get(demandManifestKey({ projectId, demandRevisionId }));
      for (const s of snapshots.filter((x) => x.run.demandRevisionId === demandRevisionId)) {
        const verified = verifyDemandManifest({
          projectId,
          demandRevisionId,
          networkRevisionId: s.run.networkRevisionId,
          pointer,
          bytes,
        });
        if (!verified.ok) {
          return error(500, 'INTERNAL_ERROR', {
            ...withId,
            failureCategory: 'DEMAND_ARTIFACT_INVALID',
            failedCheck: verified.failedCheck,
            failedDemandRevisionId: demandRevisionId,
          });
        }
        demand.set(demandRevisionId, verified.snapshot);
      }
    }
  }

  // 5. Compare.
  const core = compareRuns(baselineSnap, candidateSnaps, {
    kind,
    ...(demand === undefined ? {} : { demand }),
  });
  if ('rejected' in core) {
    if (core.rejected === 'INCOMPARABLE_RUNS') {
      return error(
        409,
        'INCOMPARABLE_RUNS',
        { ...withId, comparable: false },
        core.fieldErrors.map((e) => ({
          path: candidatePath(request, e.candidateRunId),
          code: 'COMPARABILITY_MISMATCH' as const,
          message: `${e.field} differs from the baseline.`,
        })),
      );
    }
    return error(
      400,
      'VALIDATION_ERROR',
      { ...withId, failureCategory: 'REQUEST_INVALID' },
      core.candidateRunIds.map((runId) => ({
        path: candidatePath(request, runId),
        code: 'DEMAND_REVISION_NOT_DIFFERENT' as const,
        message: 'The demand revision does not differ from the baseline.',
      })),
    );
  }
  // 6. requireComparable on a STREET_CHANGE comparison that is not comparable (3.9).
  if (kind === 'STREET_CHANGE' && request.requireComparable === true && !core.comparable) {
    return error(
      409,
      'INCOMPARABLE_RUNS',
      { ...withId, comparable: false },
      mismatchErrors(request, core.mismatches),
    );
  }

  // 7. Assemble and validate the result.
  const assembled = {
    schemaVersion: CURRENT_SCHEMA_VERSION.ComparisonResult,
    comparisonId,
    projectId,
    ...Object.fromEntries(Object.entries(core).filter(([, v]) => v !== undefined)),
    labels: [SIMULATED, SYNTHETIC_DEMAND],
    correlationId,
    createdAt: clock.nowIso(),
  };
  const parsed = parseContract('ComparisonResult', assembled);
  if (!parsed.ok) {
    return error(500, 'INTERNAL_ERROR', { ...withId, failureCategory: 'RESULT_CONTRACT_INVALID' });
  }

  // 8. S3 first.
  const resultKey = comparisonResultKey({ projectId, comparisonId });
  const bytes = new TextEncoder().encode(canonicalJson(parsed.value));
  const put = await blobs.putIfAbsent(resultKey, bytes, { correlationId });
  let result: ComparisonResult = parsed.value;
  let storedBytes: Uint8Array = bytes;
  if (put === 'exists') {
    // Recovery (6.6) and the concurrent duplicate (6.12): continue with the stored bytes.
    const existing = await blobs.get(resultKey);
    const existingParsed = parseContract(
      'ComparisonResult',
      existing === null ? undefined : parseJsonBytes(existing),
    );
    if (
      existing === null ||
      !existingParsed.ok ||
      existingParsed.value.comparisonId !== comparisonId ||
      existingParsed.value.projectId !== projectId
    ) {
      return error(500, 'INTERNAL_ERROR', {
        ...withId,
        failureCategory: 'COMPARISON_ARTIFACT_INVALID',
        failedCheck: existing === null ? 'MISSING' : 'CONTRACT',
      });
    }
    result = existingParsed.value;
    storedBytes = existing;
  }
  const finalLog: LogExtras = { ...withId, comparable: result.comparable };

  // 9. Pointer plus the project check, in one transaction.
  const pointerItem = buildPointerItem({
    result,
    resultS3Key: resultKey,
    resultChecksum: checksumOf(storedBytes),
    createdBy: i.caller.sub,
  });
  const outcome = await meta.putPointerIfProjectActive(pointerItem, projectId);
  if (outcome === 'written') return { status: 201, body: result, log: finalLog };
  if (outcome === 'exists') {
    const winnerItem = await meta.get('projects', pointerKey(comparisonId), { consistent: true });
    if (winnerItem === null) {
      return error(500, 'INTERNAL_ERROR', {
        ...finalLog,
        failureCategory: 'COMPARISON_ARTIFACT_INVALID',
        failedCheck: 'MISSING',
      });
    }
    return replay(deps, i, parsePointer(winnerItem), finalLog);
  }
  // 'projectGone' or 'existsAndProjectGone': the same 404 as a non-visible project.
  let cleanupLog: LogExtras = finalLog;
  if (outcome === 'projectGone' && put === 'written') {
    try {
      await blobs.deleteWritten(resultKey);
    } catch {
      // The Project_Deletion_Worker removes the object; the response is still 404.
      cleanupLog = { ...finalLog, failureCategory: 'STORE_UNAVAILABLE', failedCheck: 'CLEANUP' };
    }
  }
  return {
    status: 404,
    envelope: toErrorEnvelope('NOT_FOUND', NOT_FOUND_MESSAGE, correlationId),
    log: cleanupLog,
  };
}

/** A stored comparison is returned as stored (6.5); SC-4 turns an incomparable one into a 409. */
async function replay(
  deps: CreateDeps,
  i: CreateInput,
  pointer: ComparisonPointerItem,
  log: LogExtras,
): Promise<ServiceOutcome<ComparisonResult>> {
  const stored = await readStoredResult(deps.blobs, pointer);
  if (!stored.ok) {
    return {
      status: 500,
      envelope: toErrorEnvelope('INTERNAL_ERROR', undefined, i.correlationId),
      log: {
        ...log,
        failureCategory: 'COMPARISON_ARTIFACT_INVALID',
        failedCheck: stored.failedCheck,
      },
    };
  }
  const result = stored.result;
  const withComparable: LogExtras = { ...log, comparable: result.comparable };
  if (i.request.requireComparable === true && !result.comparable) {
    const mismatches: readonly ComparisonMismatch[] = result.mismatches;
    return {
      status: 409,
      envelope: toErrorEnvelope(
        'INCOMPARABLE_RUNS',
        undefined,
        i.correlationId,
        mismatchErrors(i.request, mismatches),
      ),
      log: withComparable,
    };
  }
  return { status: 200, body: result, log: withComparable };
}

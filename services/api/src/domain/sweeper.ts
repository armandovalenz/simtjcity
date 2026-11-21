// Orphan_Sweeper (Requirement 14, 26.30; design "Orphan_Sweeper"). Pure
// classification plus the bounded sweep loop over the ports. The sweeper only
// reads DynamoDB with `GetItem` and only deletes S3 objects it has classified
// `DELETE`; every doubt resolves to a keep.
import {
  evaluationReportKey,
  parseKey,
  projectItemsPartitionValue,
  type S3KeyKind,
} from '@simtj/contracts';
import type { Blob } from '../ports/blob.js';
import type { Db } from '../ports/db.js';
import type { Logger } from '../ports/logger.js';
import type { Clock } from '../ports/services.js';
import { projectKey, studyAreaKey, scenarioVersionKey, zoneSetPointerKey } from '../store/items.js';

export type SweepDecision = 'KEEP_REFERENCED' | 'KEEP_YOUNG' | 'KEEP_UNPARSED' | 'DELETE';

/** Objects younger than this are never deleted (14.2). */
export const MIN_ORPHAN_AGE_HOURS = 24;
/** The Lambda timeout of the sweeper (design "Orphan_Sweeper"). */
export const SWEEPER_TIMEOUT_MS = 300_000;
/** The sweep stops this long before the timeout so a delete in flight can finish. */
export const SWEEPER_SAFETY_MARGIN_MS = 30_000;

const NETWORK_KINDS: ReadonlySet<S3KeyKind> = new Set<S3KeyKind>([
  'networkBoundary',
  'networkSourceOsm',
  'networkRoads',
  'networkNetXml',
  'networkManifest',
  'networkConversionSettings',
  'networkIdMapping',
  'networkIdIndex',
  'networkFeatureIndex',
]);
const ZONE_SET_KINDS: ReadonlySet<S3KeyKind> = new Set<S3KeyKind>([
  'zoneSetGeojson',
  'zoneSetTaz',
  'zoneSetManifest',
]);
const VERSION_KINDS: ReadonlySet<S3KeyKind> = new Set<S3KeyKind>([
  'scenarioInterventions',
  'scenarioManifest',
]);

/**
 * Planning Proposal_Artifacts, `projects/{p}/ai/{requestId}/result.json` (IR-023, ai-planning-agent
 * X-07). Swept only when their Planning_Request is `FAILED`: the worker that lost the
 * `RUNNING → SUCCEEDED` race left the object behind.
 */
const AI_KINDS: ReadonlySet<S3KeyKind> = new Set<S3KeyKind>([
  'aiResult',
  // An S3KeyKind since DC-37; swept only when no EvaluationRequest references the report.
  'evaluationReport',
]);
/**
 * Demand artifacts are never swept (IR-023): a Demand_Revision is immutable and published by the
 * `synthetic-demand` builder, whose pointer the sweeper cannot resolve from a key alone.
 */
const DEMAND_KINDS: ReadonlySet<S3KeyKind> = new Set<S3KeyKind>([
  'demandManifest',
  'demandOdInputs',
  'demandVtypes',
  'demandTrips',
  'demandRoutes',
  'demandBuildInputs',
]);
/** True for the key kinds the sweeper considers (14.1, IR-023). Demand kinds are always refused. */
export function isSweepableKind(kind: S3KeyKind): boolean {
  if (DEMAND_KINDS.has(kind)) return false;
  return (
    NETWORK_KINDS.has(kind) ||
    ZONE_SET_KINDS.has(kind) ||
    VERSION_KINDS.has(kind) ||
    AI_KINDS.has(kind)
  );
}
const EVALUATION_REPORT_KEY_PATTERN = /^projects\/([^/]+)\/ai\/evaluations\/([^/]+)\/report\.json$/;
/**
 * The Report_Artifact key of one evaluation (`ai/evaluations/{reportId}/report.json`). It is not an
 * `S3KeyKind` yet, so `parseKey` returns null for it; this reads it through the contracts builder
 * and accepts the key only when the builder reproduces it exactly.
 */
export function parseEvaluationReportKey(
  key: string,
): { projectId: string; reportId: string } | null {
  const match = EVALUATION_REPORT_KEY_PATTERN.exec(key);
  if (match === null) return null;
  const projectId = match[1] ?? '';
  const reportId = match[2] ?? '';
  try {
    return evaluationReportKey({ projectId, reportId }) === key ? { projectId, reportId } : null;
  } catch {
    return null;
  }
}
/** Project state for the A-47 safeguard. `DELETING` is `deleting = true` on the Project item. */
export type ProjectState = 'ACTIVE' | 'DELETING' | 'MISSING';

/** What the sweeper needs to know about a StudyArea item. */
export interface AreaReference {
  readonly status: string | undefined;
  readonly networkRevisionId: string | undefined;
  readonly boundaryS3Key: string | undefined;
}

/** Reference lookups; each answers from one `GetItem` (memoized per run by the factory). */
export interface ReferenceLookup {
  area(projectId: string, areaId: string): Promise<AreaReference | null>;
  zoneSetExists(projectId: string, zoneSetRevisionId: string): Promise<boolean>;
  versionExists(scenarioId: string, versionId: string): Promise<boolean>;
  /**
   * IR-023 lookups. Optional so a lookup without them keeps every AI artifact: the sweeper never
   * deletes what it cannot resolve.
   */
  projectState?(projectId: string): Promise<ProjectState>;
  /** The Planning_Request, `null` when absent or when it belongs to another project. */
  planningRequest?(
    projectId: string,
    requestId: string,
  ): Promise<{ status: string | undefined } | null>;
  /**
   * Whether a stored Evaluation_Request names `reportId`. `null` means "could not tell" (the
   * project is too large to enumerate within the cap) and keeps the object.
   */
  evaluationReportReferenced?(projectId: string, reportId: string): Promise<boolean | null>;
}

/**
 * Classifies one object. Order: young, unparsable, unsupported kind, then the
 * reference rules. A key of a kind outside 14.1 is kept (`KEEP_REFERENCED`), so
 * a caller that forgets the kind filter still cannot delete a run or demand key.
 */
export async function classifyObject(
  obj: { key: string; ageHours: number },
  refs: ReferenceLookup,
): Promise<SweepDecision> {
  if (!(obj.ageHours >= MIN_ORPHAN_AGE_HOURS)) return 'KEEP_YOUNG';
  const report = parseEvaluationReportKey(obj.key);
  if (report !== null) return classifyEvaluationReport(report, refs);
  const parsed = parseKey(obj.key);
  if (parsed === null) return 'KEEP_UNPARSED';
  if (DEMAND_KINDS.has(parsed.kind)) return 'KEEP_REFERENCED';
  const args = parsed.args;
  if (AI_KINDS.has(parsed.kind)) {
    return classifyPlanningResult(args['projectId'] ?? '', args['requestId'] ?? '', refs);
  }

  if (NETWORK_KINDS.has(parsed.kind)) {
    const area = await refs.area(args['projectId'] ?? '', args['areaId'] ?? '');
    if (area === null) return 'DELETE';
    if (area.boundaryS3Key === obj.key) return 'KEEP_REFERENCED';
    if (area.status === 'READY' && area.networkRevisionId === args['networkRevisionId']) {
      return 'KEEP_REFERENCED';
    }
    return 'DELETE';
  }
  if (ZONE_SET_KINDS.has(parsed.kind)) {
    return (await refs.zoneSetExists(args['projectId'] ?? '', args['zoneSetRevisionId'] ?? ''))
      ? 'KEEP_REFERENCED'
      : 'DELETE';
  }
  if (VERSION_KINDS.has(parsed.kind)) {
    return (await refs.versionExists(args['scenarioId'] ?? '', args['scenarioVersionId'] ?? ''))
      ? 'KEEP_REFERENCED'
      : 'DELETE';
  }
  return 'KEEP_REFERENCED';
}

/**
 * The A-47 safeguard for AI artifacts: a project being deleted belongs to the Project_Delete_Worker
 * (it holds the whole-prefix delete), so the sweeper keeps everything under it. Without the lookup
 * the answer is also keep.
 */
async function aiProjectState(
  projectId: string,
  refs: ReferenceLookup,
): Promise<ProjectState | null> {
  if (refs.projectState === undefined) return null;
  return refs.projectState(projectId);
}

async function classifyPlanningResult(
  projectId: string,
  requestId: string,
  refs: ReferenceLookup,
): Promise<SweepDecision> {
  const state = await aiProjectState(projectId, refs);
  if (state === null || state === 'DELETING' || refs.planningRequest === undefined) {
    return 'KEEP_REFERENCED';
  }
  const request = await refs.planningRequest(projectId, requestId);
  if (request === null) {
    // No request to read it back through. Only a project that is gone entirely proves it stranded.
    return state === 'MISSING' ? 'DELETE' : 'KEEP_REFERENCED';
  }
  // SUCCEEDED is the artifact itself; QUEUED and RUNNING may still persist it; unknown is doubt.
  return request.status === 'FAILED' ? 'DELETE' : 'KEEP_REFERENCED';
}

async function classifyEvaluationReport(
  report: { projectId: string; reportId: string },
  refs: ReferenceLookup,
): Promise<SweepDecision> {
  const state = await aiProjectState(report.projectId, refs);
  if (state === null || state === 'DELETING' || refs.evaluationReportReferenced === undefined) {
    return 'KEEP_REFERENCED';
  }
  if (state === 'MISSING') return 'DELETE';
  const referenced = await refs.evaluationReportReferenced(report.projectId, report.reportId);
  return referenced === false ? 'DELETE' : 'KEEP_REFERENCED';
}

/** At most this many `ProjectItemsIndex` entries are read to enumerate one project's evaluation requests. */
export const MAX_PROJECT_ITEMS_ENUMERATED = 5000;
const EVALREQ_PREFIX = 'EVALREQ#';
const BATCH_GET_SIZE = 100;

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** `GetItem`-only lookups with a per-run memo (a missing item is memoized too). */
export function createReferenceLookup(db: Db): ReferenceLookup {
  const memo = new Map<string, Promise<unknown>>();
  const once = <T>(id: string, load: () => Promise<T>): Promise<T> => {
    let hit = memo.get(id);
    if (hit === undefined) {
      hit = load();
      memo.set(id, hit);
    }
    return hit as Promise<T>;
  };
  const reportIdsOf = (projectId: string): Promise<ReadonlySet<string> | null> =>
    once(`evalreports\u0000${projectId}`, async () => {
      const pk = projectItemsPartitionValue({ projectId });
      const keys: { PK: string; SK: string }[] = [];
      let seen = 0;
      let startKey: { PK: string; SK: string } | undefined;
      do {
        const page = await db.query({
          index: 'ProjectItemsIndex',
          pk,
          forward: true,
          limit: 1000,
          ...(startKey === undefined ? {} : { startKey }),
        });
        for (const item of page.items) {
          seen += 1;
          const itemPk = item['PK'];
          if (
            typeof itemPk === 'string' &&
            itemPk.startsWith(EVALREQ_PREFIX) &&
            item['SK'] === 'META'
          ) {
            keys.push({ PK: itemPk, SK: 'META' });
          }
        }
        // Too large to enumerate within the cap: doubt, keep.
        if (seen > MAX_PROJECT_ITEMS_ENUMERATED) return null;
        startKey = page.lastKey;
      } while (startKey !== undefined);
      const reportIds = new Set<string>();
      for (let at = 0; at < keys.length; at += BATCH_GET_SIZE) {
        const items = await db.batchGet(keys.slice(at, at + BATCH_GET_SIZE), { consistent: true });
        for (const item of items) {
          // A request that cannot be read back is doubt as well.
          if (item === null) return null;
          const reportId = item['reportId'];
          if (typeof reportId === 'string') reportIds.add(reportId);
        }
      }
      return reportIds;
    });
  return {
    projectState: (projectId) =>
      once(`project\u0000${projectId}`, async (): Promise<ProjectState> => {
        const item = await db.get(projectKey(projectId), { consistent: true });
        if (item === null) return 'MISSING';
        return item['deleting'] === true ? 'DELETING' : 'ACTIVE';
      }),
    planningRequest: (projectId, requestId) =>
      once(`planreq\u0000${projectId}\u0000${requestId}`, async () => {
        const item = await db.get({ PK: `PLANREQ#${requestId}`, SK: 'META' }, { consistent: true });
        if (item === null || item['projectId'] !== projectId) return null;
        return { status: stringOrUndefined(item['status']) };
      }),
    evaluationReportReferenced: async (projectId, reportId) => {
      const ids = await reportIdsOf(projectId);
      return ids === null ? null : ids.has(reportId);
    },
    area: (projectId, areaId) =>
      once(`area\u0000${projectId}\u0000${areaId}`, async () => {
        const item = await db.get(studyAreaKey(projectId, areaId), { consistent: true });
        if (item === null) return null;
        return {
          status: stringOrUndefined(item['status']),
          networkRevisionId: stringOrUndefined(item['networkRevisionId']),
          boundaryS3Key: stringOrUndefined(item['boundaryS3Key']),
        };
      }),
    zoneSetExists: (projectId, zoneSetRevisionId) =>
      once(`zones\u0000${projectId}\u0000${zoneSetRevisionId}`, async () => {
        return (
          (await db.get(zoneSetPointerKey(projectId, zoneSetRevisionId), { consistent: true })) !==
          null
        );
      }),
    versionExists: (scenarioId, versionId) =>
      once(`version\u0000${scenarioId}\u0000${versionId}`, async () => {
        return (
          (await db.get(scenarioVersionKey(scenarioId, versionId), { consistent: true })) !== null
        );
      }),
  };
}

export interface SweepDeps {
  readonly db: Db;
  readonly blob: Blob;
  readonly clock: Clock;
  readonly logger: Logger;
}

export interface SweepSummary {
  readonly scanned: number;
  readonly deleted: number;
  readonly kept: number;
  readonly unparsed: number;
  readonly errors: number;
  readonly truncated: boolean;
}

const MS_PER_HOUR = 3_600_000;

/**
 * One sweep. `deadlineEpochMs` is when to stop cleanly; the loop checks it before
 * every page and every object and reports `truncated: true` when it stops early
 * (the next daily run starts again). A reference or delete failure keeps the
 * object and counts an error; nothing is deleted on doubt.
 */
export async function runSweep(
  deps: SweepDeps,
  options: { readonly deadlineEpochMs: number; readonly lookup?: ReferenceLookup },
): Promise<SweepSummary> {
  const refs = options.lookup ?? createReferenceLookup(deps.db);
  const startedAt = deps.clock.now().getTime();
  let scanned = 0;
  let deleted = 0;
  let kept = 0;
  let unparsed = 0;
  let errors = 0;
  let truncated = false;
  let startAfter: string | undefined;

  const outOfTime = (): boolean => deps.clock.now().getTime() >= options.deadlineEpochMs;

  pages: for (;;) {
    if (outOfTime()) {
      truncated = true;
      break;
    }
    const page = await deps.blob.list('projects/', startAfter);
    for (const object of page.objects) {
      if (outOfTime()) {
        truncated = true;
        break pages;
      }
      const parsed = parseKey(object.key);
      if (parsed !== null && !isSweepableKind(parsed.kind)) continue;
      // An evaluation report key is not an S3KeyKind: `parsed` is null for it, and it must not
      // be counted as unparsed.
      scanned += 1;
      const ageHours = Math.max(
        0,
        (deps.clock.now().getTime() - object.lastModified.getTime()) / MS_PER_HOUR,
      );
      let decision: SweepDecision;
      try {
        decision = await classifyObject({ key: object.key, ageHours }, refs);
      } catch {
        errors += 1;
        deps.logger.log('warn', 'sweeper.pass', {
          outcome: 'REFERENCE_LOOKUP_FAILED',
          key: object.key,
          ageHours: Math.floor(ageHours),
        });
        continue;
      }
      if (decision === 'KEEP_UNPARSED') {
        unparsed += 1;
        deps.logger.log('warn', 'sweeper.pass', {
          outcome: 'KEEP_UNPARSED',
          key: object.key,
          ageHours: Math.floor(ageHours),
        });
        continue;
      }
      if (decision !== 'DELETE') {
        kept += 1;
        continue;
      }
      try {
        await deps.blob.delete(object.key);
        deleted += 1;
        deps.logger.log('info', 'sweeper.pass', {
          outcome: 'DELETED',
          key: object.key,
          ageHours: Math.floor(ageHours),
        });
      } catch {
        errors += 1;
        deps.logger.log('warn', 'sweeper.pass', {
          outcome: 'DELETE_FAILED',
          key: object.key,
          ageHours: Math.floor(ageHours),
        });
      }
    }
    if (page.next === undefined) break;
    startAfter = page.next;
  }

  deps.logger.log('info', 'sweeper.pass', {
    outcome: truncated ? 'TRUNCATED' : 'COMPLETE',
    count: deleted,
    durationMs: Math.max(0, deps.clock.now().getTime() - startedAt),
  });
  return { scanned, deleted, kept, unparsed, errors, truncated };
}

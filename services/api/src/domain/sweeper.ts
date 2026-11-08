// Orphan_Sweeper (Requirement 14, 26.30; design "Orphan_Sweeper"). Pure
// classification plus the bounded sweep loop over the ports. The sweeper only
// reads DynamoDB with `GetItem` and only deletes S3 objects it has classified
// `DELETE`; every doubt resolves to a keep.
import { parseKey, type S3KeyKind } from '@simtj/contracts';
import type { Blob } from '../ports/blob.js';
import type { Db } from '../ports/db.js';
import type { Logger } from '../ports/logger.js';
import type { Clock } from '../ports/services.js';
import { studyAreaKey, scenarioVersionKey, zoneSetPointerKey } from '../store/items.js';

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

/** True for the key kinds the sweeper considers (14.1). */
export function isSweepableKind(kind: S3KeyKind): boolean {
  return NETWORK_KINDS.has(kind) || ZONE_SET_KINDS.has(kind) || VERSION_KINDS.has(kind);
}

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
  const parsed = parseKey(obj.key);
  if (parsed === null) return 'KEEP_UNPARSED';
  const args = parsed.args;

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
  return {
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

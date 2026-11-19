// Default_Demand_Job, Default_Demand_Trigger logic and the retry request
// (geospatial-persistence Requirement 30; D-15). Pure domain code over the ports.
//
// Idempotency (30.1, 30.14). The key `default-demand:{networkRevisionId}:{assumptionsVersion}` has
// two anchors in storage, so duplicate deliveries, retries and the request of 30.12 converge:
//   1. A claim: one conditional write of `StudyArea.defaultDemand`. It succeeds when the attribute
//      is absent (first delivery), or equals the `FAILED` map just read (retry). A loser re-reads
//      and returns what the winner wrote, so at most one job runs per claim.
//   2. A deterministic zone set revision ID derived from the key. Every job of one key writes or
//      finds the same zone set (the Zone_Set_Service retry path accepts an identical earlier
//      attempt), so a crash between the zone set write and its recording cannot make a second one.
//   A demand revision is identified by the Demand_Builder's fingerprint claim, so a retry after a
//   `FAILED` build creates a new build item but never a second `READY` revision.
// The job never writes the study area `status` or `networkRevisionId` (30.11).
import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
  ERROR_CODE_TABLE,
  SYNTHETIC_DEMAND,
  SYSTEM_ACTOR_ID,
  canonicalJson,
  defaultDemandIdempotencyKey,
  demandBuildInputsKey,
  networkFeatureIndexKey,
  networkIdIndexKey,
  parseContract,
  sha256Hex,
  type DefaultDemand,
  type DemandBuild,
  type ErrorCode,
  type StudyArea,
} from '@simtj/contracts';
import { DEFAULT_GATEWAY_TOLERANCE_METERS, buildDefaultZoneSet } from '@simtj/geospatial';
import { DomainError } from '../http/errors.js';
import { KeyExists, type Blob } from '../ports/blob.js';
import { ConditionFailed, type Db } from '../ports/db.js';
import type { Logger } from '../ports/logger.js';
import { describeFailure, type FailureFields } from '../log/failure.js';
import { JobStartFailed, type Clock, type Ids, type Jobs } from '../ports/services.js';
import type { Condition } from '../ports/types.js';
import {
  demandBuildKey,
  demandBuildToItem,
  fromItem,
  studyAreaKey,
  zoneSetPointerKey,
} from '../store/items.js';
import { demandBuildUpdates } from '../store/queries.js';
import { createZoneSet } from './zone-sets.js';

const JSON_TYPE = 'application/json';
const ATTRIBUTE = 'defaultDemand';
const OPEN = ['PENDING', 'BUILDING'] as const;

export interface DefaultDemandDeps {
  readonly db: Db;
  readonly blob: Blob;
  readonly jobs: Jobs;
  readonly clock: Clock;
  readonly ids: Ids;
  readonly logger: Logger;
}

export type DefaultDemandOutcome =
  /** This call claimed the key and ran the job; `defaultDemand` is `BUILDING` or `FAILED`. */
  | { readonly kind: 'STARTED'; readonly defaultDemand: DefaultDemand }
  /** A job already exists for the key in `PENDING`, `BUILDING` or `READY` (30.12, 30.14). */
  | { readonly kind: 'EXISTING'; readonly defaultDemand: DefaultDemand };

export interface StartDefaultDemandInput {
  readonly projectId: string;
  readonly areaId: string;
  readonly correlationId: string;
  /** Test seam; production uses the contract constant. */
  readonly assumptionsVersion?: string;
}

/** `zones-def-` plus 24 hex digits of the SHA-256 of the idempotency key. */
export function defaultZoneSetRevisionId(key: string): string {
  return `zones-def-${sha256Hex(new TextEncoder().encode(key)).slice(0, 24)}`;
}

function retryableOf(code: ErrorCode): boolean {
  return ERROR_CODE_TABLE[code].retryable;
}

async function readJson(blob: Blob, key: string): Promise<unknown> {
  const object = await blob.get(key);
  if (object === null) throw new DomainError('INTERNAL_ERROR');
  try {
    return JSON.parse(Buffer.from(object.bytes).toString('utf8')) as unknown;
  } catch {
    throw new DomainError('INTERNAL_ERROR');
  }
}

/** `defaultDemand` of an area item as the contract sees it, or `undefined`. */
function currentOf(area: StudyArea): DefaultDemand | undefined {
  return area.defaultDemand;
}

function swapCondition(current: DefaultDemand | undefined): Condition {
  const ready: Condition = { kind: 'equals', attribute: 'status', value: 'READY' };
  return {
    kind: 'and',
    conditions: [
      ready,
      current === undefined
        ? { kind: 'attributeNotExists', attribute: ATTRIBUTE }
        : { kind: 'equals', attribute: ATTRIBUTE, value: current },
    ],
  };
}

/** Compare-and-set of the whole `defaultDemand` map; `false` when another writer moved it. */
async function swap(
  db: Db,
  projectId: string,
  areaId: string,
  from: DefaultDemand | undefined,
  to: DefaultDemand,
): Promise<boolean> {
  try {
    await db.update(
      studyAreaKey(projectId, areaId),
      { set: { [ATTRIBUTE]: to } },
      swapCondition(from),
    );
    return true;
  } catch (error) {
    if (error instanceof ConditionFailed) return false;
    throw error;
  }
}

async function readArea(db: Db, projectId: string, areaId: string): Promise<StudyArea> {
  const item = await db.get(studyAreaKey(projectId, areaId), { consistent: true });
  if (item === null) throw new DomainError('NOT_FOUND');
  return fromItem('StudyArea', item);
}

/**
 * Sanitized diagnostics for an error that is not a DomainError: the constructor name, the SDK
 * service and operation and the HTTP status, never a message or stack (see `log/failure.ts`).
 * A DomainError already says everything in its `errorCode`.
 */
function causeFields(error: unknown): FailureFields {
  return error === undefined || error instanceof DomainError ? {} : describeFailure(error);
}

function codeOf(error: unknown): ErrorCode {
  return error instanceof DomainError ? error.code : 'INTERNAL_ERROR';
}

/**
 * Starts the Default_Demand_Job for one study area (30.1, 30.12, 30.14). Returns `EXISTING` and
 * writes nothing when the key already has a job in `PENDING`, `BUILDING` or `READY`. Throws
 * `NETWORK_NOT_READY` for an area that is not `READY` and `NOT_FOUND` for an absent one.
 */
export async function startDefaultDemand(
  deps: DefaultDemandDeps,
  input: StartDefaultDemandInput,
): Promise<DefaultDemandOutcome> {
  const { db, logger } = deps;
  const { projectId, areaId, correlationId } = input;
  const assumptionsVersion = input.assumptionsVersion ?? DEFAULT_DEMAND_ASSUMPTIONS_VERSION;
  const started = deps.clock.now().getTime();
  const area = await readArea(db, projectId, areaId);
  if (area.status !== 'READY' || area.networkRevisionId === undefined) {
    throw new DomainError('NETWORK_NOT_READY');
  }
  const networkRevisionId = area.networkRevisionId;
  const current = currentOf(area);
  if (
    current !== undefined &&
    current.assumptionsVersion === assumptionsVersion &&
    current.status !== 'FAILED'
  ) {
    return { kind: 'EXISTING', defaultDemand: current };
  }
  // The claim. A lost race returns whatever the winner wrote.
  const key = defaultDemandIdempotencyKey({ networkRevisionId, assumptionsVersion });
  const zoneSetRevisionId = defaultZoneSetRevisionId(key);
  const claimed: DefaultDemand = { status: 'PENDING', assumptionsVersion };
  if (!(await swap(db, projectId, areaId, current, claimed))) {
    const reread = (await readArea(db, projectId, areaId)).defaultDemand;
    if (reread === undefined) throw new DomainError('SERVICE_UNAVAILABLE');
    return { kind: 'EXISTING', defaultDemand: reread };
  }
  const base = { projectId, areaId, networkRevisionId, correlationId, assumptionsVersion };
  let state: DefaultDemand = claimed;
  const fail = async (code: ErrorCode, cause?: unknown): Promise<DefaultDemandOutcome> => {
    const failed: DefaultDemand = {
      status: 'FAILED',
      assumptionsVersion,
      ...(state.zoneSetRevisionId === undefined
        ? {}
        : { zoneSetRevisionId: state.zoneSetRevisionId }),
      failure: { code, retryable: retryableOf(code) },
    };
    await swap(db, projectId, areaId, state, failed);
    logger.log('warn', 'default_demand.job', {
      projectId,
      areaId,
      networkRevisionId,
      correlationId,
      assumptionsVersion,
      errorCode: code,
      ...causeFields(cause),
      outcome: 'FAILED',
      durationMs: deps.clock.now().getTime() - started,
    });
    return { kind: 'STARTED', defaultDemand: failed };
  };
  try {
    // 1. The zone set (30.3 to 30.8).
    const revision = { projectId, areaId, networkRevisionId };
    const featureIndexParsed = parseContract(
      'FeatureIndex',
      await readJson(deps.blob, networkFeatureIndexKey(revision)),
    );
    if (!featureIndexParsed.ok) throw new DomainError('INTERNAL_ERROR');
    // The id index is read here only to fail early with the same code as the Zone_Set_Service.
    await readJson(deps.blob, networkIdIndexKey(revision));
    const built = buildDefaultZoneSet({
      featureIndex: featureIndexParsed.value,
      studyArea: area.boundary,
      gatewayToleranceMeters: DEFAULT_GATEWAY_TOLERANCE_METERS,
    });
    const zoneCount = built.zones.features.length;
    try {
      await createZoneSet(
        { db, blob: deps.blob, clock: deps.clock, ids: deps.ids },
        {
          projectId,
          areaId,
          sub: SYSTEM_ACTOR_ID,
          request: { zones: built.zones, parentZoneSetRevisionId: null },
          reserved: { zoneSetRevisionId },
          defaultOrigin: { assumptionsVersion },
        },
      );
    } catch (error) {
      // 30.7: the Zone_Validator rejected the builder output; nothing was written.
      if (error instanceof DomainError && error.code === 'VALIDATION_ERROR') {
        throw new DomainError('DEFAULT_ZONE_SET_INVALID');
      }
      throw error;
    }
    // 2. Record the zone set so a retry and the status readers see it.
    const withZones: DefaultDemand = { status: 'PENDING', assumptionsVersion, zoneSetRevisionId };
    if (!(await swap(db, projectId, areaId, state, withZones))) {
      throw new DomainError('SERVICE_UNAVAILABLE');
    }
    state = withZones;
    // 3. The inputs object, `If-None-Match: *` (30.9).
    const demandBuildId = deps.ids.next('dbuild');
    const inputsS3Key = demandBuildInputsKey({ projectId, demandBuildId });
    const inputs = parseContract('DefaultDemandInputs', {
      schemaVersion: CURRENT_SCHEMA_VERSION.DefaultDemandInputs,
      networkRevisionId,
      zoneSetRevisionId,
      assumptionsVersion,
      internalZoneId: built.internalZoneId,
      gatewayEdges: built.gatewayEdges,
    });
    if (!inputs.ok) throw new DomainError('INTERNAL_ERROR');
    try {
      await deps.blob.putImmutable(
        inputsS3Key,
        new TextEncoder().encode(`${canonicalJson(inputs.value)}\n`),
        JSON_TYPE,
      );
    } catch (error) {
      if (error instanceof KeyExists) throw new DomainError('INTERNAL_ERROR');
      throw new DomainError('SERVICE_UNAVAILABLE');
    }
    // 4. The PENDING build item with origin DEFAULT (30.9), then BUILDING, then the job.
    const buildParsed = parseContract('DemandBuild', {
      schemaVersion: CURRENT_SCHEMA_VERSION.DemandBuild,
      demandBuildId,
      projectId,
      zoneSetRevisionId,
      networkRevisionId,
      inputsS3Key,
      status: 'PENDING',
      synthetic: true,
      dataLabel: SYNTHETIC_DEMAND,
      createdBy: SYSTEM_ACTOR_ID,
      correlationId,
      createdAt: deps.clock.now().toISOString(),
      origin: 'DEFAULT',
      assumptionsVersion,
    });
    if (!buildParsed.ok) throw new DomainError('INTERNAL_ERROR');
    const build: DemandBuild = buildParsed.value;
    try {
      await db.put(demandBuildToItem(build), { kind: 'attributeNotExists', attribute: 'PK' });
    } catch (error) {
      if (error instanceof ConditionFailed) throw new DomainError('INTERNAL_ERROR');
      throw error;
    }
    const building: DefaultDemand = { ...withZones, status: 'BUILDING' };
    if (!(await swap(db, projectId, areaId, state, building))) {
      throw new DomainError('SERVICE_UNAVAILABLE');
    }
    state = building;
    try {
      await deps.jobs.start('demandBuild', demandBuildId, {
        projectId,
        correlationId,
        jobId: demandBuildId,
        inputKey: inputsS3Key,
      });
    } catch (error) {
      if (!(error instanceof JobStartFailed)) throw error;
      const guarded = demandBuildUpdates.toFailed(projectId, demandBuildId, {
        code: 'SERVICE_UNAVAILABLE',
        message: 'The demand builder could not be started.',
        retryable: retryableOf('SERVICE_UNAVAILABLE'),
      });
      try {
        await db.update(guarded.key, guarded.update, guarded.cond);
      } catch {
        // The build did start after all, or the store failed; the area status below stands.
      }
      throw new DomainError('SERVICE_UNAVAILABLE');
    }
    logger.log('info', 'default_demand.job', {
      ...base,
      demandBuildId,
      zoneSetRevisionId,
      gatewayEdgeCount: built.gatewayEdges.length,
      zoneCount,
      outcome: 'BUILDING',
      durationMs: deps.clock.now().getTime() - started,
    });
    return { kind: 'STARTED', defaultDemand: state };
  } catch (error) {
    return fail(codeOf(error), error);
  }
}

/**
 * The Default_Demand_Trigger (30.1): runs after the `READY` write and never throws, so a failure
 * of the default can never be reported as a failure of the study area. `SKIPPED` means the area is
 * not `READY` (a failed preparation) or absent; `ERROR` means the job could not even claim.
 */
export async function triggerDefaultDemand(
  deps: DefaultDemandDeps,
  input: StartDefaultDemandInput,
): Promise<{
  readonly outcome: 'STARTED' | 'EXISTING' | 'FAILED' | 'SKIPPED' | 'ERROR';
  readonly code?: string;
}> {
  try {
    const result = await startDefaultDemand(deps, input);
    const failure = result.defaultDemand.failure;
    return result.kind === 'STARTED' && failure !== undefined
      ? { outcome: 'FAILED', code: failure.code }
      : { outcome: result.kind };
  } catch (error) {
    const code = codeOf(error);
    const skipped = code === 'NETWORK_NOT_READY' || code === 'NOT_FOUND';
    deps.logger.log(skipped ? 'info' : 'error', 'default_demand.job', {
      projectId: input.projectId,
      areaId: input.areaId,
      correlationId: input.correlationId,
      errorCode: code,
      ...causeFields(error),
      outcome: skipped ? 'SKIPPED' : 'ERROR',
    });
    return { outcome: skipped ? 'SKIPPED' : 'ERROR', code };
  }
}

/**
 * Failure handler hook (30.11): a default build that crashed or timed out before the Demand_Builder
 * could record its outcome moves `defaultDemand` from `PENDING` or `BUILDING` to `FAILED`. Best
 * effort and idempotent; returns whether it moved the status. Never touches the study area status.
 */
export async function failDefaultDemandOfBuild(
  db: Db,
  projectId: string,
  demandBuildId: string,
  failure: { readonly code: ErrorCode; readonly retryable: boolean },
): Promise<boolean> {
  const buildItem = await db.get(demandBuildKey(projectId, demandBuildId), { consistent: true });
  if (buildItem === null) return false;
  const build = fromItem('DemandBuild', buildItem);
  if (build.origin !== 'DEFAULT') return false;
  const pointerItem = await db.get(zoneSetPointerKey(projectId, build.zoneSetRevisionId), {
    consistent: true,
  });
  if (pointerItem === null) return false;
  const { areaId } = fromItem('ZoneSetPointer', pointerItem);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const area = await readArea(db, projectId, areaId);
    const current = area.defaultDemand;
    if (
      area.status !== 'READY' ||
      area.networkRevisionId !== build.networkRevisionId ||
      current === undefined ||
      !(OPEN as readonly string[]).includes(current.status)
    ) {
      return false;
    }
    const failed: DefaultDemand = {
      status: 'FAILED',
      assumptionsVersion: current.assumptionsVersion,
      ...(current.zoneSetRevisionId === undefined
        ? {}
        : { zoneSetRevisionId: current.zoneSetRevisionId }),
      failure: { code: failure.code, retryable: failure.retryable },
    };
    if (await swap(db, projectId, areaId, current, failed)) return true;
  }
  return false;
}

// Demand inputs (Requirement 27; design "Demand inputs"). Pure domain code over
// the ports. It writes no Scenario, version or interventions object (27.14);
// the demand switch lives in `versions.ts` because it is a Version_Service write.
import {
  CURRENT_SCHEMA_VERSION,
  ERROR_CODE_TABLE,
  ID_PATTERNS,
  SYNTHETIC_DEMAND,
  canonicalJson,
  demandBuildInputsKey,
  parseContract,
  type CreateDemandBuildRequest,
  type DemandBuild,
  type DemandPointerView,
  type DemandRequest,
} from '@simtj/contracts';
import { decodeCursor } from '../http/cursor.js';
import { DomainError } from '../http/errors.js';
import { asStartKey, nextCursorOf } from '../http/paging.js';
import type { ReservedIds } from '../idempotency/gate.js';
import { KeyExists, type Blob } from '../ports/blob.js';
import { ConditionFailed, type Db } from '../ports/db.js';
import { JobStartFailed, type Clock, type Ids, type Jobs } from '../ports/services.js';
import type { Item } from '../ports/types.js';
import {
  demandBuildKey,
  demandBuildToItem,
  fromItem,
  projectPk,
  zoneSetPointerKey,
} from '../store/items.js';
import { demandBuildUpdates } from '../store/queries.js';
import type { Page } from './versions.js';

const bare = (pattern: RegExp): string => pattern.source.slice(1, -1);
const PRJ = bare(ID_PATTERNS.prj);
const DEMAND = bare(ID_PATTERNS.demand);
const JSON_TYPE = 'application/json';

/** GSI1 partition of the READY Demand_Pointers of one zone set revision (GP-4). */
export const demandsByZoneSetPartition = (zoneSetRevisionId: string): string =>
  `ZONESET#${zoneSetRevisionId}#DEMANDS`;

export interface DemandInputDeps {
  readonly db: Db;
  readonly blob: Blob;
  readonly jobs: Jobs;
  readonly clock: Clock;
  readonly ids: Ids;
}

export interface CreateDemandBuildInput {
  readonly projectId: string;
  readonly sub: string;
  readonly correlationId: string;
  readonly request: CreateDemandBuildRequest;
  readonly reserved?: ReservedIds;
  readonly saveReserved?: (reserved: Record<string, string>) => Promise<boolean>;
}

/** The request without its per-attempt `correlationId`, for retry comparison. */
function withoutCorrelation(request: DemandRequest): string {
  const copy: Record<string, unknown> = { ...request };
  delete copy['correlationId'];
  return canonicalJson(copy);
}

/** `putImmutable`; a retry finds its own earlier inputs and reuses them (12.6). */
async function writeInputs(
  blob: Blob,
  key: string,
  request: DemandRequest,
): Promise<DemandRequest> {
  const bytes = new TextEncoder().encode(`${canonicalJson(request)}\n`);
  try {
    await blob.putImmutable(key, bytes, JSON_TYPE);
    return request;
  } catch (error) {
    if (!(error instanceof KeyExists)) throw new DomainError('SERVICE_UNAVAILABLE');
  }
  const existing = await blob.get(key);
  if (existing === null) throw new DomainError('SERVICE_UNAVAILABLE');
  let stored: unknown;
  try {
    stored = JSON.parse(Buffer.from(existing.bytes).toString('utf8'));
  } catch {
    throw new DomainError('INTERNAL_ERROR');
  }
  const parsed = parseContract('DemandRequest', stored);
  if (!parsed.ok || withoutCorrelation(parsed.value) !== withoutCorrelation(request)) {
    throw new DomainError('INTERNAL_ERROR');
  }
  return parsed.value;
}

/** Steps 1 to 5 of the design; returns the `PENDING` build for a 202. */
export async function createDemandBuild(
  deps: DemandInputDeps,
  input: CreateDemandBuildInput,
): Promise<DemandBuild> {
  const { db, blob, jobs, clock } = deps;
  const { projectId, request } = input;

  // 1. One answer for an absent and a foreign zone set (27.4).
  const pointerItem = await db.get(zoneSetPointerKey(projectId, request.zoneSetRevisionId), {
    consistent: true,
  });
  if (pointerItem === null) throw new DomainError('ZONE_SET_NOT_READY');
  const pointer = fromItem('ZoneSetPointer', pointerItem);
  if (pointer.projectId !== projectId) throw new DomainError('ZONE_SET_NOT_READY');

  // 2. The server builds and validates the Demand_Request (27.5).
  const built = parseContract('DemandRequest', {
    schemaVersion: CURRENT_SCHEMA_VERSION.DemandRequest,
    ...request,
    projectId,
    networkRevisionId: pointer.networkRevisionId,
    correlationId: input.correlationId,
  });
  if (!built.ok) throw new DomainError('INTERNAL_ERROR');

  const demandBuildId = input.reserved?.['demandBuildId'] ?? deps.ids.next('dbuild');
  const reserved = input.reserved?.['demandBuildId'] !== undefined;
  if (!reserved && input.saveReserved !== undefined) {
    if (!(await input.saveReserved({ demandBuildId }))) {
      throw new DomainError('SERVICE_UNAVAILABLE');
    }
  }

  // 3. S3 first (27.6).
  const inputsS3Key = demandBuildInputsKey({ projectId, demandBuildId });
  const stored = await writeInputs(blob, inputsS3Key, built.value);

  // 4. The PENDING item (27.6).
  const buildParsed = parseContract('DemandBuild', {
    schemaVersion: CURRENT_SCHEMA_VERSION.DemandBuild,
    demandBuildId,
    projectId,
    zoneSetRevisionId: request.zoneSetRevisionId,
    networkRevisionId: pointer.networkRevisionId,
    inputsS3Key,
    status: 'PENDING',
    synthetic: true,
    dataLabel: SYNTHETIC_DEMAND,
    createdBy: input.sub,
    correlationId: stored.correlationId ?? input.correlationId,
    createdAt: clock.now().toISOString(),
  });
  if (!buildParsed.ok) throw new DomainError('INTERNAL_ERROR');
  let build: DemandBuild = buildParsed.value;
  try {
    await db.put(demandBuildToItem(build), { kind: 'attributeNotExists', attribute: 'PK' });
  } catch (error) {
    if (!(error instanceof ConditionFailed)) throw error;
    // A retry that reserved this ID finds the item its own earlier attempt wrote.
    const existing = await db.get(demandBuildKey(projectId, demandBuildId), { consistent: true });
    if (!reserved || existing === null) throw new DomainError('SERVICE_UNAVAILABLE');
    build = fromItem('DemandBuild', existing);
    if (build.createdBy !== input.sub || build.inputsS3Key !== inputsS3Key) {
      throw new DomainError('INTERNAL_ERROR');
    }
    // The job was already started by the earlier attempt.
    if (build.status !== 'PENDING') return build;
  }

  // 5. Start the Demand_Builder (27.7); a failed start is recorded and gives 503 (27.8).
  try {
    await jobs.start('demandBuild', demandBuildId, {
      projectId,
      correlationId: build.correlationId,
      jobId: demandBuildId,
      inputKey: inputsS3Key,
    });
  } catch (error) {
    if (!(error instanceof JobStartFailed)) throw error;
    await markStartFailed(db, projectId, demandBuildId);
    throw new DomainError('SERVICE_UNAVAILABLE');
  }
  return build;
}

async function markStartFailed(db: Db, projectId: string, demandBuildId: string): Promise<void> {
  const guarded = demandBuildUpdates.toFailed(projectId, demandBuildId, {
    code: 'SERVICE_UNAVAILABLE',
    message: 'The demand builder could not be started.',
    retryable: ERROR_CODE_TABLE.SERVICE_UNAVAILABLE.retryable,
  });
  try {
    await db.update(guarded.key, guarded.update, guarded.cond);
  } catch {
    // The guard lost (the build did start after all) or the store failed; the 503 stands.
  }
}

/** 27.12: a build of another project is `NOT_FOUND`. */
export async function getDemandBuild(
  db: Db,
  projectId: string,
  demandBuildId: string,
): Promise<DemandBuild> {
  const item = await db.get(demandBuildKey(projectId, demandBuildId), { consistent: true });
  if (item === null) throw new DomainError('NOT_FOUND');
  return fromItem('DemandBuild', item);
}

/**
 * The Demand_Pointer item as the view of 27.13 and 27.20; demand is always synthetic. `origin` and
 * `assumptionsVersion` (D-15) are carried only when the item has them: an item without `origin`
 * (a legacy or user demand) yields a view without them, and the contract checks the pair.
 */
function toPointerView(item: Item): DemandPointerView {
  const origin = item['origin'];
  const assumptionsVersion = item['assumptionsVersion'];
  const parsed = parseContract('DemandPointerView', {
    demandRevisionId: item['demandRevisionId'],
    networkRevisionId: item['networkRevisionId'],
    zoneSetRevisionId: item['zoneSetRevisionId'],
    synthetic: true,
    dataLabel: SYNTHETIC_DEMAND,
    createdAt: item['createdAt'],
    ...(origin === undefined ? {} : { origin }),
    ...(assumptionsVersion === undefined ? {} : { assumptionsVersion }),
  });
  if (!parsed.ok) throw new DomainError('INTERNAL_ERROR');
  return parsed.value;
}

/** 27.20, 27.21: the same `NOT_FOUND` for an absent and a foreign demand revision. */
export async function getDemandRevision(
  db: Db,
  projectId: string,
  demandRevisionId: string,
): Promise<DemandPointerView> {
  const item = await db.get(
    { PK: projectPk(projectId), SK: `DEMAND#${demandRevisionId}` },
    { consistent: true },
  );
  if (item === null) throw new DomainError('NOT_FOUND');
  return toPointerView(item);
}

export interface ListDemandRevisionsInput {
  readonly sub: string;
  readonly projectId: string;
  readonly zoneSetRevisionId: string | undefined;
  readonly limit: number;
  readonly cursor?: string | undefined;
}

/** 27.13: READY Demand_Pointers of one zone set revision, from `GSI1`. */
export async function listDemandRevisions(
  db: Db,
  input: ListDemandRevisionsInput,
): Promise<Page<DemandPointerView>> {
  if (input.zoneSetRevisionId === undefined) {
    throw new DomainError('VALIDATION_ERROR', [
      {
        path: '/zoneSetRevisionId',
        code: 'REQUIRED',
        message: 'This value is required.',
      },
    ]);
  }
  const partition = demandsByZoneSetPartition(input.zoneSetRevisionId);
  const startKey =
    input.cursor === undefined
      ? undefined
      : asStartKey(
          decodeCursor(input.cursor, {
            sub: input.sub,
            partition,
            lastKeyPatterns: {
              PK: new RegExp(`^PROJECT#${PRJ}$`),
              SK: new RegExp(`^DEMAND#${DEMAND}$`),
              GSI1PK: /^ZONESET#[a-z0-9-]{1,64}#DEMANDS$/,
              GSI1SK: /^[\x20-\x7e]{1,200}$/,
            },
          }),
        );
  const page = await db.query({
    index: 'GSI1',
    pk: partition,
    forward: true,
    limit: input.limit,
    ...(startKey === undefined ? {} : { startKey }),
  });
  // Only this project's READY pointers are visible.
  const own = page.items.filter(
    (item) => item['PK'] === projectPk(input.projectId) && item['status'] === 'READY',
  );
  return {
    items: own.map(toPointerView),
    nextCursor: nextCursorOf(page.lastKey, { sub: input.sub, partition }),
  };
}

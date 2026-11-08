// Study areas (Requirements 1, 13, 17.3, 18.3; design "Domain handlers > Study
// areas"). Pure domain code over the ports: no HTTP, no event.
import {
  CURRENT_SCHEMA_VERSION,
  FIELD_ERROR_MESSAGES,
  ID_PATTERNS,
  networkBoundaryKey,
  type AxisAlignedBox,
  type FieldError,
  type FixtureBoundaryResponse,
  type Polygon,
  type StudyArea,
} from '@simtj/contracts';
import {
  AREA_METHOD,
  boxExtent,
  canonicalBox,
  canonicalBoxBytes,
  ringSelfIntersects,
  validateStudyAreaBox,
} from '@simtj/geospatial';
import { decodeCursor } from '../http/cursor.js';
import { DomainError } from '../http/errors.js';
import { asStartKey, nextCursorOf } from '../http/paging.js';
import type { ReservedIds } from '../idempotency/gate.js';
import { KeyExists, type Blob } from '../ports/blob.js';
import { ConditionFailed, type Db } from '../ports/db.js';
import type { Clock, Ids, Jobs, Params } from '../ports/services.js';
import { JobStartFailed } from '../ports/services.js';
import { fromItem, projectPk, studyAreaKey, studyAreaToItem } from '../store/items.js';
import { listStudyAreas, studyAreaUpdates } from '../store/queries.js';
import { FIXTURE_BOUNDARY } from './fixture-boundary.js';

const BOUNDARY_PATH = '/boundary';
const GEOJSON_CONTENT_TYPE = 'application/geo+json';
const bare = (pattern: RegExp): string => pattern.source.slice(1, -1);
const PRJ = bare(ID_PATTERNS.prj);
const AREA = bare(ID_PATTERNS.area);

export interface AreaPage {
  readonly items: StudyArea[];
  readonly nextCursor: string | null;
}

/**
 * `GET /fixture-boundary` (1.14): the embedded Fixture_Boundary, the cap read
 * now (no cache) and the area method. It reads no project item.
 */
export async function getFixtureBoundary(params: Params): Promise<FixtureBoundaryResponse> {
  const maxStudyAreaKm2 = await params.getNumber('maxStudyAreaKm2');
  return { fixtureBoundary: FIXTURE_BOUNDARY, maxStudyAreaKm2, areaMethod: AREA_METHOD };
}

function boundaryError(
  code: 'NOT_A_BOX' | 'OUTSIDE_FIXTURE_BOUNDARY' | 'AREA_TOO_LARGE' | 'SELF_INTERSECTING',
): FieldError {
  return { path: BOUNDARY_PATH, code, message: FIELD_ERROR_MESSAGES[code] };
}

/**
 * The pure core of `createArea` (1.2 to 1.4, 1.8). Maps the codes of
 * `validateStudyAreaBox` to field errors at `/boundary` and adds
 * `SELF_INTERSECTING` when the outer ring is well formed and crosses itself.
 */
export function checkCreateAreaBoundary(
  boundary: Polygon,
  fixtureBoundary: AxisAlignedBox,
  maxStudyAreaKm2: number,
): FieldError[] {
  const { codes } = validateStudyAreaBox(boundary, fixtureBoundary, maxStudyAreaKm2);
  const errors = codes.map((code) => boundaryError(code));
  const ring = boundary.coordinates[0];
  if (ring !== undefined && ring.length >= 4 && ringSelfIntersects(ring)) {
    errors.push(boundaryError('SELF_INTERSECTING'));
  }
  return errors;
}

export interface CreateAreaInput {
  readonly projectId: string;
  readonly name: string;
  readonly boundary: Polygon;
  readonly correlationId: string;
  /** IDs a previous attempt reserved (12.6). */
  readonly reserved?: ReservedIds;
  /** Stores the reserved IDs before the first write; `false` when the lock was lost. */
  readonly saveReserved?: (reserved: ReservedIds) => Promise<boolean>;
}

export interface CreateAreaDeps {
  readonly db: Db;
  readonly blob: Blob;
  readonly jobs: Jobs;
  readonly params: Params;
  readonly clock: Clock;
  readonly ids: Ids;
}

/**
 * Steps 1 to 8 of the design. Returns the `PENDING` StudyArea for a 202.
 * A failed S3 write gives 503 and no item (13.2); a failed item write leaves
 * the boundary object for the Orphan_Sweeper (13.3); a failed job start marks
 * the area `FAILED` / `PREPARATION_START_FAILED` and gives 503.
 */
export async function createArea(deps: CreateAreaDeps, input: CreateAreaInput): Promise<StudyArea> {
  // 1. The cap is read per request (1.3).
  const maxStudyAreaKm2 = await deps.params.getNumber('maxStudyAreaKm2');
  // 2. Boundary rules.
  const fieldErrors = checkCreateAreaBoundary(input.boundary, FIXTURE_BOUNDARY, maxStudyAreaKm2);
  if (fieldErrors.length > 0) throw new DomainError('VALIDATION_ERROR', fieldErrors);
  // 3. Canonical bytes: counterclockwise from the south-west corner (1.9).
  const box = input.boundary;
  const bytes = canonicalBoxBytes(box);
  // 4. Reserve the IDs (1.10, GP-2).
  const areaId = input.reserved?.['areaId'] ?? deps.ids.next('area');
  const networkRevisionId = input.reserved?.['networkRevisionId'] ?? deps.ids.next('net');
  if (
    input.saveReserved !== undefined &&
    !(await input.saveReserved({ areaId, networkRevisionId }))
  ) {
    throw new DomainError('SERVICE_UNAVAILABLE');
  }
  // 5. S3 first (1.5, 13.1).
  const boundaryS3Key = networkBoundaryKey({
    projectId: input.projectId,
    areaId,
    networkRevisionId,
  });
  await writeBoundary(deps.blob, boundaryS3Key, bytes);
  // 6. The PENDING item (13.1).
  const extent = boxExtent(box);
  const area: StudyArea = {
    schemaVersion: CURRENT_SCHEMA_VERSION.StudyArea,
    areaId,
    projectId: input.projectId,
    name: input.name,
    boundary: canonicalBox(box),
    bboxWgs84: [extent.west, extent.south, extent.east, extent.north],
    boundaryS3Key,
    status: 'PENDING',
  };
  const stored = await putArea(deps.db, area);
  if (stored.status !== 'PENDING') return stored;
  // 7. Start the Network_Preparer with the request correlation ID (1.6, 18.3).
  try {
    await deps.jobs.start('networkPrep', areaId, {
      projectId: input.projectId,
      correlationId: input.correlationId,
      jobId: areaId,
      inputKey: boundaryS3Key,
    });
  } catch (error) {
    if (!(error instanceof JobStartFailed)) throw error;
    // The execution name is the areaId, reserved per creation (12.6). An earlier
    // attempt of this same creation already started it (its input differed only
    // in the correlation ID), so the job runs: leave the area PENDING.
    if (error.message === 'ExecutionAlreadyExists') return stored;
    await markStartFailed(deps.db, input.projectId, areaId);
    throw new DomainError('SERVICE_UNAVAILABLE');
  }
  // 8. The caller answers 202.
  return stored;
}

/** `putImmutable`; a retry that finds its own identical object carries on. */
async function writeBoundary(blob: Blob, key: string, bytes: Uint8Array): Promise<void> {
  try {
    await blob.putImmutable(key, bytes, GEOJSON_CONTENT_TYPE);
    return;
  } catch (error) {
    if (!(error instanceof KeyExists)) throw new DomainError('SERVICE_UNAVAILABLE');
  }
  let existing: Awaited<ReturnType<Blob['get']>>;
  try {
    existing = await blob.get(key);
  } catch {
    throw new DomainError('SERVICE_UNAVAILABLE');
  }
  if (existing === null || Buffer.compare(Buffer.from(existing.bytes), Buffer.from(bytes)) !== 0) {
    throw new DomainError('INTERNAL_ERROR');
  }
}

/** `attribute_not_exists` put; a retry of the same request reads back its own item. */
async function putArea(db: Db, area: StudyArea): Promise<StudyArea> {
  try {
    await db.put(studyAreaToItem(area), { kind: 'attributeNotExists', attribute: 'PK' });
    return area;
  } catch (error) {
    if (!(error instanceof ConditionFailed)) throw error;
  }
  const existing = await db.get(studyAreaKey(area.projectId, area.areaId), { consistent: true });
  if (existing === null) throw new DomainError('SERVICE_UNAVAILABLE');
  const stored = fromItem('StudyArea', existing);
  if (stored.name !== area.name || stored.boundaryS3Key !== area.boundaryS3Key) {
    throw new DomainError('INTERNAL_ERROR');
  }
  return stored;
}

async function markStartFailed(db: Db, projectId: string, areaId: string): Promise<void> {
  const guarded = studyAreaUpdates.toFailed(projectId, areaId, {
    code: 'PREPARATION_START_FAILED',
    reasons: [],
  });
  try {
    await db.update(guarded.key, guarded.update, guarded.cond);
  } catch {
    // The guard lost (the job did start after all) or the store failed; the 503 stands.
  }
}

/** The StudyArea of a project, or `NOT_FOUND` (1.12). */
export async function getArea(db: Db, projectId: string, areaId: string): Promise<StudyArea> {
  const item = await db.get(studyAreaKey(projectId, areaId), { consistent: true });
  if (item === null) throw new DomainError('NOT_FOUND');
  return fromItem('StudyArea', item);
}

export interface ListAreasInput {
  readonly sub: string;
  readonly projectId: string;
  readonly limit: number;
  readonly cursor?: string | undefined;
}

/** `Query PK = PROJECT#p, begins_with(SK, AREA#)` (17.3), oldest first. */
export async function listAreas(db: Db, input: ListAreasInput): Promise<AreaPage> {
  const partition = projectPk(input.projectId);
  const startKey =
    input.cursor === undefined
      ? undefined
      : asStartKey(
          decodeCursor(input.cursor, {
            sub: input.sub,
            partition,
            lastKeyPatterns: {
              PK: new RegExp(`^PROJECT#${PRJ}$`),
              SK: new RegExp(`^AREA#${AREA}$`),
            },
          }),
        );
  const page = await listStudyAreas(db, input.projectId, {
    limit: input.limit,
    ...(startKey === undefined ? {} : { startKey }),
  });
  return {
    items: page.items,
    nextCursor: nextCursorOf(page.lastKey, { sub: input.sub, partition }),
  };
}

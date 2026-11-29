// Scenarios and versions (Requirements 2.11, 3, 4, 5, 11, 17.4; design "Scenarios
// and versions"). Pure domain code over the ports: no HTTP, no event.
//
// `writeVersion` is the single write path of a scenario version. It writes S3
// first, then one DynamoDB transaction that puts the version item and moves the
// scenario head, so a failure between the two leaves an unreferenced object and
// never a half-written version (13.3, 5.1).
import {
  CURRENT_SCHEMA_VERSION,
  FIELD_ERROR_ENTRY_CODES,
  FIELD_ERROR_MESSAGES,
  ID_PATTERNS,
  VERSION_ID_PATTERN,
  canonicalJson,
  checkPatchSetReferences,
  networkIdIndexKey,
  networkRoadsKey,
  parseContract,
  scenarioInterventionsKey,
  sha256Hex,
  type CreatedBy,
  type CreateScenarioRequest,
  type CreateScenarioVersionRequest,
  type DemandSwitch,
  type DemandSwitchRequest,
  type FieldError,
  type NetworkIdIndex,
  type PatchSet,
  type Scenario,
  type ScenarioVersion,
  type StudyArea,
} from '@simtj/contracts';
import { RoadsFeatureCollectionSchema, type RoadsFeatureCollection } from '@simtj/geospatial';
import { decodeCursor } from '../http/cursor.js';
import { DomainError, ERROR_MESSAGE_TEMPLATES } from '../http/errors.js';
import { asStartKey, nextCursorOf } from '../http/paging.js';
import type { ReservedIds } from '../idempotency/gate.js';
import { KeyExists, type Blob } from '../ports/blob.js';
import { TransactionCanceled, type Db } from '../ports/db.js';
import type { Clock, Ids } from '../ports/services.js';
import {
  fromItem,
  projectPk,
  scenarioKey,
  scenarioPk,
  scenarioToItem,
  scenarioVersionKey,
  scenarioVersionToItem,
  studyAreaKey,
  zoneSetPointerKey,
} from '../store/items.js';
import { listScenarioVersions, listScenarios } from '../store/queries.js';
import type { PatchSetIssue, PatchSetValidator } from './patch-set-validation.js';

const bare = (pattern: RegExp): string => pattern.source.slice(1, -1);
const PRJ = bare(ID_PATTERNS.prj);
const SCN = bare(ID_PATTERNS.scn);
const VER = bare(VERSION_ID_PATTERN);

/** A `ScenarioVersion` is `v000001` at creation; later numbers are the successor of the head. */
export const FIRST_VERSION_ID = 'v000001';

/** GP-8: an unreferenced object older than this is taken over by `If-Match`. */
export const STRANDED_OBJECT_TAKEOVER_MS = 120_000;

const MAX_VERSION_NUMBER = 999_999;
const JSON_CONTENT_TYPE = 'application/json';
const MAX_FIELD_MESSAGE = 500;

export interface VersionDeps {
  readonly db: Db;
  readonly blob: Blob;
  readonly clock: Clock;
  readonly ids: Ids;
}

/** Idempotency hooks of a write that creates a version (12.6). */
export interface ReservationHooks {
  /** IDs a previous attempt reserved. */
  readonly reserved?: ReservedIds;
  /** Stores the reserved IDs before the first write; `false` when the lock was lost. */
  readonly saveReserved?: (reserved: Record<string, string>) => Promise<boolean>;
}

// --- small helpers ----------------------------------------------------------

/** `v` plus the 6-digit zero-padded successor of `versionId` (D-05). */
export function successorVersionId(versionId: string): string {
  if (!VERSION_ID_PATTERN.test(versionId)) throw new TypeError('not a version id');
  const next = Number(versionId.slice(1)) + 1;
  if (next > MAX_VERSION_NUMBER) throw new DomainError('INTERNAL_ERROR');
  return `v${String(next).padStart(6, '0')}`;
}

function fieldError(path: string, code: FieldError['code'], message?: string): FieldError {
  return { path, code, message: message ?? messageOfCode(code) };
}

function messageOfCode(code: string): string {
  return (
    (FIELD_ERROR_MESSAGES as Readonly<Record<string, string>>)[code] ?? 'This value is not valid.'
  );
}

const checksumOf = (bytes: Uint8Array): `sha256:${string}` => `sha256:${sha256Hex(bytes)}`;

/** `VERSION_CONFLICT` naming the head that is stored now (5.2). */
export function versionConflict(currentHeadVersionId: string): DomainError {
  return new DomainError(
    'VERSION_CONFLICT',
    [],
    ERROR_MESSAGE_TEMPLATES.VERSION_CONFLICT(currentHeadVersionId),
  );
}

/** Re-reads the scenario so a conflict names the head as it is stored now. */
async function conflictFromStore(
  db: Db,
  projectId: string,
  scenarioId: string,
): Promise<DomainError> {
  const item = await db.get(scenarioKey(projectId, scenarioId), { consistent: true });
  if (item === null) return new DomainError('NOT_FOUND');
  return versionConflict(fromItem('Scenario', item).headVersionId);
}

async function readScenario(db: Db, projectId: string, scenarioId: string): Promise<Scenario> {
  const item = await db.get(scenarioKey(projectId, scenarioId), { consistent: true });
  if (item === null) throw new DomainError('NOT_FOUND');
  return fromItem('Scenario', item);
}

async function readVersion(
  db: Db,
  scenarioId: string,
  versionId: string,
): Promise<ScenarioVersion | null> {
  const item = await db.get(scenarioVersionKey(scenarioId, versionId), { consistent: true });
  return item === null ? null : fromItem('ScenarioVersion', item);
}

async function readJson(blob: Blob, key: string): Promise<unknown> {
  const object = await blob.get(key);
  if (object === null) return undefined;
  try {
    return JSON.parse(Buffer.from(object.bytes).toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

// --- demand resolution ------------------------------------------------------

/**
 * 4.5, 27.23: the Demand_Pointer exists, is `READY` when it says so, and names the
 * network revision of the scenario; its zone set pointer is `READY` for the same
 * network revision. Any failure is `400 VALIDATION_ERROR` at `/demandRevisionId`.
 */
export async function resolveDemand(
  db: Db,
  projectId: string,
  demandRevisionId: string,
  networkRevisionId: string,
): Promise<void> {
  const reject = (): DomainError =>
    new DomainError('VALIDATION_ERROR', [
      fieldError(
        '/demandRevisionId',
        'UNKNOWN_REFERENCE',
        'The demand revision does not exist for this network revision.',
      ),
    ]);
  const pointer = await db.get(
    { PK: projectPk(projectId), SK: `DEMAND#${demandRevisionId}` },
    { consistent: true },
  );
  if (pointer === null) throw reject();
  if (pointer['status'] !== undefined && pointer['status'] !== 'READY') throw reject();
  if (pointer['networkRevisionId'] !== networkRevisionId) throw reject();
  const zoneSetRevisionId = pointer['zoneSetRevisionId'];
  if (typeof zoneSetRevisionId !== 'string') throw reject();
  const zoneSet = await db.get(zoneSetPointerKey(projectId, zoneSetRevisionId), {
    consistent: true,
  });
  if (zoneSet === null) throw reject();
  const parsed = fromItem('ZoneSetPointer', zoneSet);
  // `ZoneSetPointer.status` is the literal `READY`, so the contract already guarantees it.
  if (parsed.networkRevisionId !== networkRevisionId) throw reject();
}

// --- the single write path --------------------------------------------------

export interface VersionWriteInput extends ReservationHooks {
  readonly projectId: string;
  readonly scenario: Scenario;
  readonly parent: ScenarioVersion;
  readonly expectedHeadVersionId: string;
  readonly demandRevisionId: string;
  readonly patchSetBytes: Uint8Array;
  readonly operationCount: number;
  readonly createdBy: CreatedBy;
  readonly demandSwitch?: DemandSwitch;
}

/**
 * Writes `interventions.json` with `If-None-Match: *`. A key that already exists is
 * `VERSION_CONFLICT` (5.5), except in two cases (GP-8): a retry that reserved this
 * version ID and finds identical bytes counts as already written, and an
 * unreferenced object older than 120 s is taken over by `If-Match`, because its
 * writer is certainly gone.
 */
async function putInterventions(
  deps: VersionDeps,
  args: {
    readonly key: string;
    readonly bytes: Uint8Array;
    readonly checksum: string;
    readonly allowEqualBytes: boolean;
    readonly projectId: string;
    readonly scenarioId: string;
    readonly versionId: string;
  },
): Promise<void> {
  const { blob, db, clock } = deps;
  try {
    await blob.putImmutable(args.key, args.bytes, JSON_CONTENT_TYPE);
    return;
  } catch (error) {
    if (!(error instanceof KeyExists)) throw error;
  }
  const existing = await blob.get(args.key);
  if (existing === null) throw new DomainError('SERVICE_UNAVAILABLE');
  const referenced = await db.get(scenarioVersionKey(args.scenarioId, args.versionId), {
    consistent: true,
  });
  if (referenced !== null) throw await conflictFromStore(db, args.projectId, args.scenarioId);
  if (args.allowEqualBytes && checksumOf(existing.bytes) === args.checksum) return;
  const ageMs = clock.now().getTime() - existing.lastModified.getTime();
  if (ageMs < STRANDED_OBJECT_TAKEOVER_MS) {
    throw await conflictFromStore(db, args.projectId, args.scenarioId);
  }
  try {
    await blob.putImmutable(args.key, args.bytes, JSON_CONTENT_TYPE, { ifMatch: existing.etag });
  } catch (error) {
    if (error instanceof KeyExists)
      throw await conflictFromStore(db, args.projectId, args.scenarioId);
    throw error;
  }
}

/** The version a previous attempt of this same request committed, if any (12.6). */
async function findCommitted(
  db: Db,
  input: VersionWriteInput,
  versionId: string,
  checksum: string,
): Promise<ScenarioVersion | null> {
  const stored = await readVersion(db, input.scenario.scenarioId, versionId);
  if (stored === null) return null;
  const same =
    stored.interventionsChecksum === checksum &&
    stored.parentVersionId === input.parent.versionId &&
    stored.createdBy.userId === input.createdBy.userId &&
    stored.createdBy.kind === input.createdBy.kind;
  return same ? stored : null;
}

/**
 * Head check, `successor`, S3 write, then the two-item transaction (5.1). Returns
 * the stored `ScenarioVersion`. Every failure leaves existing versions and
 * objects unchanged (5.3); a failure after the S3 write leaves only the new
 * unreferenced object (13.3).
 */
export async function writeVersion(
  deps: VersionDeps,
  input: VersionWriteInput,
): Promise<ScenarioVersion> {
  const { db, clock } = deps;
  const { scenario } = input;
  const checksum = checksumOf(input.patchSetBytes);
  const reservedVersionId = input.reserved?.['versionId'];

  // 1. Head check (5.2). A retry may find its own earlier commit instead.
  if (scenario.headVersionId !== input.expectedHeadVersionId) {
    if (reservedVersionId !== undefined) {
      const committed = await findCommitted(db, input, reservedVersionId, checksum);
      if (committed !== null) return committed;
    }
    throw versionConflict(scenario.headVersionId);
  }

  // 2. The gapless next number, whichever version is the parent (4.6, D-05).
  const versionId = reservedVersionId ?? successorVersionId(scenario.headVersionId);
  if (reservedVersionId === undefined && input.saveReserved !== undefined) {
    const saved = await input.saveReserved({ versionId, interventionsChecksum: checksum });
    if (!saved) throw new DomainError('SERVICE_UNAVAILABLE');
  }

  // 3. S3 first (13.1, 5.5).
  const key = scenarioInterventionsKey({
    projectId: input.projectId,
    scenarioId: scenario.scenarioId,
    scenarioVersionId: versionId,
  });
  await putInterventions(deps, {
    key,
    bytes: input.patchSetBytes,
    checksum,
    allowEqualBytes: reservedVersionId !== undefined,
    projectId: input.projectId,
    scenarioId: scenario.scenarioId,
    versionId,
  });

  // 4. One transaction: put the version, move the head (5.1).
  const candidate = {
    schemaVersion: CURRENT_SCHEMA_VERSION.ScenarioVersion,
    versionId,
    scenarioId: scenario.scenarioId,
    projectId: input.projectId,
    parentVersionId: input.parent.versionId,
    networkRevisionId: scenario.networkRevisionId,
    demandRevisionId: input.demandRevisionId,
    interventionsS3Key: key,
    interventionsChecksum: checksum,
    operationCount: input.operationCount,
    createdBy: input.createdBy,
    createdAt: clock.now().toISOString(),
    status: 'READY',
    ...(input.demandSwitch === undefined ? {} : { demandSwitch: input.demandSwitch }),
  };
  const parsed = parseContract('ScenarioVersion', candidate);
  if (!parsed.ok) throw new DomainError('INTERNAL_ERROR');
  const version = parsed.value;
  try {
    await db.transact([
      {
        kind: 'put',
        item: scenarioVersionToItem(version),
        cond: { kind: 'attributeNotExists', attribute: 'PK' },
      },
      {
        kind: 'update',
        key: scenarioKey(input.projectId, scenario.scenarioId),
        update: { set: { headVersionId: versionId } },
        cond: { kind: 'equals', attribute: 'headVersionId', value: input.expectedHeadVersionId },
      },
    ]);
  } catch (error) {
    if (!(error instanceof TransactionCanceled)) throw error;
    const committed = await findCommitted(db, input, versionId, checksum);
    if (committed !== null && reservedVersionId !== undefined) return committed;
    const current = await readScenario(db, input.projectId, scenario.scenarioId);
    if (current.headVersionId !== input.expectedHeadVersionId) {
      throw versionConflict(current.headVersionId);
    }
    throw new DomainError('SERVICE_UNAVAILABLE');
  }
  return version;
}

// --- createScenario ---------------------------------------------------------

export interface CreateScenarioInput extends ReservationHooks {
  readonly projectId: string;
  readonly sub: string;
  readonly request: CreateScenarioRequest;
}

export interface ScenarioWithVersion {
  readonly scenario: Scenario;
  readonly version: ScenarioVersion;
}

/**
 * 2.11, 11.1 to 11.3: the area is `READY` (else `409 NETWORK_NOT_READY` naming its
 * status), the demand revision resolves, the empty patch set is written at
 * `v000001`, then the Scenario and the first version are put in one transaction.
 * It writes no network artifact (3.3).
 */
export async function createScenario(
  deps: VersionDeps,
  input: CreateScenarioInput,
): Promise<ScenarioWithVersion> {
  const { db, clock } = deps;
  const { projectId, request } = input;
  const areaItem = await db.get(studyAreaKey(projectId, request.areaId), { consistent: true });
  if (areaItem === null) throw new DomainError('NOT_FOUND');
  const area: StudyArea = fromItem('StudyArea', areaItem);
  if (area.status !== 'READY' || area.networkRevisionId === undefined) {
    throw new DomainError(
      'NETWORK_NOT_READY',
      [],
      ERROR_MESSAGE_TEMPLATES.NETWORK_NOT_READY(area.status),
    );
  }
  const networkRevisionId = area.networkRevisionId;
  await resolveDemand(db, projectId, request.demandRevisionId, networkRevisionId);

  const scenarioId = input.reserved?.['scenarioId'] ?? deps.ids.next('scn');
  const patchSet = parsePatchSet({
    schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
    baseNetworkRevisionId: networkRevisionId,
    operations: [],
  });
  const bytes = Buffer.from(canonicalJson(patchSet), 'utf8');
  const checksum = checksumOf(bytes);
  const reserved = input.reserved?.['scenarioId'] !== undefined;
  if (!reserved && input.saveReserved !== undefined) {
    if (!(await input.saveReserved({ scenarioId }))) throw new DomainError('SERVICE_UNAVAILABLE');
  }

  const key = scenarioInterventionsKey({
    projectId,
    scenarioId,
    scenarioVersionId: FIRST_VERSION_ID,
  });
  await putInterventions(deps, {
    key,
    bytes,
    checksum,
    allowEqualBytes: reserved,
    projectId,
    scenarioId,
    versionId: FIRST_VERSION_ID,
  });

  const createdAt = clock.now().toISOString();
  const scenarioParsed = parseContract('Scenario', {
    schemaVersion: CURRENT_SCHEMA_VERSION.Scenario,
    scenarioId,
    projectId,
    areaId: area.areaId,
    networkRevisionId,
    name: request.name,
    headVersionId: FIRST_VERSION_ID,
    createdBy: input.sub,
    createdAt,
  });
  const versionParsed = parseContract('ScenarioVersion', {
    schemaVersion: CURRENT_SCHEMA_VERSION.ScenarioVersion,
    versionId: FIRST_VERSION_ID,
    scenarioId,
    projectId,
    parentVersionId: null,
    networkRevisionId,
    demandRevisionId: request.demandRevisionId,
    interventionsS3Key: key,
    interventionsChecksum: checksum,
    operationCount: 0,
    createdBy: { kind: 'USER', userId: input.sub },
    createdAt,
    status: 'READY',
  });
  if (!scenarioParsed.ok || !versionParsed.ok) throw new DomainError('INTERNAL_ERROR');
  const scenario = scenarioParsed.value;
  const version = versionParsed.value;
  try {
    await db.transact([
      {
        kind: 'put',
        item: scenarioToItem(scenario),
        cond: { kind: 'attributeNotExists', attribute: 'PK' },
      },
      {
        kind: 'put',
        item: scenarioVersionToItem(version),
        cond: { kind: 'attributeNotExists', attribute: 'PK' },
      },
    ]);
  } catch (error) {
    if (!(error instanceof TransactionCanceled)) throw error;
    // A retry that reused the reserved ID finds what its own earlier attempt wrote (12.6).
    if (reserved) {
      const storedScenario = await db.get(scenarioKey(projectId, scenarioId), { consistent: true });
      const storedVersion = await readVersion(db, scenarioId, FIRST_VERSION_ID);
      if (storedScenario !== null && storedVersion !== null) {
        const existing = fromItem('Scenario', storedScenario);
        if (existing.createdBy === input.sub && existing.name === request.name) {
          return { scenario: existing, version: storedVersion };
        }
      }
    }
    throw new DomainError('SERVICE_UNAVAILABLE');
  }
  return { scenario, version };
}

function parsePatchSet(input: unknown): PatchSet {
  const parsed = parseContract('PatchSet', input);
  if (!parsed.ok) throw new DomainError('INTERNAL_ERROR');
  return parsed.value;
}

// --- createVersion ----------------------------------------------------------

export interface CreateVersionInput extends ReservationHooks {
  readonly projectId: string;
  readonly scenarioId: string;
  readonly sub: string;
  readonly request: CreateScenarioVersionRequest;
  readonly validator: PatchSetValidator;
}

/** The Network_Id_Index of the scenario's network revision (3.1, X-07). */
async function loadNetworkIdIndex(blob: Blob, scenario: Scenario): Promise<NetworkIdIndex> {
  const raw = await readJson(
    blob,
    networkIdIndexKey({
      projectId: scenario.projectId,
      areaId: scenario.areaId,
      networkRevisionId: scenario.networkRevisionId,
    }),
  );
  const parsed = parseContract('NetworkIdIndex', raw);
  if (!parsed.ok) throw new DomainError('INTERNAL_ERROR');
  return parsed.value;
}

async function loadRoads(blob: Blob, scenario: Scenario): Promise<RoadsFeatureCollection> {
  const raw = await readJson(
    blob,
    networkRoadsKey({
      projectId: scenario.projectId,
      areaId: scenario.areaId,
      networkRevisionId: scenario.networkRevisionId,
    }),
  );
  const parsed = RoadsFeatureCollectionSchema.safeParse(raw);
  if (!parsed.success) throw new DomainError('INTERNAL_ERROR');
  return parsed.data;
}

function operationPath(patchSet: PatchSet, opId: string | undefined): string {
  if (opId === undefined) return '/patchSet';
  const index = patchSet.operations.findIndex((operation) => operation.opId === opId);
  return index < 0 ? '/patchSet' : `/patchSet/operations/${String(index)}`;
}

function issueFieldError(patchSet: PatchSet, issue: PatchSetIssue): FieldError {
  const known = (FIELD_ERROR_ENTRY_CODES as readonly string[]).includes(issue.code);
  return {
    path: operationPath(patchSet, issue.opId),
    code: (known ? issue.code : 'INVARIANT_VIOLATED') as FieldError['code'],
    message: issue.message.slice(0, MAX_FIELD_MESSAGE),
  };
}

/**
 * 4.1 to 4.8. Order: scenario, parent (4.2), network revision (4.3), demand (4.5),
 * demand switch (27.18), references and validation (4.4), then `writeVersion`.
 * Any failure before `writeVersion` persists nothing.
 */
export async function createVersion(
  deps: VersionDeps,
  input: CreateVersionInput,
): Promise<ScenarioVersion> {
  const { db, blob } = deps;
  const { request, projectId } = input;
  const scenario = await readScenario(db, projectId, input.scenarioId);

  const parent = await readVersion(db, scenario.scenarioId, request.parentVersionId);
  if (parent === null) {
    throw new DomainError('VALIDATION_ERROR', [
      fieldError(
        '/parentVersionId',
        'UNKNOWN_REFERENCE',
        'The parent version does not exist in this scenario.',
      ),
    ]);
  }
  if (request.patchSet.baseNetworkRevisionId !== scenario.networkRevisionId) {
    throw new DomainError('NETWORK_REVISION_MISMATCH');
  }
  await resolveDemand(db, projectId, request.demandRevisionId, scenario.networkRevisionId);
  if (request.demandRevisionId !== parent.demandRevisionId) {
    throw new DomainError('VALIDATION_ERROR', [
      fieldError('/demandRevisionId', 'DEMAND_SWITCH_REQUIRED'),
    ]);
  }

  const index = await loadNetworkIdIndex(blob, scenario);
  const references = checkPatchSetReferences(request.patchSet, index);
  if (references.length > 0) {
    const fieldErrors: FieldError[] = references.map((error) =>
      error.code === 'UNKNOWN_REFERENCE'
        ? fieldError(`/patchSet${error.path}`, 'UNKNOWN_REFERENCE')
        : fieldError('/patchSet/baseNetworkRevisionId', 'NETWORK_REVISION_MISMATCH'),
    );
    throw new DomainError('UNKNOWN_REFERENCE', fieldErrors);
  }
  const roads = await loadRoads(blob, scenario);
  const issues = input.validator(request.patchSet, index, roads);
  const errors = issues.filter((issue) => issue.severity === 'ERROR');
  if (errors.length > 0) {
    throw new DomainError(
      'VALIDATION_ERROR',
      errors.map((issue) => issueFieldError(request.patchSet, issue)),
    );
  }

  const bytes = Buffer.from(canonicalJson(request.patchSet), 'utf8');
  return writeVersion(deps, {
    projectId,
    scenario,
    parent,
    expectedHeadVersionId: request.expectedHeadVersionId,
    demandRevisionId: request.demandRevisionId,
    patchSetBytes: bytes,
    operationCount: request.patchSet.operations.length,
    createdBy: { kind: 'USER', userId: input.sub },
    ...(input.reserved === undefined ? {} : { reserved: input.reserved }),
    ...(input.saveReserved === undefined ? {} : { saveReserved: input.saveReserved }),
  });
}

// --- reads ------------------------------------------------------------------

export interface Page<T> {
  readonly items: T[];
  readonly nextCursor: string | null;
}

export interface ListInput {
  readonly sub: string;
  readonly projectId: string;
  readonly limit: number;
  readonly cursor?: string | undefined;
}

/** 17.3: scenarios of a project in `scenarioId` (creation) order. */
export async function listProjectScenarios(db: Db, input: ListInput): Promise<Page<Scenario>> {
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
              SK: new RegExp(`^SCENARIO#${SCN}$`),
            },
          }),
        );
  const page = await listScenarios(db, input.projectId, {
    limit: input.limit,
    forward: true,
    ...(startKey === undefined ? {} : { startKey }),
  });
  return {
    items: page.items,
    nextCursor: nextCursorOf(page.lastKey, { sub: input.sub, partition }),
  };
}

/** 6.9, 6.10: a scenario of another project is `NOT_FOUND`. */
export async function getScenario(
  db: Db,
  projectId: string,
  scenarioId: string,
): Promise<Scenario> {
  return readScenario(db, projectId, scenarioId);
}

/** 11.4, 17.4: versions in ascending `versionId` order. */
export async function listScenarioVersionsPage(
  db: Db,
  input: ListInput & { readonly scenarioId: string },
): Promise<Page<ScenarioVersion>> {
  await readScenario(db, input.projectId, input.scenarioId);
  const partition = scenarioPk(input.scenarioId);
  const startKey =
    input.cursor === undefined
      ? undefined
      : asStartKey(
          decodeCursor(input.cursor, {
            sub: input.sub,
            partition,
            lastKeyPatterns: {
              PK: new RegExp(`^SCENARIO#${SCN}$`),
              SK: new RegExp(`^VERSION#${VER}$`),
            },
          }),
        );
  const page = await listScenarioVersions(db, input.scenarioId, {
    limit: input.limit,
    forward: true,
    ...(startKey === undefined ? {} : { startKey }),
  });
  return {
    items: page.items,
    nextCursor: nextCursorOf(page.lastKey, { sub: input.sub, partition }),
  };
}

export async function getScenarioVersion(
  db: Db,
  projectId: string,
  scenarioId: string,
  versionId: string,
): Promise<ScenarioVersion> {
  await readScenario(db, projectId, scenarioId);
  const version = await readVersion(db, scenarioId, versionId);
  if (version === null || version.projectId !== projectId) throw new DomainError('NOT_FOUND');
  return version;
}

// --- demand switch (GP-6, Requirement 27.15 to 27.19) -----------------------

export interface DemandSwitchInput extends ReservationHooks {
  readonly projectId: string;
  readonly scenarioId: string;
  /** The parent version: the path `versionId`. */
  readonly versionId: string;
  readonly sub: string;
  readonly request: DemandSwitchRequest;
}

/**
 * A new version whose parent is `versionId`, with the parent's `interventions.json`
 * bytes unchanged, the requested demand revision and a recorded `demandSwitch`.
 * Written only through `writeVersion` (27.14, 27.15).
 */
export async function demandSwitch(
  deps: VersionDeps,
  input: DemandSwitchInput,
): Promise<ScenarioVersion> {
  const { db, blob, clock } = deps;
  const { projectId, request } = input;
  const scenario = await readScenario(db, projectId, input.scenarioId);
  const parent = await readVersion(db, scenario.scenarioId, input.versionId);
  if (parent === null) throw new DomainError('NOT_FOUND');

  // 27.16
  if (request.demandRevisionId === parent.demandRevisionId) {
    throw new DomainError('VALIDATION_ERROR', [
      fieldError('/demandRevisionId', 'DEMAND_REVISION_UNCHANGED'),
    ]);
  }
  // 27.17
  await resolveDemand(db, projectId, request.demandRevisionId, scenario.networkRevisionId);

  // 27.15: the parent's bytes, passed through unchanged.
  const stored = await blob.get(parent.interventionsS3Key);
  if (stored === null || checksumOf(stored.bytes) !== parent.interventionsChecksum) {
    throw new DomainError('INTERNAL_ERROR');
  }
  const record = parseContract('DemandSwitch', {
    fromDemandRevisionId: parent.demandRevisionId,
    toDemandRevisionId: request.demandRevisionId,
    selectedBy: input.sub,
    selectedAt: clock.now().toISOString(),
  });
  if (!record.ok) throw new DomainError('INTERNAL_ERROR');

  return writeVersion(deps, {
    projectId,
    scenario,
    parent,
    expectedHeadVersionId: request.expectedHeadVersionId,
    demandRevisionId: request.demandRevisionId,
    patchSetBytes: stored.bytes,
    operationCount: parent.operationCount,
    createdBy: { kind: 'USER', userId: input.sub },
    demandSwitch: record.value,
    ...(input.reserved === undefined ? {} : { reserved: input.reserved }),
    ...(input.saveReserved === undefined ? {} : { saveReserved: input.saveReserved }),
  });
}

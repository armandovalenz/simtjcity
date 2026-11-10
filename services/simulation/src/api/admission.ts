// Admission_Checker (Requirements 7.1 to 7.4, 7.7). `decideAdmission` is pure and returns the
// outcome of the first failing rule in the documented order. The concurrency and daily
// limits (7.5, 7.6, 7.8) are not decided here: the conditions of the `POST /runs`
// transaction enforce them atomically. `readAdmissionFacts` does the reads of the design.
import {
  DemandPointerSchema,
  MAX_RUN_DURATION_SECONDS,
  MIN_RUN_DURATION_SECONDS,
  NetworkRevisionManifestSchema,
  DemandRevisionManifestSchema,
  ScenarioSchema,
  ScenarioVersionSchema,
  StudyAreaSchema,
  demandManifestKey,
  networkManifestKey,
  sha256Hex,
  type DemandPointer,
  type DemandRevisionManifest,
  type ErrorCode,
  type FieldError,
  type NetworkRevisionManifest,
  type Scenario,
  type ScenarioVersion,
  type StudyArea,
} from '@simtj/contracts';
import { geodesicAreaKm2 } from '@simtj/geospatial';
import { SimulationError, type MessageKey } from '../errors/safe-error.js';
import type { Db, DbItem } from '../ports/db.js';
import type { ObjectStore } from '../ports/object-store.js';
import type { Limits } from './limits.js';

export interface AdmissionRequest {
  readonly projectId: string;
  readonly scenarioId: string;
  readonly scenarioVersionId: string;
}

/** A version as read; `status` is widened so a stored defect is representable and refused. */
export type VersionFact = Omit<ScenarioVersion, 'status'> & { readonly status: string };

export interface AdmissionFacts {
  readonly request: AdmissionRequest;
  readonly project: { readonly exists: boolean };
  readonly scenario: Scenario | null;
  readonly version: VersionFact | null;
  readonly studyArea: StudyArea | null;
  readonly demand: { readonly ready: boolean; readonly manifest: DemandRevisionManifest | null };
  readonly durationSeconds: number;
  readonly limits: Limits;
}

export type AdmissionDecision =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly status: 400 | 404 | 409;
      readonly code: ErrorCode;
      readonly messageKey: MessageKey;
      readonly path?: string;
      readonly statusName?: string;
    };

const reject = (
  status: 400 | 404 | 409,
  code: ErrorCode,
  messageKey: MessageKey,
  extra: { path?: string; statusName?: string } = {},
): AdmissionDecision => ({ ok: false, status, code, messageKey, ...extra });

/** Pure; the order is the order of Property 29. */
export function decideAdmission(f: AdmissionFacts): AdmissionDecision {
  const { request, scenario, version, studyArea } = f;
  // 1. Scenario, version and study area exist in this project and belong together.
  if (
    !f.project.exists ||
    scenario === null ||
    version === null ||
    studyArea === null ||
    scenario.projectId !== request.projectId ||
    scenario.scenarioId !== request.scenarioId ||
    version.projectId !== request.projectId ||
    version.scenarioId !== request.scenarioId ||
    version.versionId !== request.scenarioVersionId ||
    scenario.areaId !== studyArea.areaId
  ) {
    return reject(404, 'NOT_FOUND', 'NOT_FOUND');
  }
  // 2. The version is READY (the contract has one value; a stored defect is still refused).
  if (version.status !== 'READY') {
    return reject(409, 'VALIDATION_ERROR', 'VERSION_NOT_READY', { statusName: version.status });
  }
  // 3. The demand revision is READY and built for the version's network revision.
  if (
    !f.demand.ready ||
    f.demand.manifest === null ||
    f.demand.manifest.networkRevisionId !== version.networkRevisionId ||
    f.demand.manifest.demandRevisionId !== version.demandRevisionId
  ) {
    return reject(409, 'NETWORK_REVISION_MISMATCH', 'NETWORK_REVISION_MISMATCH');
  }
  // 4. The duration is inside [MIN, min(MAX, maxRunDurationSeconds)].
  const maxDuration = Math.min(MAX_RUN_DURATION_SECONDS, f.limits.maxRunDurationSeconds);
  if (f.durationSeconds < MIN_RUN_DURATION_SECONDS || f.durationSeconds > maxDuration) {
    return reject(400, 'VALIDATION_ERROR', 'DURATION_OUT_OF_RANGE', { path: '/durationSeconds' });
  }
  // 5. The study area is within the size limit.
  if (geodesicAreaKm2(studyArea.boundary) > f.limits.maxStudyAreaKm2) {
    return reject(409, 'VALIDATION_ERROR', 'STUDY_AREA_TOO_LARGE', { path: '/scenarioId' });
  }
  return { ok: true };
}

/** The thrown form of a rejected decision. */
export function admissionError(
  decision: Extract<AdmissionDecision, { ok: false }>,
): SimulationError {
  const tooLarge = decision.messageKey === 'STUDY_AREA_TOO_LARGE';
  const fieldErrors: FieldError[] | undefined =
    decision.path === undefined
      ? undefined
      : [
          {
            path: decision.path,
            code: tooLarge ? 'AREA_TOO_LARGE' : 'OUT_OF_RANGE',
            message: tooLarge
              ? 'The study area is too large for a run.'
              : 'The duration is outside the allowed range.',
          },
        ];
  return new SimulationError(decision.code, decision.messageKey, fieldErrors, {
    http: decision.status,
    ...(decision.statusName === undefined ? {} : { status: decision.statusName }),
  });
}

// --- reads ----------------------------------------------------------------------------------

const INDEX_ATTRIBUTES = ['PK', 'SK', 'GSI1PK', 'GSI1SK', 'ProjectItemsPK'] as const;

/** Strips the table's own attributes from a stored item. */
export function contractBody(item: DbItem): Record<string, unknown> {
  const body: Record<string, unknown> = { ...item };
  for (const name of INDEX_ATTRIBUTES) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete body[name];
  }
  return body;
}

/** A stored document that fails its contract is a server defect: 500, no content in the text. */
export class StoredContractError extends Error {
  override readonly name = 'StoredContractError';
  constructor(readonly contract: string) {
    super('stored data does not match its contract');
  }
}

function parseStored<T>(
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
  contract: string,
  item: DbItem,
): T {
  const parsed = schema.safeParse(contractBody(item));
  if (!parsed.success) throw new StoredContractError(contract);
  return parsed.data;
}

export interface AdmissionReads {
  readonly scenario: Scenario | null;
  readonly version: ScenarioVersion | null;
  readonly studyArea: StudyArea | null;
  readonly demandPointer: DemandPointer | null;
  readonly demand: { readonly ready: boolean; readonly manifest: DemandRevisionManifest | null };
  /** The network manifest and the SHA-256 of the bytes read (null when it is not readable). */
  readonly network: {
    readonly manifest: NetworkRevisionManifest;
    readonly s3Key: string;
    /** `sha256:<hex>` of the bytes read. */
    readonly checksum: string;
  } | null;
  readonly demandSource: { readonly s3Key: string; readonly checksum: string } | null;
}

/**
 * The reads of the design: version, scenario, area, demand pointer, then the demand and
 * network manifests with their checksums compared to the pointers. A manifest whose bytes do
 * not match the recorded checksum is a defect (500), not an admission outcome.
 */
export async function readAdmissionReads(
  deps: { db: Db; objects: ObjectStore },
  request: AdmissionRequest,
): Promise<AdmissionReads> {
  const { db, objects } = deps;
  const [scenarioItem, versionItem] = await Promise.all([
    db.getItem(
      { PK: `PROJECT#${request.projectId}`, SK: `SCENARIO#${request.scenarioId}` },
      { consistent: true },
    ),
    db.getItem(
      { PK: `SCENARIO#${request.scenarioId}`, SK: `VERSION#${request.scenarioVersionId}` },
      { consistent: true },
    ),
  ]);
  const scenario =
    scenarioItem === undefined ? null : parseStored(ScenarioSchema, 'Scenario', scenarioItem);
  const version =
    versionItem === undefined
      ? null
      : parseStored(ScenarioVersionSchema, 'ScenarioVersion', versionItem);
  const empty = { ready: false, manifest: null } as const;
  if (scenario === null || version === null) {
    return {
      scenario,
      version,
      studyArea: null,
      demandPointer: null,
      demand: empty,
      network: null,
      demandSource: null,
    };
  }
  const [areaItem, pointerItem] = await Promise.all([
    db.getItem(
      { PK: `PROJECT#${request.projectId}`, SK: `AREA#${scenario.areaId}` },
      { consistent: true },
    ),
    db.getItem(
      { PK: `PROJECT#${request.projectId}`, SK: `DEMAND#${version.demandRevisionId}` },
      { consistent: true },
    ),
  ]);
  const studyArea =
    areaItem === undefined ? null : parseStored(StudyAreaSchema, 'StudyArea', areaItem);
  const demandPointer =
    pointerItem === undefined
      ? null
      : parseStored(DemandPointerSchema, 'DemandPointer', pointerItem);
  let demand: AdmissionReads['demand'] = empty;
  let demandSource: AdmissionReads['demandSource'] = null;
  if (demandPointer?.status === 'READY' && demandPointer.manifestChecksum !== undefined) {
    const key = demandManifestKey({
      projectId: request.projectId,
      demandRevisionId: version.demandRevisionId,
    });
    const bytes = await objects.get(key);
    if (bytes !== undefined) {
      const checksum = `sha256:${sha256Hex(bytes)}`;
      if (checksum !== demandPointer.manifestChecksum) {
        throw new StoredContractError('DemandRevisionManifest');
      }
      const manifest = parseJsonDocument(
        DemandRevisionManifestSchema,
        'DemandRevisionManifest',
        bytes,
      );
      demand = { ready: true, manifest };
      demandSource = { s3Key: key, checksum };
    }
  }
  let network: AdmissionReads['network'] = null;
  const networkKey = networkManifestKey({
    projectId: request.projectId,
    areaId: scenario.areaId,
    networkRevisionId: version.networkRevisionId,
  });
  const networkBytes = await objects.get(networkKey);
  if (networkBytes !== undefined) {
    network = {
      manifest: parseJsonDocument(
        NetworkRevisionManifestSchema,
        'NetworkRevisionManifest',
        networkBytes,
      ),
      s3Key: networkKey,
      checksum: `sha256:${sha256Hex(networkBytes)}`,
    };
  }
  return { scenario, version, studyArea, demandPointer, demand, network, demandSource };
}

export function parseJsonDocument<T>(
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
  contract: string,
  bytes: Uint8Array,
): T {
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new StoredContractError(contract);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new StoredContractError(contract);
  return parsed.data;
}

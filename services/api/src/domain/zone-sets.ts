// Zone sets (Requirement 26; design "Zone sets"). Pure domain code over the ports.
//
// `createZoneSet` writes three immutable objects (zones.geojson, zones.taz.xml,
// manifest.json) and only then the Zone_Set_Pointer, so a failure in between
// leaves unreferenced objects for the Orphan_Sweeper and never a half-visible
// zone set (26.21, 26.22).
import {
  CURRENT_SCHEMA_VERSION,
  FIELD_ERROR_MESSAGES,
  ID_PATTERNS,
  SYSTEM_ACTOR_ID,
  canonicalJson,
  networkFeatureIndexKey,
  networkIdIndexKey,
  parseContract,
  sha256Hex,
  zoneSetGeojsonKey,
  zoneSetManifestKey,
  zoneSetTazKey,
  type CreateZoneSetRequest,
  type FieldError,
  type ZoneSet,
  type ZoneSetManifest,
  type ZoneSetPointer,
  type StudyArea,
} from '@simtj/contracts';
import { validateZones, writeTaz } from '@simtj/geospatial';
import { decodeCursor } from '../http/cursor.js';
import { DomainError, ERROR_MESSAGE_TEMPLATES } from '../http/errors.js';
import { asStartKey, nextCursorOf } from '../http/paging.js';
import type { ReservedIds } from '../idempotency/gate.js';
import { describeFailure } from '../log/failure.js';
import { KeyExists, type Blob } from '../ports/blob.js';
import { ConditionFailed, type Db } from '../ports/db.js';
import type { Clock, Ids } from '../ports/services.js';
import {
  fromItem,
  studyAreaKey,
  zoneSetPointerKey,
  zoneSetPointerToItem,
  zoneSetsByAreaPartition,
} from '../store/items.js';
import { listZoneSetPointers } from '../store/queries.js';
import type { Page } from './versions.js';

/** A-28: a Gateway_Edge may lie this far from the study area box ring. */
export const GATEWAY_TOLERANCE_METERS = 15;

const bare = (pattern: RegExp): string => pattern.source.slice(1, -1);
const PRJ = bare(ID_PATTERNS.prj);
const AREA = bare(ID_PATTERNS.area);
const ZONES = bare(ID_PATTERNS.zones);
const GEOJSON_TYPE = 'application/geo+json';
const XML_TYPE = 'application/xml';
const JSON_TYPE = 'application/json';
const TS = '[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z';

export interface ZoneSetDeps {
  readonly db: Db;
  readonly blob: Blob;
  readonly clock: Clock;
  readonly ids: Ids;
}

export interface CreateZoneSetInput {
  readonly projectId: string;
  readonly areaId: string;
  readonly sub: string;
  readonly request: CreateZoneSetRequest;
  readonly reserved?: ReservedIds;
  readonly saveReserved?: (reserved: Record<string, string>) => Promise<boolean>;
  /**
   * Set only by the Default_Demand_Job (30.8): the zone set is written with `origin` `DEFAULT` and
   * the system actor as `createdBy`, and `sub` is ignored. No route sets it.
   */
  readonly defaultOrigin?: { readonly assumptionsVersion: string };
}

const checksumOf = (bytes: Uint8Array): `sha256:${string}` => `sha256:${sha256Hex(bytes)}`;
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

function parseJsonOrUndefined(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

async function readJson(blob: Blob, key: string): Promise<unknown> {
  const object = await blob.get(key);
  return object === null ? undefined : parseJsonOrUndefined(object.bytes);
}

function zoneFieldError(path: string, code: FieldError['code'], message?: string): FieldError {
  const fallback = (FIELD_ERROR_MESSAGES as Readonly<Record<string, string>>)[code];
  return { path, code, message: message ?? fallback ?? 'This value is not valid.' };
}

/**
 * `putImmutable`; a retry that finds an identical object of its own earlier
 * attempt carries on, anything else is a server-side inconsistency.
 */
async function writeObject(
  blob: Blob,
  key: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<void> {
  try {
    await blob.putImmutable(key, bytes, contentType);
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
  if (existing === null || checksumOf(existing.bytes) !== checksumOf(bytes)) {
    throw new DomainError('INTERNAL_ERROR');
  }
}

/** Steps 1 to 7 of the design; returns the stored pointer for a 201. */
export async function createZoneSet(
  deps: ZoneSetDeps,
  input: CreateZoneSetInput,
): Promise<ZoneSetPointer> {
  const { db, blob, clock } = deps;
  const { projectId, areaId, request } = input;
  const createdBy = input.defaultOrigin === undefined ? input.sub : SYSTEM_ACTOR_ID;
  const originFields =
    input.defaultOrigin === undefined
      ? {}
      : { origin: 'DEFAULT', assumptionsVersion: input.defaultOrigin.assumptionsVersion };

  // 1. The area is READY (26.4).
  const areaItem = await db.get(studyAreaKey(projectId, areaId), { consistent: true });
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

  // 2. The parent pointer belongs to the same study area (26.20).
  const parentId = request.parentZoneSetRevisionId;
  if (parentId !== null) {
    const parentItem = await db.get(zoneSetPointerKey(projectId, parentId), { consistent: true });
    const parent = parentItem === null ? null : fromItem('ZoneSetPointer', parentItem);
    if (parent === null || parent.areaId !== areaId) {
      throw new DomainError('VALIDATION_ERROR', [
        zoneFieldError(
          '/parentZoneSetRevisionId',
          'UNKNOWN_REFERENCE',
          'The parent zone set does not exist for this study area.',
        ),
      ]);
    }
  }

  // 3. The network indexes of the area's network revision.
  const revision = { projectId, areaId, networkRevisionId };
  const idIndex = parseContract(
    'NetworkIdIndex',
    await readJson(blob, networkIdIndexKey(revision)),
  );
  const featureIndex = parseContract(
    'FeatureIndex',
    await readJson(blob, networkFeatureIndexKey(revision)),
  );
  if (!idIndex.ok || !featureIndex.ok) throw new DomainError('INTERNAL_ERROR');

  // 4. Zone_Validator: every failure, as field errors (26.5 to 26.17).
  const validated = validateZones({
    zones: request.zones,
    studyArea: area.boundary,
    networkIdIndex: idIndex.value,
    featureIndex: featureIndex.value,
    gatewayToleranceMeters: GATEWAY_TOLERANCE_METERS,
  });
  if (!validated.ok) {
    throw new DomainError(
      'VALIDATION_ERROR',
      validated.failures.map((failure) =>
        zoneFieldError(
          failure.path,
          failure.code,
          failure.edgeId === undefined
            ? undefined
            : `${(FIELD_ERROR_MESSAGES as Readonly<Record<string, string>>)[failure.code] ?? 'This value is not valid.'} (${failure.edgeId})`,
        ),
      ),
    );
  }

  // 5. Reserve the ID (12.6), then build the three documents.
  const zoneSetRevisionId = input.reserved?.['zoneSetRevisionId'] ?? deps.ids.next('zones');
  const reserved = input.reserved?.['zoneSetRevisionId'] !== undefined;
  if (!reserved && input.saveReserved !== undefined) {
    if (!(await input.saveReserved({ zoneSetRevisionId }))) {
      throw new DomainError('SERVICE_UNAVAILABLE');
    }
  }
  const zoneSetParsed = parseContract('ZoneSet', {
    schemaVersion: CURRENT_SCHEMA_VERSION.ZoneSet,
    zoneSetRevisionId,
    networkRevisionId,
    type: 'FeatureCollection',
    features: validated.zones.map((zone) => ({
      type: 'Feature',
      geometry: zone.geometry,
      properties: {
        zoneId: zone.zoneId,
        name: zone.name,
        kind: zone.kind,
        gatewayEdgeIds: zone.gatewayEdgeIds,
        sourceEdgeIds: zone.sourceEdgeIds,
        sinkEdgeIds: zone.sinkEdgeIds,
      },
    })),
  });
  if (!zoneSetParsed.ok) throw new DomainError('INTERNAL_ERROR');
  const zoneSet: ZoneSet = zoneSetParsed.value;
  const geojsonBytes = encode(`${canonicalJson(zoneSet)}\n`);
  const tazBytes = encode(writeTaz(validated.zones));

  const args = { projectId, areaId, zoneSetRevisionId };
  const geojsonKey = zoneSetGeojsonKey(args);
  const tazKey = zoneSetTazKey(args);
  const manifestKey = zoneSetManifestKey(args);
  const geojsonChecksum = checksumOf(geojsonBytes);
  const tazChecksum = checksumOf(tazBytes);

  // A retry reuses the manifest of its own earlier attempt, so `createdAt` is stable.
  const matchesArtifacts = (candidate: ZoneSetManifest): boolean =>
    candidate.artifacts.some((a) => a.role === 'zonesGeojson' && a.checksum === geojsonChecksum) &&
    candidate.artifacts.some((a) => a.role === 'zonesTaz' && a.checksum === tazChecksum);
  let manifest: ZoneSetManifest | undefined;
  // True when the earlier-manifest read was denied. Without `s3:ListBucket`, S3 answers 403
  // instead of 404 for a key that does not exist yet, so the read cannot tell "absent" from
  // "forbidden". Only that one denial is tolerated; the manifest upload below then settles it.
  let earlierUnreadable = false;
  if (reserved) {
    let earlierJson: unknown;
    try {
      earlierJson = await readJson(blob, manifestKey);
    } catch (error) {
      if (describeFailure(error).failureCategory !== 'DEPENDENCY_ACCESS_DENIED') throw error;
      earlierUnreadable = true;
    }
    const earlier = parseContract('ZoneSetManifest', earlierJson);
    if (earlier.ok && matchesArtifacts(earlier.value)) manifest = earlier.value;
  }
  if (manifest === undefined) {
    const manifestParsed = parseContract('ZoneSetManifest', {
      schemaVersion: CURRENT_SCHEMA_VERSION.ZoneSetManifest,
      zoneSetRevisionId,
      parentZoneSetRevisionId: parentId,
      networkRevisionId,
      areaId,
      zoneCount: validated.zones.length,
      gatewayToleranceMeters: GATEWAY_TOLERANCE_METERS,
      artifacts: [
        {
          role: 'zonesGeojson',
          s3Key: geojsonKey,
          checksum: geojsonChecksum,
          bytes: geojsonBytes.length,
        },
        { role: 'zonesTaz', s3Key: tazKey, checksum: tazChecksum, bytes: tazBytes.length },
      ],
      createdBy,
      createdAt: clock.now().toISOString(),
      ...originFields,
    });
    if (!manifestParsed.ok) throw new DomainError('INTERNAL_ERROR');
    manifest = manifestParsed.value;
  }
  let manifestBytes = encode(`${canonicalJson(manifest)}\n`);

  // 6. Three immutable uploads, in order (26.21).
  await writeObject(blob, geojsonKey, geojsonBytes, GEOJSON_TYPE);
  await writeObject(blob, tazKey, tazBytes, XML_TYPE);
  if (earlierUnreadable) {
    // The earlier attempt may have written its manifest (a crash before the pointer). A 412 on the
    // conditional put proves it exists and reading an existing key is allowed, so adopt it when it
    // describes exactly these artifacts; anything else is an inconsistency.
    try {
      await blob.putImmutable(manifestKey, manifestBytes, JSON_TYPE);
    } catch (error) {
      if (!(error instanceof KeyExists)) throw new DomainError('SERVICE_UNAVAILABLE');
      let stored: Awaited<ReturnType<Blob['get']>>;
      try {
        stored = await blob.get(manifestKey);
      } catch {
        throw new DomainError('SERVICE_UNAVAILABLE');
      }
      const adopted = parseContract(
        'ZoneSetManifest',
        stored === null ? undefined : parseJsonOrUndefined(stored.bytes),
      );
      if (stored === null || !adopted.ok || !matchesArtifacts(adopted.value)) {
        throw new DomainError('INTERNAL_ERROR');
      }
      manifest = adopted.value;
      manifestBytes = stored.bytes;
    }
  } else {
    await writeObject(blob, manifestKey, manifestBytes, JSON_TYPE);
  }

  // 7. The pointer, under attribute_not_exists (26.22).
  const pointerParsed = parseContract('ZoneSetPointer', {
    schemaVersion: CURRENT_SCHEMA_VERSION.ZoneSetPointer,
    projectId,
    areaId,
    zoneSetRevisionId,
    parentZoneSetRevisionId: parentId,
    networkRevisionId,
    manifestS3Key: manifestKey,
    manifestChecksum: checksumOf(manifestBytes),
    status: 'READY',
    createdBy,
    createdAt: manifest.createdAt,
    ...originFields,
  });
  if (!pointerParsed.ok) throw new DomainError('INTERNAL_ERROR');
  const pointer = pointerParsed.value;
  try {
    await db.put(zoneSetPointerToItem(pointer), { kind: 'attributeNotExists', attribute: 'PK' });
  } catch (error) {
    if (!(error instanceof ConditionFailed)) throw error;
    // A retry that reserved this ID finds the pointer its own earlier attempt wrote (26.25).
    const stored = await db.get(zoneSetPointerKey(projectId, zoneSetRevisionId), {
      consistent: true,
    });
    if (reserved && stored !== null) {
      const existing = fromItem('ZoneSetPointer', stored);
      if (
        existing.manifestChecksum === pointer.manifestChecksum &&
        existing.createdBy === createdBy
      ) {
        return existing;
      }
    }
    throw new DomainError('SERVICE_UNAVAILABLE');
  }
  return pointer;
}

export interface ListZoneSetsInput {
  readonly sub: string;
  readonly projectId: string;
  readonly areaId: string;
  readonly limit: number;
  readonly cursor?: string | undefined;
}

/** 26.27: pointers of one study area, newest first, from `GSI1`. */
export async function listZoneSets(
  db: Db,
  input: ListZoneSetsInput,
): Promise<Page<ZoneSetPointer>> {
  const areaItem = await db.get(studyAreaKey(input.projectId, input.areaId), { consistent: true });
  if (areaItem === null) throw new DomainError('NOT_FOUND');
  const partition = zoneSetsByAreaPartition(input.areaId);
  const startKey =
    input.cursor === undefined
      ? undefined
      : asStartKey(
          decodeCursor(input.cursor, {
            sub: input.sub,
            partition,
            lastKeyPatterns: {
              PK: new RegExp(`^PROJECT#${PRJ}$`),
              SK: new RegExp(`^ZONESET#${ZONES}$`),
              GSI1PK: new RegExp(`^AREA#${AREA}#ZONESETS$`),
              GSI1SK: new RegExp(`^${TS}#${ZONES}$`),
            },
          }),
        );
  const page = await listZoneSetPointers(db, input.areaId, {
    limit: input.limit,
    forward: false,
    ...(startKey === undefined ? {} : { startKey }),
  });
  return {
    items: page.items,
    nextCursor: nextCursorOf(page.lastKey, { sub: input.sub, partition }),
  };
}

export interface ZoneSetDetail {
  readonly pointer: ZoneSetPointer;
  readonly manifest: ZoneSetManifest;
}

/** 26.28: the pointer and the parsed manifest. A pointer of another area is `NOT_FOUND`. */
export async function getZoneSet(
  deps: Pick<ZoneSetDeps, 'db' | 'blob'>,
  projectId: string,
  areaId: string,
  zoneSetRevisionId: string,
): Promise<ZoneSetDetail> {
  const item = await deps.db.get(zoneSetPointerKey(projectId, zoneSetRevisionId), {
    consistent: true,
  });
  if (item === null) throw new DomainError('NOT_FOUND');
  const pointer = fromItem('ZoneSetPointer', item);
  if (pointer.areaId !== areaId) throw new DomainError('NOT_FOUND');
  const parsed = parseContract('ZoneSetManifest', await readJson(deps.blob, pointer.manifestS3Key));
  if (!parsed.ok) throw new DomainError('INTERNAL_ERROR');
  return { pointer, manifest: parsed.value };
}

// Artifact access (Requirement 15; design "Artifact access"). Pure domain code
// over the ports: the key is built only by Key_Builder functions from validated
// path IDs and a role from a fixed allowlist, then the parent pointer is read,
// the object is checked with `head`, and a 900 s presigned GET is issued.
// A presigned URL is never logged (18.5).
import {
  FIELD_ERROR_MESSAGES,
  TRANSIT_CATALOG_VERSION_PATTERN,
  demandManifestKey,
  demandOdInputsKey,
  networkBoundaryKey,
  networkConversionSettingsKey,
  networkFeatureIndexKey,
  networkGeometryKey,
  networkIdIndexKey,
  networkIdMappingKey,
  networkManifestKey,
  networkNetXmlKey,
  networkRoadsKey,
  networkSidewalksKey,
  networkSourceOsmKey,
  scenarioInterventionsKey,
  transitCatalogRoutesDisplayKey,
  transitCatalogTerminalsDisplayKey,
  zoneSetGeojsonKey,
  zoneSetTazKey,
  type FieldError,
  type PresignedArtifact,
} from '@simtj/contracts';
import { DomainError } from '../http/errors.js';
import type { Blob } from '../ports/blob.js';
import type { Db } from '../ports/db.js';
import type { Clock } from '../ports/services.js';
import {
  projectPk,
  scenarioKey,
  scenarioVersionKey,
  studyAreaKey,
  zoneSetPointerKey,
} from '../store/items.js';

export const ARTIFACT_URL_EXPIRY_SECONDS = 900 as const;

export type ArtifactKind = 'network' | 'zoneSet' | 'demand' | 'scenarioVersion';

export type NetworkArtifactRole =
  | 'boundary'
  | 'sourceOsm'
  | 'roads'
  | 'network'
  | 'conversionSettings'
  | 'idMapping'
  | 'networkIdIndex'
  | 'featureIndex'
  | 'networkGeometry'
  | 'sidewalks'
  | 'manifest';

/** The fixed role allowlist of each artifact family (15.1, 15.8). */
export const ARTIFACT_ROLES: Readonly<Record<ArtifactKind, readonly string[]>> = Object.freeze({
  network: Object.freeze([
    'boundary',
    'sourceOsm',
    'roads',
    'network',
    'conversionSettings',
    'idMapping',
    'networkIdIndex',
    'featureIndex',
    'networkGeometry',
    'sidewalks',
    'manifest',
  ]),
  zoneSet: Object.freeze(['zonesGeojson', 'zonesTaz']),
  demand: Object.freeze(['odInputs', 'manifest']),
  scenarioVersion: Object.freeze(['interventions']),
});

type Ids = Record<string, string>;
type KeyFn = (ids: Ids) => string;

/** Role to Key_Builder function. The only place an artifact key is produced. */
const KEY_BUILDERS: Readonly<Record<ArtifactKind, Readonly<Record<string, KeyFn>>>> = Object.freeze(
  {
    network: Object.freeze({
      boundary: (i: Ids) => networkBoundaryKey(i as never),
      sourceOsm: (i: Ids) => networkSourceOsmKey(i as never),
      roads: (i: Ids) => networkRoadsKey(i as never),
      network: (i: Ids) => networkNetXmlKey(i as never),
      conversionSettings: (i: Ids) => networkConversionSettingsKey(i as never),
      idMapping: (i: Ids) => networkIdMappingKey(i as never),
      networkIdIndex: (i: Ids) => networkIdIndexKey(i as never),
      featureIndex: (i: Ids) => networkFeatureIndexKey(i as never),
      networkGeometry: (i: Ids) => networkGeometryKey(i as never),
      sidewalks: (i: Ids) => networkSidewalksKey(i as never),
      manifest: (i: Ids) => networkManifestKey(i as never),
    }),
    zoneSet: Object.freeze({
      zonesGeojson: (i: Ids) => zoneSetGeojsonKey(i as never),
      zonesTaz: (i: Ids) => zoneSetTazKey(i as never),
    }),
    demand: Object.freeze({
      odInputs: (i: Ids) => demandOdInputsKey(i as never),
      manifest: (i: Ids) => demandManifestKey(i as never),
    }),
    scenarioVersion: Object.freeze({
      interventions: (i: Ids) => scenarioInterventionsKey(i as never),
    }),
  },
);

/** The path IDs each kind needs, by Key_Builder argument name. */
const KIND_ID_PARAMS: Readonly<Record<ArtifactKind, readonly string[]>> = Object.freeze({
  network: ['projectId', 'areaId', 'networkRevisionId'],
  zoneSet: ['projectId', 'areaId', 'zoneSetRevisionId'],
  demand: ['projectId', 'demandRevisionId'],
  scenarioVersion: ['projectId', 'scenarioId', 'scenarioVersionId'],
});

export type ResolvedArtifactKey =
  | { readonly ok: true; readonly key: string }
  | { readonly ok: false; readonly code: 'VALIDATION_ERROR'; readonly path: string };

const isKind = (kind: string): kind is ArtifactKind =>
  Object.prototype.hasOwnProperty.call(ARTIFACT_ROLES, kind);

/**
 * Builds the S3 key with Key_Builder functions only (15.1). A raw key, `..`, an
 * unknown role, an unknown kind or a malformed ID gives `VALIDATION_ERROR` before
 * any read (15.4); `path` names the offending request field.
 */
export function resolveArtifactKey(
  kind: string,
  pathIds: Readonly<Record<string, string>>,
  role: string,
): ResolvedArtifactKey {
  const invalid = (path: string): ResolvedArtifactKey => ({
    ok: false,
    code: 'VALIDATION_ERROR',
    path,
  });
  if (!isKind(kind)) return invalid('/kind');
  if (typeof role !== 'string' || !ARTIFACT_ROLES[kind].includes(role))
    return invalid('/path/role');
  const ids: Record<string, string> = {};
  for (const param of KIND_ID_PARAMS[kind]) {
    const value = Object.prototype.hasOwnProperty.call(pathIds, param) ? pathIds[param] : undefined;
    if (typeof value !== 'string') return invalid(`/path/${param}`);
    ids[param] = value;
  }
  const build = KEY_BUILDERS[kind][role];
  if (build === undefined) return invalid('/path/role');
  try {
    return { ok: true, key: build(ids) };
  } catch (error) {
    // KeyBuilderError names the offending argument and never its value.
    const argument = (error as { argument?: unknown }).argument;
    return invalid(typeof argument === 'string' ? `/path/${argument}` : '/path');
  }
}

export interface ArtifactDeps {
  readonly db: Db;
  readonly blob: Blob;
  readonly clock: Clock;
}

/** Field errors of a failed `resolveArtifactKey`. */
export function artifactValidationError(path: string): DomainError {
  const fieldError: FieldError = {
    path,
    code: 'INVALID_FORMAT',
    message: FIELD_ERROR_MESSAGES.INVALID_FORMAT,
  };
  return new DomainError('VALIDATION_ERROR', [fieldError]);
}

/** Demand_Pointer key (GP-4): `PROJECT#<projectId>` / `DEMAND#<demandRevisionId>`. */
export const demandPointerKey = (projectId: string, demandRevisionId: string) => ({
  PK: projectPk(projectId),
  SK: `DEMAND#${demandRevisionId}`,
});

/**
 * The parent pointer must exist in the path project, otherwise 404 (15.2, 15.9).
 * The messages are identical for every kind, so a foreign ID reveals nothing.
 */
async function assertParentExists(
  db: Db,
  kind: ArtifactKind,
  ids: Readonly<Record<string, string>>,
): Promise<void> {
  const projectId = ids['projectId'] as string;
  let found = false;
  switch (kind) {
    case 'network': {
      const area = await db.get(studyAreaKey(projectId, ids['areaId'] as string), {
        consistent: true,
      });
      found =
        area !== null &&
        area['status'] === 'READY' &&
        area['networkRevisionId'] === ids['networkRevisionId'];
      break;
    }
    case 'zoneSet': {
      const pointer = await db.get(
        zoneSetPointerKey(projectId, ids['zoneSetRevisionId'] as string),
        { consistent: true },
      );
      found = pointer !== null && pointer['areaId'] === ids['areaId'];
      break;
    }
    case 'demand': {
      const pointer = await db.get(demandPointerKey(projectId, ids['demandRevisionId'] as string), {
        consistent: true,
      });
      found = pointer !== null;
      break;
    }
    case 'scenarioVersion': {
      const scenarioId = ids['scenarioId'] as string;
      const scenario = await db.get(scenarioKey(projectId, scenarioId), { consistent: true });
      if (scenario !== null) {
        const version = await db.get(
          scenarioVersionKey(scenarioId, ids['scenarioVersionId'] as string),
          { consistent: true },
        );
        found = version !== null && version['projectId'] === projectId;
      }
      break;
    }
  }
  if (!found) throw new DomainError('NOT_FOUND');
}

/**
 * Validates, checks the parent pointer, checks the object exists and presigns
 * (15.1 to 15.9). Throws `DomainError`: 400 before any read, 404 for a missing
 * pointer or object.
 */
export async function issueArtifactUrl(
  deps: ArtifactDeps,
  kind: ArtifactKind,
  pathIds: Readonly<Record<string, string>>,
  role: string,
): Promise<PresignedArtifact> {
  const resolved = resolveArtifactKey(kind, pathIds, role);
  if (!resolved.ok) throw artifactValidationError(resolved.path);
  await assertParentExists(deps.db, kind, pathIds);
  if ((await deps.blob.head(resolved.key)) === null) throw new DomainError('NOT_FOUND');
  const url = await deps.blob.presignGet(resolved.key, ARTIFACT_URL_EXPIRY_SECONDS);
  const expiresAt = new Date(
    deps.clock.now().getTime() + ARTIFACT_URL_EXPIRY_SECONDS * 1000,
  ).toISOString();
  return { role, url, expiresAt };
}

/** The fixed role allowlist of the citywide transit catalog display artifacts (DC-47). */
export const TRANSIT_CATALOG_ROLES = Object.freeze(['transitRoutes', 'transitTerminals'] as const);
export type TransitCatalogRole = (typeof TRANSIT_CATALOG_ROLES)[number];

export type ResolvedTransitCatalogKey =
  | { readonly ok: true; readonly key: string }
  | { readonly ok: false; readonly code: 'VALIDATION_ERROR' | 'SERVICE_UNAVAILABLE' };

/**
 * Pure role to key mapping for the catalog named by `catalogVersion` (the
 * `TRANSIT_CATALOG_VERSION` environment value). An unknown role is
 * `VALIDATION_ERROR`; a missing or malformed version is `SERVICE_UNAVAILABLE`,
 * so the response never reveals the configured value.
 */
export function resolveTransitCatalogKey(
  catalogVersion: string | undefined,
  role: string,
): ResolvedTransitCatalogKey {
  if (typeof role !== 'string' || !(TRANSIT_CATALOG_ROLES as readonly string[]).includes(role))
    return { ok: false, code: 'VALIDATION_ERROR' };
  if (typeof catalogVersion !== 'string' || !TRANSIT_CATALOG_VERSION_PATTERN.test(catalogVersion))
    return { ok: false, code: 'SERVICE_UNAVAILABLE' };
  const key =
    role === 'transitRoutes'
      ? transitCatalogRoutesDisplayKey({ catalogVersion })
      : transitCatalogTerminalsDisplayKey({ catalogVersion });
  return { ok: true, key };
}

/**
 * Presigns a 900 s GET of a catalog display artifact. Reads no project item.
 * Throws `DomainError`: 400 for an unknown role, 503 for a missing or invalid
 * catalog version, 404 when the object does not exist.
 */
export async function issueTransitCatalogUrl(
  deps: ArtifactDeps,
  catalogVersion: string | undefined,
  role: string,
): Promise<PresignedArtifact> {
  const resolved = resolveTransitCatalogKey(catalogVersion, role);
  if (!resolved.ok) {
    if (resolved.code === 'VALIDATION_ERROR') throw artifactValidationError('/path/role');
    throw new DomainError('SERVICE_UNAVAILABLE');
  }
  if ((await deps.blob.head(resolved.key)) === null) throw new DomainError('NOT_FOUND');
  const url = await deps.blob.presignGet(resolved.key, ARTIFACT_URL_EXPIRY_SECONDS);
  const expiresAt = new Date(
    deps.clock.now().getTime() + ARTIFACT_URL_EXPIRY_SECONDS * 1000,
  ).toISOString();
  return { role, url, expiresAt };
}

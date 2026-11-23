// Sidewalks artifact reader (sidewalk-geometry P-1; Requirements 23.5, 23.28, 23.30).
// `sidewalks.geojson` is decorative and optional: a revision built before manifest 1.1.0 has none
// (the artifact endpoint answers 404), and a document that fails validation is used for nothing.
// The caller then falls back to offset centerlines and says so. No result and no log field carries
// a URL.
import { readSidewalks, type SidewalksFailureCode } from '@simtj/geospatial';
import type { PedestrianSidewalk } from '@simtj/playback';
import type { ContractOf, SidewalksFeatureCollection } from '@simtj/contracts';
import type { ApiClient } from '../../../shared/api/api-client';
import { networkArtifact } from '../endpoints';
import type { RoadsIndex } from './roads';
type PresignedArtifact = ContractOf<'PresignedArtifact'>;
export type SidewalksFailureReason = 'API' | 'FETCH' | SidewalksFailureCode;
export type SidewalksOutcome =
  | { kind: 'ready'; lines: readonly PedestrianSidewalk[] }
  /** No sidewalk data for the revision: the role is missing (404) or the document holds no sidewalk line. */
  | { kind: 'absent'; reason: 'NOT_FOUND' | 'EMPTY'; httpStatus?: number }
  | { kind: 'failed'; reason: SidewalksFailureReason; httpStatus?: number };
export interface SidewalksRequest {
  projectId: string;
  areaId: string;
  networkRevisionId: string;
  correlationId: string;
}
/** The edge ids of the roads artifact: the host edges a sidewalk may name. */
export function roadEdgeIds(roads: RoadsIndex): string[] {
  return roads.features.flatMap((f) => (f.kind === 'edge' ? [f.id] : []));
}
/**
 * The sidewalk lines of a validated document. Only features of kind `sidewalk` with a LineString
 * qualify: a `crossing` is never turned into a path (23.30).
 */
export function sidewalksToPedestrianLines(
  collection: SidewalksFeatureCollection,
): PedestrianSidewalk[] {
  const lines: PedestrianSidewalk[] = [];
  for (const f of collection.features) {
    if (f.properties.kind !== 'sidewalk' || f.geometry.type !== 'LineString') continue;
    const source = f.properties.source;
    if (source === 'OSM_NODE') continue;
    lines.push({
      id: f.id,
      coords: f.geometry.coordinates.map((c) => [c[0], c[1]] as const),
      source,
    });
  }
  return lines;
}
/** Fetches and validates the sidewalks artifact: presigned URL through the API, then the document. */
export async function loadSidewalks(
  api: ApiClient,
  fetchFn: typeof fetch,
  r: SidewalksRequest,
  roads: RoadsIndex,
  signal?: AbortSignal,
): Promise<SidewalksOutcome> {
  const link = await api.send<undefined, PresignedArtifact>(networkArtifact, {
    params: {
      projectId: r.projectId,
      areaId: r.areaId,
      networkRevisionId: r.networkRevisionId,
      role: 'sidewalks',
    },
    correlationId: r.correlationId,
    ...(signal === undefined ? {} : { signal }),
  });
  if (!link.ok) {
    const httpStatus = link.error.status ?? undefined;
    const extra = httpStatus === undefined ? {} : { httpStatus };
    return link.error.status === 404
      ? { kind: 'absent', reason: 'NOT_FOUND', ...extra }
      : { kind: 'failed', reason: 'API', ...extra };
  }
  let body: unknown;
  try {
    const response = await fetchFn(link.data.url, {
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      ...(signal === undefined ? {} : { signal }),
    });
    if (!response.ok) return { kind: 'failed', reason: 'FETCH', httpStatus: response.status };
    body = await response.json();
  } catch {
    // The URL is never logged or returned.
    return { kind: 'failed', reason: 'FETCH' };
  }
  const read = readSidewalks(body, {
    networkRevisionId: r.networkRevisionId,
    edgeIds: roadEdgeIds(roads),
  });
  if (!read.ok) return { kind: 'failed', reason: read.code };
  const lines = sidewalksToPedestrianLines(read.collection);
  return lines.length === 0 ? { kind: 'absent', reason: 'EMPTY' } : { kind: 'ready', lines };
}

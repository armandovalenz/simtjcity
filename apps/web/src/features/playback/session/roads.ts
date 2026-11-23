// Roads artifact reader. `roads.geojson` is owned by `geospatial-persistence` (no contracts shape,
// KNOWN GAP X-06 there); the playback view reads only what it needs: each feature's `id`, its
// `properties.kind`, an optional edge `name`, and the geometry. Unknown content is ignored, a
// malformed document gives `null`.
import type { ContractOf } from '@simtj/contracts';
import type { ApiClient } from '../../../shared/api/api-client';
import { networkArtifact } from '../endpoints';
import type { PlaybackFailure } from '../chunks/types';

export type Position = readonly [number, number];

export interface RoadFeature {
  id: string;
  kind: 'edge' | 'junction';
  name: string | null;
  /** Edge attributes the Road_Guard reads (Requirement 16); absent when the artifact omits them. */
  laneCount?: number;
  allowsVehicles?: boolean;
  allowsBus?: boolean;
  fromJunctionId?: string;
  toJunctionId?: string;
  geometry:
    | { type: 'LineString'; coordinates: readonly Position[] }
    | { type: 'Point'; coordinates: Position };
}

export interface RoadsIndex {
  features: readonly RoadFeature[];
  byKey: ReadonlyMap<string, RoadFeature>;
}

export const roadKey = (kind: 'edge' | 'junction', id: string): string => `${kind}:${id}`;

const isPosition = (v: unknown): v is Position =>
  Array.isArray(v) && v.length >= 2 && typeof v[0] === 'number' && typeof v[1] === 'number';

export function parseRoads(json: unknown): RoadsIndex | null {
  if (typeof json !== 'object' || json === null) return null;
  const list = (json as { features?: unknown }).features;
  if (!Array.isArray(list)) return null;
  const features: RoadFeature[] = [];
  for (const raw of list as unknown[]) {
    if (typeof raw !== 'object' || raw === null) continue;
    const f = raw as {
      id?: unknown;
      properties?: Record<string, unknown>;
      geometry?: { type?: unknown; coordinates?: unknown };
    };
    const kind = f.properties?.['kind'];
    if (typeof f.id !== 'string' || (kind !== 'edge' && kind !== 'junction')) continue;
    const g = f.geometry;
    const name = typeof f.properties?.['name'] === 'string' ? f.properties['name'] : null;
    const p = f.properties ?? {};
    const attrs: Partial<RoadFeature> = {
      ...(typeof p['laneCount'] === 'number' && Number.isFinite(p['laneCount'])
        ? { laneCount: p['laneCount'] }
        : {}),
      ...(typeof p['allowsVehicles'] === 'boolean' ? { allowsVehicles: p['allowsVehicles'] } : {}),
      ...(typeof p['allowsBus'] === 'boolean' ? { allowsBus: p['allowsBus'] } : {}),
      ...(typeof p['fromJunctionId'] === 'string' ? { fromJunctionId: p['fromJunctionId'] } : {}),
      ...(typeof p['toJunctionId'] === 'string' ? { toJunctionId: p['toJunctionId'] } : {}),
    };
    if (
      g?.type === 'LineString' &&
      Array.isArray(g.coordinates) &&
      g.coordinates.every(isPosition)
    ) {
      features.push({
        id: f.id,
        kind,
        name,
        ...attrs,
        geometry: { type: 'LineString', coordinates: g.coordinates },
      });
    } else if (g?.type === 'Point' && isPosition(g.coordinates)) {
      features.push({
        id: f.id,
        kind,
        name,
        geometry: { type: 'Point', coordinates: g.coordinates },
      });
    }
  }
  return { features, byKey: new Map(features.map((f) => [roadKey(f.kind, f.id), f])) };
}

type PresignedArtifact = ContractOf<'PresignedArtifact'>;

export interface RoadsRequest {
  projectId: string;
  areaId: string;
  networkRevisionId: string;
  correlationId: string;
}

/** Fetches the roads artifact once: presigned URL through the API, then the document itself. */
export async function loadRoads(
  api: ApiClient,
  fetchFn: typeof fetch,
  r: RoadsRequest,
  signal?: AbortSignal,
): Promise<{ ok: true; roads: RoadsIndex } | { ok: false; failure: PlaybackFailure }> {
  const link = await api.send<undefined, PresignedArtifact>(networkArtifact, {
    params: {
      projectId: r.projectId,
      areaId: r.areaId,
      networkRevisionId: r.networkRevisionId,
      role: 'roads',
    },
    correlationId: r.correlationId,
    ...(signal === undefined ? {} : { signal }),
  });
  if (!link.ok) return { ok: false, failure: { kind: 'api', error: link.error } };
  try {
    const response = await fetchFn(link.data.url, {
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      ...(signal === undefined ? {} : { signal }),
    });
    const roads = response.ok ? parseRoads(await response.json()) : null;
    if (roads !== null) return { ok: true, roads };
  } catch {
    // Falls through to the failure below; the URL is never logged.
  }
  return {
    ok: false,
    failure: {
      kind: 'replay',
      category: 'PLAYBACK_CHUNK_FETCH_FAILED',
      correlationId: r.correlationId,
    },
  };
}

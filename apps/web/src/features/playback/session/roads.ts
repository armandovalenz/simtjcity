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
  /** Edge lane count from the roads artifact, when it carries one (the congestion ribbons use it). */
  laneCount?: number;
  /** False for edges no motor vehicle may use (footways, steps); absent when the artifact is silent. */
  allowsVehicles?: boolean;
  /** True when buses may use an edge that other vehicles may not (bus-only lanes); Road_Guard reads it. */
  allowsBus?: boolean;
  /** Edge end junctions and the junction's signalized flag, when the artifact carries them. */
  fromJunctionId?: string;
  toJunctionId?: string;
  signalized?: boolean;
  geometry:
    | { type: 'LineString'; coordinates: readonly Position[] }
    | { type: 'Point'; coordinates: Position };
}

export interface RoadsIndex {
  /** Set by `useRoads` from the scenario; the sidewalks request needs it (23.28). */
  areaId?: string;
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
    const rawLanes = f.properties?.['laneCount'];
    const laneCount =
      typeof rawLanes === 'number' && Number.isInteger(rawLanes) && rawLanes >= 1 && rawLanes <= 16
        ? rawLanes
        : undefined;
    const rawAllows = f.properties?.['allowsVehicles'];
    const rawAllowsBus = f.properties?.['allowsBus'];
    const rawFrom = f.properties?.['fromJunctionId'];
    const rawTo = f.properties?.['toJunctionId'];
    const rawSignalized = f.properties?.['signalized'];
    const extras = {
      ...(laneCount === undefined ? {} : { laneCount }),
      ...(typeof rawAllows === 'boolean' ? { allowsVehicles: rawAllows } : {}),
      ...(typeof rawAllowsBus === 'boolean' ? { allowsBus: rawAllowsBus } : {}),
      ...(typeof rawFrom === 'string' ? { fromJunctionId: rawFrom } : {}),
      ...(typeof rawTo === 'string' ? { toJunctionId: rawTo } : {}),
      ...(typeof rawSignalized === 'boolean' ? { signalized: rawSignalized } : {}),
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
        ...extras,
        geometry: { type: 'LineString', coordinates: g.coordinates },
      });
    } else if (g?.type === 'Point' && isPosition(g.coordinates)) {
      features.push({
        id: f.id,
        kind,
        name,
        ...(extras.signalized === undefined ? {} : { signalized: extras.signalized }),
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

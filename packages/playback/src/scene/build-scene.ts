// `buildScene` (design "Scene builder"): NetworkGeometry to the four GeoJSON collections the
// MapLibre sources take. Deterministic: arrays are iterated in document order. Feature ids equal
// the source ids; `promoteId` is `featureId`.
import type { NetworkGeometry } from '@simtj/contracts';
import { laneArrow } from './arrows.js';
import type { NetworkConnection, NetworkLane } from './geometry-types.js';
import {
  connectionSurface,
  isMotorLane,
  junctionSurface,
  laneSurface,
  type LaneSurface,
} from './lane-surface.js';
import type { Pos } from './local-meters.js';
import { edgeMarkings } from './markings.js';
import { buildSignalHeads } from './signal-heads.js';

export interface SceneFeature {
  readonly type: 'Feature';
  readonly id: string;
  readonly properties: Readonly<Record<string, string | number | boolean>>;
  readonly geometry:
    | { readonly type: 'Polygon'; readonly coordinates: readonly (readonly Pos[])[] }
    | { readonly type: 'LineString'; readonly coordinates: readonly Pos[] }
    | { readonly type: 'Point'; readonly coordinates: Pos };
}

export interface SceneFeatureCollection {
  readonly type: 'FeatureCollection';
  readonly features: readonly SceneFeature[];
}

export interface SceneCounts {
  readonly lanes: number;
  readonly motorLanes: number;
  readonly connections: number;
  readonly junctions: number;
  readonly heads: number;
  readonly signalizedJunctions: number;
}

export interface SceneCollections {
  readonly surfaces: SceneFeatureCollection;
  readonly markings: SceneFeatureCollection;
  readonly arrows: SceneFeatureCollection;
  readonly heads: SceneFeatureCollection;
  readonly counts: SceneCounts;
}

const collection = (features: SceneFeature[]): SceneFeatureCollection => ({
  type: 'FeatureCollection',
  features,
});

function surfaceFeature(s: LaneSurface): SceneFeature {
  return {
    type: 'Feature',
    id: s.featureId,
    properties: { featureId: s.featureId, kind: s.kind, sourceId: s.sourceId, motor: s.motor },
    geometry: { type: 'Polygon', coordinates: [s.ring] },
  };
}

export function buildScene(g: NetworkGeometry): SceneCollections {
  const lanesById = new Map<string, NetworkLane>(g.lanes.map((l) => [l.laneId, l]));
  const surfaces: SceneFeature[] = [];
  let motorLanes = 0;
  for (const lane of g.lanes) {
    if (isMotorLane(lane.allow)) motorLanes += 1;
    surfaces.push(surfaceFeature(laneSurface(lane)));
  }
  let connections = 0;
  for (const c of g.connections) {
    const from = lanesById.get(c.fromLaneId);
    if (from === undefined) continue;
    connections += 1;
    surfaces.push(surfaceFeature(connectionSurface(c, from)));
  }
  let junctions = 0;
  let signalizedJunctions = 0;
  for (const j of g.junctions) {
    junctions += 1;
    if (j.signalized) signalizedJunctions += 1;
    const s = junctionSurface(j);
    if (s !== null) surfaces.push(surfaceFeature(s));
  }

  const byEdge = new Map<string, NetworkLane[]>();
  for (const lane of g.lanes) {
    const list = byEdge.get(lane.edgeId);
    if (list === undefined) byEdge.set(lane.edgeId, [lane]);
    else list.push(lane);
  }
  const markings: SceneFeature[] = [];
  for (const lanes of byEdge.values()) {
    for (const m of edgeMarkings(lanes)) {
      markings.push({
        type: 'Feature',
        id: m.featureId,
        properties: { featureId: m.featureId, edgeId: m.edgeId, style: m.style },
        geometry: { type: 'LineString', coordinates: m.line },
      });
    }
  }

  const outgoing = new Map<string, NetworkConnection[]>();
  for (const c of g.connections) {
    const list = outgoing.get(c.fromLaneId);
    if (list === undefined) outgoing.set(c.fromLaneId, [c]);
    else list.push(c);
  }
  const arrows: SceneFeature[] = [];
  for (const lane of g.lanes) {
    if (!isMotorLane(lane.allow)) continue;
    const a = laneArrow(lane, outgoing.get(lane.laneId) ?? []);
    arrows.push({
      type: 'Feature',
      id: a.featureId,
      properties: {
        featureId: a.featureId,
        laneId: a.laneId,
        variant: a.variant,
        bearingDeg: a.bearingDeg,
      },
      geometry: { type: 'Point', coordinates: a.position },
    });
  }

  const heads: SceneFeature[] = buildSignalHeads(g).map((h) => ({
    type: 'Feature',
    id: h.headId,
    properties: {
      featureId: h.headId,
      tlsId: h.tlsId,
      tlsLinkIndex: h.tlsLinkIndex,
      fromLaneId: h.fromLaneId,
      bearingDeg: h.bearingDeg,
    },
    geometry: { type: 'Point', coordinates: h.position },
  }));

  return {
    surfaces: collection(surfaces),
    markings: collection(markings),
    arrows: collection(arrows),
    heads: collection(heads),
    counts: {
      lanes: g.lanes.length,
      motorLanes,
      connections,
      junctions,
      heads: heads.length,
      signalizedJunctions,
    },
  };
}

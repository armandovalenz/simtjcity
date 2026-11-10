// Network_Context generators (2d-editor 2.2). Small random directed graphs with twin pairs,
// lone edges, lone edges that have a non-twin `-E` edge (rule 10.10), bus permissions, signal
// phases, stops and base routes. Every shape is built to pass `RoadsFeatureCollectionSchema` and
// `NetworkIdIndexSchema`; the Network_Context itself is not a contract shape, so it lives here.
import { CURRENT_SCHEMA_VERSION, type NetworkIdIndex } from '@simtj/contracts';
import type { RoadsFeatureCollection } from '@simtj/geospatial';
import fc from 'fast-check';
import { buildNetworkContext, type NetworkContext } from '../network-context.js';

export interface ConsistentArtifacts {
  index: NetworkIdIndex;
  roads: RoadsFeatureCollection;
}

export const TEST_NETWORK_REVISION_ID = 'net-test-0001';

type RoadKind = 'twin' | 'lone' | 'lone-with-decoy';

interface RoadSpec {
  from: number;
  offset: number;
  kind: RoadKind;
  allowsBus: boolean;
  allowsVehicles: boolean;
  inStudyArea: boolean;
  /** Stop on the canonical edge, on the twin edge, both or none. */
  stops: 'none' | 'canonical' | 'twin' | 'both';
}

interface NetworkSpec {
  junctionCount: number;
  signals: Array<number[] | null>;
  roads: RoadSpec[];
  routePicks: Array<{ picks: number[]; headwayMinutes: number }>;
}

const roadSpecArbitrary: fc.Arbitrary<RoadSpec> = fc.record({
  from: fc.nat({ max: 5 }),
  offset: fc.integer({ min: 1, max: 5 }),
  kind: fc.constantFrom<RoadKind>('twin', 'twin', 'lone', 'lone', 'lone-with-decoy'),
  allowsBus: fc.boolean(),
  allowsVehicles: fc.boolean(),
  inStudyArea: fc.boolean(),
  stops: fc.constantFrom('none', 'none', 'canonical', 'twin', 'both'),
});

const networkSpecArbitrary: fc.Arbitrary<NetworkSpec> = fc.record({
  junctionCount: fc.integer({ min: 2, max: 6 }),
  signals: fc.array(
    fc.option(fc.array(fc.integer({ min: 5, max: 60 }), { minLength: 2, maxLength: 4 }), {
      nil: null,
    }),
    { minLength: 6, maxLength: 6 },
  ),
  roads: fc.array(roadSpecArbitrary, { minLength: 1, maxLength: 8 }),
  routePicks: fc.array(
    fc.record({
      picks: fc.array(fc.nat({ max: 63 }), { minLength: 2, maxLength: 5 }),
      headwayMinutes: fc.integer({ min: 1, max: 120 }),
    }),
    { maxLength: 3 },
  ),
});

type EdgeFeature = Extract<
  RoadsFeatureCollection['features'][number],
  { properties: { kind: 'edge' } }
>;
type JunctionFeature = Extract<
  RoadsFeatureCollection['features'][number],
  { properties: { kind: 'junction' } }
>;
type StopFeature = Extract<
  RoadsFeatureCollection['features'][number],
  { properties: { kind: 'stop' } }
>;

const junctionPosition = (index: number): [number, number] => [-117 + index * 0.001, 32.5];

function buildArtifacts(spec: NetworkSpec): ConsistentArtifacts {
  const junctionId = (index: number): string => `j${String(index)}`;
  const edges: EdgeFeature[] = [];
  const stops: StopFeature[] = [];
  const edgeFeature = (id: string, from: number, to: number, road: RoadSpec): EdgeFeature => ({
    type: 'Feature',
    id,
    geometry: { type: 'LineString', coordinates: [junctionPosition(from), junctionPosition(to)] },
    properties: {
      kind: 'edge',
      fromJunctionId: junctionId(from),
      toJunctionId: junctionId(to),
      laneCount: 1,
      allowsVehicles: road.allowsVehicles,
      allowsBus: road.allowsBus,
      inStudyArea: road.inStudyArea,
      speedMps: 8.33,
    },
  });
  const stopFeature = (id: string, edgeId: string, at: number): StopFeature => ({
    type: 'Feature',
    id,
    geometry: { type: 'Point', coordinates: junctionPosition(at) },
    properties: { kind: 'stop', edgeId },
  });

  spec.roads.forEach((road, i) => {
    const from = road.from % spec.junctionCount;
    const to = (from + 1 + ((road.offset - 1) % (spec.junctionCount - 1))) % spec.junctionCount;
    const id = `e${String(i)}`;
    edges.push(edgeFeature(id, from, to, road));
    if (road.kind === 'twin') edges.push(edgeFeature(`-${id}`, to, from, road));
    // A parallel edge named `-E` that does not reverse E: it is not E's twin (10.10).
    if (road.kind === 'lone-with-decoy') edges.push(edgeFeature(`-${id}`, from, to, road));
    if (road.stops === 'canonical' || road.stops === 'both') {
      stops.push(stopFeature(`stop-${String(i)}a`, id, from));
    }
    if ((road.stops === 'twin' || road.stops === 'both') && road.kind !== 'lone') {
      stops.push(stopFeature(`stop-${String(i)}b`, `-${id}`, to));
    }
  });

  const junctions: JunctionFeature[] = [];
  for (let k = 0; k < spec.junctionCount; k += 1) {
    const durations = spec.signals[k] ?? null;
    junctions.push({
      type: 'Feature',
      id: junctionId(k),
      geometry: { type: 'Point', coordinates: junctionPosition(k) },
      properties:
        durations === null
          ? { kind: 'junction', signalized: false }
          : {
              kind: 'junction',
              signalized: true,
              signalPhases: durations.map((durationSeconds, p) => ({
                phaseId: `phase-${String(p)}`,
                durationSeconds,
              })),
            },
    });
  }

  const stopIds = stops.map((stop) => stop.id);
  const seenRouteStopSets = new Set<string>();
  const transitRoutes: RoadsFeatureCollection['transitRoutes'] = [];
  if (stopIds.length >= 2) {
    spec.routePicks.forEach((pick, r) => {
      const chosen = [...new Set(pick.picks.map((p) => stopIds[p % stopIds.length]))].filter(
        (id): id is string => id !== undefined,
      );
      const signature = chosen.join(',');
      if (chosen.length < 2 || seenRouteStopSets.has(signature)) return;
      seenRouteStopSets.add(signature);
      transitRoutes.push({
        routeId: `osm-route-${String(1000 + r)}`,
        stopIds: chosen,
        headwayMinutes: pick.headwayMinutes,
      });
    });
  }

  const roads: RoadsFeatureCollection = {
    type: 'FeatureCollection',
    schemaVersion: '1.0.0',
    networkRevisionId: TEST_NETWORK_REVISION_ID,
    transitRoutes,
    features: [...edges, ...junctions, ...stops],
  };
  return { index: indexOf(roads), roads };
}

/** The Network_Id_Index that names exactly the IDs of `roads`. */
export function indexOf(roads: RoadsFeatureCollection): NetworkIdIndex {
  const edgeIds: string[] = [];
  const junctionIds: string[] = [];
  const signalizedJunctionIds: NetworkIdIndex['signalizedJunctionIds'] = [];
  const transitStopIds: string[] = [];
  for (const feature of roads.features) {
    const properties = feature.properties;
    if (properties.kind === 'edge') edgeIds.push(feature.id);
    else if (properties.kind === 'stop') transitStopIds.push(feature.id);
    else {
      junctionIds.push(feature.id);
      if (properties.signalized) {
        signalizedJunctionIds.push({
          junctionId: feature.id,
          phaseIds: (properties.signalPhases ?? []).map((phase) => phase.phaseId),
        });
      }
    }
  }
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.NetworkIdIndex,
    networkRevisionId: roads.networkRevisionId,
    edgeIds,
    junctionIds,
    signalizedJunctionIds,
    transitStopIds,
    transitRouteIds: roads.transitRoutes.map((route) => route.routeId),
  };
}

/** A consistent `NetworkIdIndex` and `RoadsFeatureCollection` pair. */
export function arbConsistentArtifacts(): fc.Arbitrary<ConsistentArtifacts> {
  return networkSpecArbitrary.map(buildArtifacts);
}

/** A Network_Context built from consistent artifacts; a failing build is a generator bug. */
export function arbNetworkContext(): fc.Arbitrary<NetworkContext> {
  return arbConsistentArtifacts().map(({ index, roads }) => {
    const built = buildNetworkContext(index, roads);
    if (!built.ok)
      throw new Error(`generator built inconsistent artifacts: ${JSON.stringify(built.errors)}`);
    return built.context;
  });
}

/**
 * A random sub-graph of a larger network (for example `fixtures/zona-rio/reference/`): `size`
 * edges sampled without replacement, every junction they touch, the stops on kept edges and the
 * routes whose stops all survive. The caller supplies the roads document, so this module reads
 * no file.
 */
export function arbSampledSubNetwork(
  roads: RoadsFeatureCollection,
  size: { min: number; max: number },
): fc.Arbitrary<ConsistentArtifacts> {
  const edges = roads.features.filter((feature) => feature.properties.kind === 'edge');
  return fc
    .shuffledSubarray(edges, {
      minLength: Math.min(size.min, edges.length),
      maxLength: Math.min(size.max, edges.length),
    })
    .map((kept) => {
      const keptEdgeIds = new Set(kept.map((edge) => edge.id));
      const junctionIds = new Set<string>();
      for (const edge of kept) {
        if (edge.properties.kind !== 'edge') continue;
        junctionIds.add(edge.properties.fromJunctionId);
        junctionIds.add(edge.properties.toJunctionId);
      }
      const features = roads.features.filter((feature) => {
        const properties = feature.properties;
        if (properties.kind === 'edge') return keptEdgeIds.has(feature.id);
        if (properties.kind === 'junction') return junctionIds.has(feature.id);
        return keptEdgeIds.has(properties.edgeId);
      });
      const keptStops = new Set(
        features.filter((f) => f.properties.kind === 'stop').map((f) => f.id),
      );
      const sub: RoadsFeatureCollection = {
        ...roads,
        transitRoutes: roads.transitRoutes.filter((route) =>
          route.stopIds.every((stopId) => keptStops.has(stopId)),
        ),
        features,
      };
      return { index: indexOf(sub), roads: sub };
    });
}

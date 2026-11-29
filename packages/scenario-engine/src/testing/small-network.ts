// A tiny hand-written network for unit tests: twin pair E / -E between a and b, lone edge L from
// b to c, a signal with two 20-second phases at b, stops on E and L, one base route.
import type { RoadsFeatureCollection } from '@simtj/geospatial';
import { buildNetworkContext, type NetworkContext } from '../network-context.js';
import { indexOf } from './network.js';

type Feature = RoadsFeatureCollection['features'][number];

const point = (n: number): [number, number] => [-117 + n * 0.001, 32.5];
const junction = (id: string, n: number, phases?: number[]): Feature => ({
  type: 'Feature',
  id,
  geometry: { type: 'Point', coordinates: point(n) },
  properties:
    phases === undefined
      ? { kind: 'junction', signalized: false }
      : {
          kind: 'junction',
          signalized: true,
          signalPhases: phases.map((d, i) => ({
            phaseId: `phase-${String(i)}`,
            durationSeconds: d,
          })),
        },
});
const edge = (id: string, from: string, to: string, bus = true): Feature => ({
  type: 'Feature',
  id,
  geometry: { type: 'LineString', coordinates: [point(0), point(1)] },
  properties: {
    kind: 'edge',
    fromJunctionId: from,
    toJunctionId: to,
    laneCount: 1,
    allowsVehicles: true,
    allowsBus: bus,
    inStudyArea: true,
    speedMps: 8,
  },
});
const stop = (id: string, edgeId: string): Feature => ({
  type: 'Feature',
  id,
  geometry: { type: 'Point', coordinates: point(0) },
  properties: { kind: 'stop', edgeId },
});

/** `signalPhases` are the base phase durations of junction b (default two 20-second phases). */
export function smallNetworkContext(signalPhases: number[] = [20, 20]): NetworkContext {
  const roads: RoadsFeatureCollection = {
    type: 'FeatureCollection',
    schemaVersion: '1.0.0',
    networkRevisionId: 'net-unit-0001',
    transitRoutes: [{ routeId: 'osm-route-1', stopIds: ['stop-a', 'stop-b'], headwayMinutes: 10 }],
    features: [
      junction('a', 0),
      junction('b', 1, signalPhases),
      junction('c', 2),
      edge('E', 'a', 'b'),
      edge('-E', 'b', 'a'),
      edge('L', 'b', 'c'),
      stop('stop-a', 'E'),
      stop('stop-b', 'L'),
    ],
  };
  const built = buildNetworkContext(indexOf(roads), roads);
  if (!built.ok) throw new Error('fixture context');
  return built.context;
}

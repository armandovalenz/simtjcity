// A hand-written NetworkGeometry for the small test network of `fixtures.ts` (test use only; a
// labeled fake, not SUMO output). E has two lanes, the second bus-only; F is closed; P is a
// pedestrian-only lane; b is a signalized intersection with two turn movements; c has no polygon.
import { CURRENT_SCHEMA_VERSION, type NetworkGeometry } from '@simtj/contracts';
import { NET_ID } from './fixtures';

const at = (n: number, dLat = 0): [number, number] => [-117 + n * 0.001, 32.5 + dLat];
type Allow = NetworkGeometry['lanes'][number]['allow'][number];
const MOTOR: readonly Allow[] = ['private', 'passenger', 'bus', 'truck', 'taxi'];
const square = (n: number): [number, number][] => [
  at(n, -0.00005),
  [at(n)[0] + 0.00005, 32.5 - 0.00005],
  [at(n)[0] + 0.00005, 32.5 + 0.00005],
  [at(n)[0] - 0.00005, 32.5 + 0.00005],
  at(n, -0.00005),
];

export function smallGeometry(networkRevisionId: string = NET_ID): NetworkGeometry {
  const lane = (
    edgeId: string,
    index: number,
    from: number,
    to: number,
    allow: readonly Allow[],
    widthMeters = 3.2,
    speedMps = 13.89,
  ): NetworkGeometry['lanes'][number] => ({
    laneId: `${edgeId}_${String(index)}`,
    edgeId,
    index,
    shape: {
      type: 'LineString',
      coordinates: [at(from, index * 0.00003), at(to, index * 0.00003)],
    },
    widthMeters,
    speedMps,
    allow: [...allow],
    lengthMeters: 80,
  });
  const lanes = [
    lane('E', 0, 0, 1, MOTOR),
    lane('E', 1, 0, 1, ['bus'], 3, 11.11),
    lane('-E', 0, 1, 0, MOTOR),
    lane('L', 0, 1, 2, MOTOR),
    lane('F', 0, 2, 3, []),
    lane('P', 0, 3, 4, ['pedestrian'], 2, 1.5),
  ];
  const connection = (
    id: string,
    from: string,
    to: string,
    direction: 's' | 'r',
    tlsLinkIndex: number,
  ): NetworkGeometry['connections'][number] => ({
    id,
    fromLaneId: from,
    toLaneId: to,
    viaLaneId: id,
    junctionId: 'b',
    shape: { type: 'LineString', coordinates: [at(1, -0.00004), at(1, 0.00001)] },
    direction,
    state: 'G',
    tlsLinkIndex,
    tlsId: 'tls-b',
  });
  const connections = [
    connection(':b_0', 'E_0', 'L_0', 'r', 0),
    connection(':b_1', 'E_1', 'L_0', 's', 1),
  ];
  const junctions: NetworkGeometry['junctions'] = [
    {
      junctionId: 'a',
      type: 'priority',
      position: at(0),
      shape: { type: 'Polygon', coordinates: [square(0)] },
      signalized: false,
      tlsId: null,
    },
    {
      junctionId: 'b',
      type: 'traffic_light',
      position: at(1),
      shape: { type: 'Polygon', coordinates: [square(1)] },
      signalized: true,
      tlsId: 'tls-b',
    },
    {
      junctionId: 'c',
      type: 'priority_stop',
      position: at(2),
      shape: null,
      signalized: false,
      tlsId: null,
    },
    {
      junctionId: 'd',
      type: 'dead_end',
      position: at(3),
      shape: { type: 'Polygon', coordinates: [square(3)] },
      signalized: false,
      tlsId: null,
    },
  ];
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.NetworkGeometry,
    networkRevisionId,
    sumoVersion: '1.28.0',
    generatedFrom: `sha256:${'a'.repeat(64)}`,
    counts: {
      edges: 5,
      lanes: lanes.length,
      connections: connections.length,
      junctions: junctions.length,
    },
    bboxWgs84: [-117.0002, 32.4998, -116.995, 32.5002],
    lanes,
    connections,
    junctions,
  };
}

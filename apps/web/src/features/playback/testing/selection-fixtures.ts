// Small shared fixtures for the selection tests: a roads artifact with two junctions and three
// road segments, and one traffic signal on the first junction. Not production code.
import type { EdgeMetrics } from '../session/edge-metrics';
import { parseRoads } from '../session/roads';
import type { SignalRef } from '../scene/geometry-protocol';
import { buildSelectionIndex } from '../selection/selection-index';

export const ROADS_JSON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'e1',
      properties: {
        kind: 'edge',
        name: 'Avenida Revolución',
        laneCount: 2,
        fromJunctionId: 'j1',
        toJunctionId: 'j2',
        allowsVehicles: true,
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-117.0, 32.5],
          [-117.0, 32.501],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'e2',
      properties: { kind: 'edge', name: 'Calle Primera', fromJunctionId: 'j1', toJunctionId: 'j3' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-117.0, 32.5],
          [-116.999, 32.5],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'e3',
      properties: { kind: 'edge', fromJunctionId: 'j2', toJunctionId: 'j3', laneCount: 1 },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-117.0, 32.501],
          [-116.999, 32.5],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'footway',
      properties: { kind: 'edge', allowsVehicles: false, fromJunctionId: 'j1', toJunctionId: 'j2' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-117.0, 32.5],
          [-117.0, 32.501],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'j1',
      properties: { kind: 'junction', signalized: true },
      geometry: { type: 'Point', coordinates: [-117.0, 32.5] },
    },
    {
      type: 'Feature',
      id: 'j2',
      properties: { kind: 'junction', signalized: false },
      geometry: { type: 'Point', coordinates: [-117.0, 32.501] },
    },
    {
      type: 'Feature',
      id: 'j3',
      properties: { kind: 'junction' },
      geometry: { type: 'Point', coordinates: [-116.999, 32.5] },
    },
  ],
};

export const SIGNALS: SignalRef[] = [
  { tlsId: 'tls-1', junctionIds: ['j1'], position: [-117.0, 32.5], linkCount: 8 },
];

export const ROADS = parseRoads(ROADS_JSON);
export const INDEX = buildSelectionIndex(ROADS, SIGNALS);

export const EDGE_METRICS: EdgeMetrics = {
  networkRevisionId: 'net-1',
  runId: 'run-1',
  items: [
    { edgeId: 'e1', meanSpeedMps: 3, meanWaitingTimeSeconds: 4, occupancyPercent: 12 },
    { edgeId: 'e2', meanSpeedMps: 9, meanWaitingTimeSeconds: 0, occupancyPercent: 0.5 },
  ],
} as unknown as EdgeMetrics;

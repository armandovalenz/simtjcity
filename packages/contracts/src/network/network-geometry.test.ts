// NetworkGeometry (contracts-network-geometry, DC-41; Requirement 28): constants pinned to
// their lists, the measured-size headroom, the key builder and the manifest role.
import { describe, expect, it } from 'vitest';
import { BOUNDS } from '../constants/bounds.js';
import { parseKey, networkGeometryKey } from '../storage/keys.js';
import { NETWORK_ARTIFACT_ROLES } from './network-revision.js';
import {
  CONNECTION_DIRECTIONS,
  NETWORK_JUNCTION_TYPES,
  SUMO_VEHICLE_CLASSES,
} from './network-geometry.js';
import { parseContract } from '../validate.js';

const ARGS = { projectId: 'prj-demo', areaId: 'area-demo', networkRevisionId: 'net-osm001' };
const DEPRECATED_ALIASES = [
  'public_emergency',
  'public_authority',
  'public_army',
  'public_transport',
  'transport',
  'lightrail',
  'cityrail',
  'rail_slow',
];

describe('Feature: data-contracts, NetworkGeometry (Requirement 28)', () => {
  it('MAX_SUMO_VCLASSES equals the closed vClass list, which has no deprecated alias (28.2)', () => {
    expect(BOUNDS.MAX_SUMO_VCLASSES).toBe(SUMO_VEHICLE_CLASSES.length);
    expect(new Set(SUMO_VEHICLE_CLASSES).size).toBe(SUMO_VEHICLE_CLASSES.length);
    for (const alias of DEPRECATED_ALIASES) {
      expect(SUMO_VEHICLE_CLASSES).not.toContain(alias);
    }
  });

  it('keeps `internal` and `district` out of the junction types and lists the six directions (28.3, 28.4)', () => {
    expect(NETWORK_JUNCTION_TYPES).not.toContain('internal');
    expect(NETWORK_JUNCTION_TYPES).not.toContain('district');
    expect([...CONNECTION_DIRECTIONS]).toEqual(['s', 'l', 'r', 't', 'L', 'R']);
  });

  it('leaves at least 10x headroom over the measured real network (DC-41)', () => {
    const measured = { lanes: 1_590, connections: 3_118, junctions: 526, bytes: 2_014_220 };
    expect(BOUNDS.MAX_NETWORK_GEOMETRY_LANES / measured.lanes).toBeGreaterThanOrEqual(10);
    expect(BOUNDS.MAX_NETWORK_GEOMETRY_CONNECTIONS / measured.connections).toBeGreaterThanOrEqual(
      10,
    );
    expect(BOUNDS.MAX_NETWORK_GEOMETRY_JUNCTIONS / measured.junctions).toBeGreaterThanOrEqual(10);
    expect(BOUNDS.MAX_NETWORK_GEOMETRY_BYTES / measured.bytes).toBeGreaterThanOrEqual(10);
  });

  it('builds and parses the network-geometry key (28.9)', () => {
    const key = networkGeometryKey(ARGS);
    expect(key).toBe(
      'projects/prj-demo/areas/area-demo/revisions/net-osm001/network-geometry.json',
    );
    expect(parseKey(key)).toEqual({ kind: 'networkGeometry', args: ARGS });
  });

  it('adds the optional networkGeometry manifest role without requiring it (28.9)', () => {
    expect(NETWORK_ARTIFACT_ROLES).toContain('networkGeometry');
    // Nine roles through networkGeometry; `sidewalks` (DC-46) is the tenth.
    expect(NETWORK_ARTIFACT_ROLES).toHaveLength(10);
  });

  it('accepts an empty document and rejects an unknown schema major (28.1)', () => {
    const empty = {
      schemaVersion: '1.0.0',
      networkRevisionId: 'net-osm001',
      sumoVersion: '1.28.0',
      generatedFrom: `sha256:${'a'.repeat(64)}`,
      counts: { edges: 0, lanes: 0, connections: 0, junctions: 0 },
      bboxWgs84: [-117.0, 32.4, -116.9, 32.5],
      lanes: [],
      connections: [],
      junctions: [],
    };
    expect(parseContract('NetworkGeometry', empty).ok).toBe(true);
    expect(parseContract('NetworkGeometry', { ...empty, schemaVersion: '2.0.0' }).ok).toBe(false);
  });
});

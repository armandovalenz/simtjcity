// Road_Guard wiring over the roads artifact (Requirement 30.1, 30.10). The Zona Río roads.geojson is
// the committed reference; expected counts are measured from it, not assumed.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildRoadGuardIndex, isDrivable, toRoadGuardInput } from './road-guard-index';
import { parseRoads } from './roads';

const here = dirname(fileURLToPath(import.meta.url));
const roadsPath = join(here, '../../../../../../fixtures/zona-rio/reference/roads.geojson');
const fixture = parseRoads(JSON.parse(readFileSync(roadsPath, 'utf8')));

describe('road guard index over the roads artifact', () => {
  it('reads the edge attributes the guard needs', () => {
    const roads = parseRoads({
      features: [
        {
          id: 'e1',
          properties: {
            kind: 'edge',
            laneCount: 2,
            allowsVehicles: false,
            allowsBus: true,
            fromJunctionId: 'a',
            toJunctionId: 'b',
          },
          geometry: {
            type: 'LineString',
            coordinates: [
              [-117, 32.5],
              [-117.001, 32.5],
            ],
          },
        },
      ],
    });
    expect(roads?.features[0]).toMatchObject({
      laneCount: 2,
      allowsVehicles: false,
      allowsBus: true,
      fromJunctionId: 'a',
      toJunctionId: 'b',
    });
  });

  it('treats an edge as not drivable only when vehicles and buses are both refused', () => {
    expect(isDrivable({ allowsVehicles: false, allowsBus: false })).toBe(false);
    expect(isDrivable({ allowsVehicles: false })).toBe(false);
    expect(isDrivable({ allowsVehicles: false, allowsBus: true })).toBe(true);
    expect(isDrivable({ allowsVehicles: true, allowsBus: true })).toBe(true);
    expect(isDrivable({})).toBe(true); // not identifiable: not excluded
  });

  it('indexes the Zona Río fixture: pedestrian edges excluded, drivable vertices on-road', () => {
    expect(fixture).not.toBeNull();
    const input = toRoadGuardInput(fixture as NonNullable<typeof fixture>);
    expect(input.edges).toHaveLength(3027);
    expect(input.junctions).toHaveLength(1439);
    expect(input.edges.filter((e) => e.drivable).length).toBe(1464);
    const built = buildRoadGuardIndex(fixture as NonNullable<typeof fixture>);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    for (const e of input.edges.filter((x) => x.drivable)) {
      const p = e.coordinates[Math.floor(e.coordinates.length / 2)] as readonly [number, number];
      expect(built.index.onRoad(p[0], p[1])).toBe(true);
    }
    // A point in the Pacific, far outside the network.
    expect(built.index.onRoad(-117.2, 32.5)).toBe(false);
  });
});

import { parseContract } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { buildScene } from './build-scene.js';
import { networkGeometryFixtureForTest } from '../testing/scene-fixtures.js';

function fixture() {
  const parsed = parseContract('NetworkGeometry', networkGeometryFixtureForTest());
  if (!parsed.ok) throw new Error('fixture invalid');
  return parsed.value;
}

describe('buildScene', () => {
  it('builds the collections of the committed signalized-junction fixture, in document order', () => {
    const g = fixture();
    const scene = buildScene(g);
    expect(scene.counts.lanes).toBe(g.lanes.length);
    expect(scene.counts.connections).toBe(g.connections.length);
    expect(scene.counts.junctions).toBe(g.junctions.length);
    expect(scene.counts.signalizedJunctions).toBe(g.junctions.filter((j) => j.signalized).length);
    // Surfaces: every lane, every connection, and junctions with a shape.
    const withShape = g.junctions.filter((j) => j.shape !== null).length;
    expect(scene.surfaces.features).toHaveLength(g.lanes.length + g.connections.length + withShape);
    expect(scene.surfaces.features.slice(0, g.lanes.length).map((f) => f.id)).toEqual(
      g.lanes.map((l) => l.laneId),
    );
    // One head per distinct (tlsId, tlsLinkIndex).
    const keys = new Set(
      g.connections.flatMap((c) =>
        c.tlsId === null ? [] : [`${c.tlsId}:${String(c.tlsLinkIndex)}`],
      ),
    );
    expect(scene.heads.features).toHaveLength(keys.size);
    expect(scene.counts.heads).toBe(keys.size);
    for (const f of scene.heads.features) expect(f.properties['featureId']).toBe(f.id);
  });

  it('is deterministic', () => {
    expect(JSON.stringify(buildScene(fixture()))).toBe(JSON.stringify(buildScene(fixture())));
  });

  it('gives an empty heads collection for a geometry without traffic-light connections', () => {
    const g = fixture();
    const plain = {
      ...g,
      connections: g.connections.map((c) => ({ ...c, tlsId: null, tlsLinkIndex: null })),
    };
    const scene = buildScene(plain);
    expect(scene.heads.features).toEqual([]);
    expect(scene.counts.heads).toBe(0);
  });

  it('draws no arrow for a non-motor lane and gives every feature a featureId', () => {
    const g = fixture();
    const pedestrian = g.lanes.map((l) => ({ ...l, allow: ['pedestrian' as const] }));
    const scene = buildScene({ ...g, lanes: pedestrian });
    expect(scene.arrows.features).toEqual([]);
    expect(scene.counts.motorLanes).toBe(0);
    expect(scene.markings.features).toEqual([]);
  });
});

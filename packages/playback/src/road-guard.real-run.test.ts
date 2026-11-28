// Road_Guard against REAL SUMO output (Requirement 30, fixture boundary test): the committed Zona Río baseline-real
// trajectory chunk (SUMO 1.28 fcd-output, synthetic demand) over the committed roads artifact.
// The shares printed are observations of that single run, not a claim about other runs.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodeChunk } from './decoder.js';
import { createRoadIndex, type RoadGuardEdge, type RoadGuardJunction } from './road-guard.js';
import { interpolateAtDetailed } from './interpolator.js';
import { buildTrackWindow } from './track-window.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const run = join(
  root,
  'services/simulation/fixtures/outputs/baseline-real/projects/prj-fixture-zona-rio/runs/run-local-42-d6864ce0/outputs',
);

describe('Road_Guard on the real baseline run', () => {
  it('keeps almost every real frame on-road and reports the rest (observation)', () => {
    const roads = JSON.parse(
      readFileSync(join(root, 'fixtures/zona-rio/reference/roads.geojson'), 'utf8'),
    ) as {
      features: {
        id: string;
        geometry: { coordinates: unknown };
        properties: Record<string, unknown>;
      }[];
    };
    const edges: RoadGuardEdge[] = [];
    const junctions: RoadGuardJunction[] = [];
    for (const f of roads.features) {
      const p = f.properties;
      if (p['kind'] === 'edge') {
        edges.push({
          id: f.id,
          coordinates: f.geometry.coordinates as [number, number][],
          laneCount: p['laneCount'] as number,
          drivable: !(p['allowsVehicles'] === false && p['allowsBus'] !== true),
          fromJunctionId: p['fromJunctionId'] as string,
          toJunctionId: p['toJunctionId'] as string,
        });
      } else {
        junctions.push({ id: f.id, coordinates: f.geometry.coordinates as [number, number] });
      }
    }
    const index = createRoadIndex({ edges, junctions });
    const raw = JSON.parse(
      gunzipSync(readFileSync(join(run, 'trajectories-0001.json.gz'))).toString('utf8'),
    ) as unknown;
    const decoded = decodeChunk(raw, 'run-local-42-d6864ce0');
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    const w = buildTrackWindow([decoded.chunk], { roadIndex: index });
    let frames = 0;
    let offFrames = 0;
    let segments = 0;
    let offSegments = 0;
    w.guards?.forEach((g, k) => {
      const track = w.tracks[k];
      frames += g.pointOk.length;
      offFrames += g.pointOk.filter((x) => x === 0).length;
      for (let i = 0; i < g.segmentOk.length; i += 1) {
        const gap =
          (track?.times[i + 1] as number) - (track?.times[i] as number) >
          (track?.maxGapSeconds ?? Infinity);
        if (gap) continue;
        segments += 1;
        if (g.segmentOk[i] === 0) offSegments += 1;
      }
    });
    const mid = (decoded.chunk.startSimTimeSeconds + decoded.chunk.endSimTimeSeconds) / 2;
    const at = interpolateAtDetailed(w, mid);
    console.log(
      `real baseline: ${String(w.tracks.length)} vehicles, ${String(frames)} frames, ${String(offFrames)} off-road (${((100 * offFrames) / frames).toFixed(2)} %), ` +
        `${String(segments)} segments, ${String(offSegments)} hidden (${((100 * offSegments) / segments).toFixed(2)} %); at t=${String(mid)} s: drawn ${String(at.vehicles.length)}, hidden ${String(at.hiddenByRoadGuard)}`,
    );
    expect(frames).toBeGreaterThan(0);
    // Regression bound on the observation above (0.04 % at the time of writing), not a target.
    expect(offFrames / frames).toBeLessThan(0.01);
  });
});

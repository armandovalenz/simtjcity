// Feature: 2d-editor, task 2.4: buildNetworkContext examples and the Zona Río boundary check.
import type { RoadsFeatureCollection } from '@simtj/geospatial';
import { describe, expect, it } from 'vitest';
import { buildNetworkContext } from './network-context.js';
import { indexOf } from './testing/network.js';
import { loadZonaRioArtifacts } from './testing/zona-rio.js';

// 984 edge pairs `x` / `-x` with swapped junctions in fixtures/zona-rio/reference/roads.geojson,
// counted independently of the builder (R-01).
const PAIR_COUNT = 984;

type EdgeFeature = Extract<
  RoadsFeatureCollection['features'][number],
  { properties: { kind: 'edge' } }
>;

describe('Feature: 2d-editor buildNetworkContext', () => {
  const { index, roads } = loadZonaRioArtifacts();

  it('builds the Zona Río reference artifacts with the recorded twin pair count', () => {
    const built = buildNetworkContext(index, roads);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const edges = [...built.context.edges.values()];
    const pairs = edges.filter((e) => e.twinEdgeId !== null && e.canonicalEdgeId === e.edgeId);
    // Recorded on the committed reference network (R-01); change it only with the fixture.
    expect(edges).toHaveLength(index.edgeIds.length);
    expect(pairs).toHaveLength(PAIR_COUNT);
    for (const pair of pairs) {
      expect(pair.baseDirection).toBe('TWO_WAY');
      expect(built.context.edges.get(pair.twinEdgeId ?? '')?.canonicalEdgeId).toBe(pair.edgeId);
    }
    const lone = edges.filter((e) => e.twinEdgeId === null);
    expect(
      lone.every((e) => e.baseDirection === 'ONE_WAY_FORWARD' && e.canonicalEdgeId === e.edgeId),
    ).toBe(true);
  });

  it('accepts an empty transitRoutes array', () => {
    expect(roads.transitRoutes).toEqual([]);
    const built = buildNetworkContext(index, roads);
    expect(built.ok && built.context.baseTransitRoutes.size === 0).toBe(true);
  });

  it('reports NETWORK_REVISION_MISMATCH alone with both IDs', () => {
    const result = buildNetworkContext(index, { ...roads, networkRevisionId: 'net-other-0002' });
    expect(result).toEqual({
      ok: false,
      errors: [
        {
          code: 'NETWORK_REVISION_MISMATCH',
          expected: index.networkRevisionId,
          actual: 'net-other-0002',
        },
      ],
    });
  });

  it('reports ID_SET_MISMATCH when the index lacks an edge', () => {
    const result = buildNetworkContext({ ...index, edgeIds: index.edgeIds.slice(1) }, roads);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContainEqual({
        code: 'VALIDATION_ERROR',
        path: '/edgeIds',
        detail: 'ID_SET_MISMATCH',
      });
    }
  });

  it('reports PHASE_SET_MISMATCH, ROUTE_SET_MISMATCH and UNKNOWN_ROUTE_STOP', () => {
    const signal = index.signalizedJunctionIds[0];
    expect(signal).toBeDefined();
    if (signal === undefined) return;
    const phases = buildNetworkContext(
      {
        ...index,
        signalizedJunctionIds: [
          { ...signal, phaseIds: [...signal.phaseIds, 'ghost-phase'] },
          ...index.signalizedJunctionIds.slice(1),
        ],
      },
      roads,
    );
    expect(
      !phases.ok &&
        phases.errors.some(
          (e) => e.code === 'VALIDATION_ERROR' && e.detail === 'PHASE_SET_MISMATCH',
        ),
    ).toBe(true);

    const routes = buildNetworkContext({ ...index, transitRouteIds: ['osm-route-1'] }, roads);
    expect(
      !routes.ok &&
        routes.errors.some(
          (e) => e.code === 'VALIDATION_ERROR' && e.detail === 'ROUTE_SET_MISMATCH',
        ),
    ).toBe(true);

    const withRoute = {
      ...roads,
      transitRoutes: [
        { routeId: 'osm-route-1', stopIds: ['ghost-a', 'ghost-b'], headwayMinutes: 10 },
      ],
    };
    const stops = buildNetworkContext(indexOf(withRoute), withRoute);
    expect(
      !stops.ok &&
        stops.errors.filter(
          (e) => e.code === 'VALIDATION_ERROR' && e.detail === 'UNKNOWN_ROUTE_STOP',
        ),
    ).toHaveLength(2);
  });

  it('reports UNKNOWN_JUNCTION and UNKNOWN_STOP_EDGE', () => {
    const edge = roads.features.find((f): f is EdgeFeature => f.properties.kind === 'edge');
    if (edge === undefined) throw new Error('fixture has an edge');
    const broken: RoadsFeatureCollection = {
      ...roads,
      features: [
        { ...edge, properties: { ...edge.properties, fromJunctionId: 'ghost-j' } },
        ...roads.features.filter((f) => f !== edge),
        {
          type: 'Feature' as const,
          id: 'stop-x',
          geometry: { type: 'Point' as const, coordinates: [-117, 32.5] as [number, number] },
          properties: { kind: 'stop' as const, edgeId: 'ghost-edge' },
        },
      ],
    };
    const result = buildNetworkContext(index, broken);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const details = result.errors.map((e) => (e.code === 'VALIDATION_ERROR' ? e.detail : e.code));
    expect(details).toContain('UNKNOWN_JUNCTION');
    expect(details).toContain('UNKNOWN_STOP_EDGE');
  });
});

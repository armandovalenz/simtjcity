// Feature: 2d-editor, Property 17: The Network_Context builder accepts consistent artifacts and
// rejects each inconsistency
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildNetworkContext, type NetworkContextError } from './network-context.js';
import { arbConsistentArtifacts, type ConsistentArtifacts } from './testing/index.js';

type Injection = (artifacts: ConsistentArtifacts) => NetworkContextError | undefined;

/** Each injection mutates a clone and returns the error it must cause, or undefined if inapplicable. */
const INJECTIONS: Injection[] = [
  (a) => {
    a.roads.networkRevisionId = 'net-other-0002';
    return {
      code: 'NETWORK_REVISION_MISMATCH',
      expected: a.index.networkRevisionId,
      actual: 'net-other-0002',
    };
  },
  (a) => {
    if (a.index.edgeIds.length === 0) return undefined;
    a.index.edgeIds.pop();
    return { code: 'VALIDATION_ERROR', path: '/edgeIds', detail: 'ID_SET_MISMATCH' };
  },
  (a) => {
    a.index.edgeIds.push('ghost-edge');
    return { code: 'VALIDATION_ERROR', path: '/edgeIds', detail: 'ID_SET_MISMATCH' };
  },
  (a) => {
    a.index.junctionIds.push('ghost-junction');
    return { code: 'VALIDATION_ERROR', path: '/junctionIds', detail: 'ID_SET_MISMATCH' };
  },
  (a) => {
    for (const feature of a.roads.features) {
      if (feature.properties.kind === 'edge') {
        feature.properties.toJunctionId = 'ghost-junction';
        return {
          code: 'VALIDATION_ERROR',
          path: `/edges/${feature.id}/toJunctionId`,
          detail: 'UNKNOWN_JUNCTION',
        };
      }
    }
    return undefined;
  },
  (a) => {
    for (const feature of a.roads.features) {
      if (feature.properties.kind === 'stop') {
        feature.properties.edgeId = 'ghost-edge';
        return {
          code: 'VALIDATION_ERROR',
          path: `/stops/${feature.id}/edgeId`,
          detail: 'UNKNOWN_STOP_EDGE',
        };
      }
    }
    return undefined;
  },
  (a) => {
    const signal = a.index.signalizedJunctionIds[0];
    if (signal === undefined) return undefined;
    signal.phaseIds.push('ghost-phase');
    return {
      code: 'VALIDATION_ERROR',
      path: '/signalizedJunctionIds',
      detail: 'PHASE_SET_MISMATCH',
    };
  },
  (a) => {
    a.index.transitRouteIds.push('osm-route-99999');
    return { code: 'VALIDATION_ERROR', path: '/transitRoutes', detail: 'ROUTE_SET_MISMATCH' };
  },
  (a) => {
    const route = a.roads.transitRoutes[0];
    if (route === undefined) return undefined;
    route.stopIds = ['ghost-stop', ...route.stopIds.slice(1)];
    return {
      code: 'VALIDATION_ERROR',
      path: '/transitRoutes/0/stopIds/0',
      detail: 'UNKNOWN_ROUTE_STOP',
    };
  },
];

describe('Feature: 2d-editor', () => {
  it('Property 17: The Network_Context builder accepts consistent artifacts and rejects each inconsistency (Validates: Requirements 1.3, 4.6)', () => {
    fc.assert(
      fc.property(
        arbConsistentArtifacts(),
        fc.nat({ max: INJECTIONS.length - 1 }),
        (artifacts, pick) => {
          // Consistent pair: accepted, twins paired exactly, base directions of ED-1, routes keyed.
          const built = buildNetworkContext(artifacts.index, artifacts.roads);
          expect(built.ok).toBe(true);
          if (!built.ok) return;
          const edges = artifacts.roads.features.filter((f) => f.properties.kind === 'edge');
          const byId = new Map(edges.map((f) => [f.id, f]));
          for (const feature of edges) {
            const info = built.context.edges.get(feature.id);
            expect(info).toBeDefined();
            if (info === undefined || feature.properties.kind !== 'edge') continue;
            const reverse = byId.get(`-${feature.id}`);
            const reverseTwin =
              reverse !== undefined &&
              reverse.properties.kind === 'edge' &&
              reverse.properties.fromJunctionId === feature.properties.toJunctionId &&
              reverse.properties.toJunctionId === feature.properties.fromJunctionId;
            const isTwinSide =
              feature.id.startsWith('-') &&
              byId.has(feature.id.slice(1)) &&
              ((): boolean => {
                const canonical = byId.get(feature.id.slice(1));
                return (
                  canonical?.properties.kind === 'edge' &&
                  canonical.properties.fromJunctionId === feature.properties.toJunctionId &&
                  canonical.properties.toJunctionId === feature.properties.fromJunctionId
                );
              })();
            if (reverseTwin) {
              expect(info.twinEdgeId).toBe(`-${feature.id}`);
              expect(info.canonicalEdgeId).toBe(feature.id);
              expect(info.baseDirection).toBe('TWO_WAY');
            } else if (isTwinSide) {
              expect(info.twinEdgeId).toBe(feature.id.slice(1));
              expect(info.canonicalEdgeId).toBe(feature.id.slice(1));
            } else {
              expect(info.twinEdgeId).toBeNull();
              expect(info.canonicalEdgeId).toBe(feature.id);
              expect(info.baseDirection).toBe('ONE_WAY_FORWARD');
            }
          }
          expect([...built.context.baseTransitRoutes.keys()]).toEqual(
            artifacts.roads.transitRoutes.map((route) => route.routeId),
          );
          for (const route of artifacts.roads.transitRoutes) {
            expect(built.context.baseTransitRoutes.get(route.routeId)).toEqual(route);
          }

          // One injected inconsistency: rejected with the matching error.
          const broken = structuredClone(artifacts);
          const injection = INJECTIONS[pick];
          const expected = injection?.(broken);
          fc.pre(expected !== undefined);
          const result = buildNetworkContext(broken.index, broken.roads);
          expect(result.ok).toBe(false);
          if (!result.ok) expect(result.errors).toContainEqual(expected);
        },
      ),
    );
  });
});

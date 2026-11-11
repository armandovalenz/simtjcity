import { must } from '../testing/fixtures';
import { applyPatchSet, buildNetworkContext } from '@simtj/scenario-engine';
import {
  arbConsistentArtifacts,
  arbEditSequence,
  applySequence,
} from '@simtj/scenario-engine/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  changeSourceData,
  edgeGeometries,
  edgeSourceData,
  junctionSourceData,
  routeSourceData,
  stopSourceData,
  stopPositions,
} from './sources';

// Feature: 2d-editor, Property 19: Overlay sources mirror the network and the changes
describe('Feature: 2d-editor', () => {
  it('Property 19: Overlay sources mirror the network and the changes (Validates: Requirements 1.4, 2.6, 17.6, 17.7)', () => {
    fc.assert(
      fc.property(
        arbConsistentArtifacts().chain((artifacts) => {
          const built = buildNetworkContext(artifacts.index, artifacts.roads);
          if (!built.ok) throw new Error('generator produced an inconsistent network');
          return fc.tuple(
            fc.constant(artifacts),
            fc.constant(built.context),
            arbEditSequence(built.context),
          );
        }),
        ([{ roads }, ctx, actions]) => {
          const edges = roads.features.filter((f) => f.properties.kind === 'edge');
          const edgeData = edgeSourceData(roads, ctx);
          expect(edgeData.features.map((f) => f.id)).toEqual(edges.map((f) => f.id));
          for (const feature of edgeData.features) {
            const source = must(edges.find((e) => e.id === feature.id));
            expect(feature.geometry.coordinates).toEqual(
              (source.geometry as { coordinates: unknown }).coordinates,
            );
            expect(feature.properties['fid']).toBe(feature.id);
          }
          expect(junctionSourceData(roads).features.map((f) => f.id)).toEqual(
            roads.features.filter((f) => f.properties.kind === 'junction').map((f) => f.id),
          );
          expect(stopSourceData(roads).features.map((f) => f.id)).toEqual(
            roads.features.filter((f) => f.properties.kind === 'stop').map((f) => f.id),
          );

          const patch = applySequence(ctx, actions);
          const eff = applyPatchSet(ctx, patch);
          const geometries = edgeGeometries(roads);
          const proposal = new Set(patch.operations.slice(0, 1).map((o) => o.opId));
          const changes = changeSourceData(geometries, ctx, eff, patch, proposal);

          // One feature per changed canonical edge, drawn in the travel direction.
          const changed = new Set(
            patch.operations.flatMap((op) =>
              op.type === 'SET_EDGE_DIRECTION' || op.type === 'REVERSE_DIRECTION'
                ? [op.edgeId]
                : [],
            ),
          );
          for (const feature of changes.features) {
            expect(changed.has(feature.id)).toBe(true);
            const stored = must(geometries.get(feature.id));
            const direction = eff.direction.get(feature.id);
            const expected = direction === 'ONE_WAY_REVERSE' ? [...stored].reverse() : stored;
            expect(feature.geometry.coordinates).toEqual(expected);
            expect(feature.properties['double']).toBe(direction === 'TWO_WAY');
            const op = must(patch.operations.find((o) => o.opId === feature.properties['opId']));
            expect(feature.properties['label']).toBe(proposal.has(op.opId) ? 'proposal' : 'user');
          }
          expect(new Set(changes.features.map((f) => f.id)).size).toBe(changes.features.length);

          // Routes follow the stops in travel order; coordinates are [lon, lat] copies.
          const positions = stopPositions(roads);
          for (const feature of routeSourceData(roads, eff).features) {
            const route = must(eff.transitRoutes.get(feature.id));
            expect(feature.geometry.coordinates).toEqual(
              route.stopIds.flatMap((id) => (positions.has(id) ? [must(positions.get(id))] : [])),
            );
          }

          // New objects on every call.
          expect(edgeSourceData(roads, ctx)).not.toBe(edgeData);
        },
      ),
    );
  });
});

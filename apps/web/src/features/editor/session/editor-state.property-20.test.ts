import { must } from '../testing/fixtures';
import { buildNetworkContext } from '@simtj/scenario-engine';
import { arbConsistentArtifacts } from '@simtj/scenario-engine/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CONTROL_IDS } from './control-permissions';
import { featureListEntries, inspectorControls } from './editor-state';

const availability = fc.record(
  Object.fromEntries(CONTROL_IDS.map((id) => [id, fc.boolean()])) as Record<
    (typeof CONTROL_IDS)[number],
    fc.Arbitrary<boolean>
  >,
);

// Feature: 2d-editor, Property 20: Only in-study-area canonical features are listed and editable
describe('Feature: 2d-editor', () => {
  it('Property 20: Only in-study-area canonical features are listed and editable (Validates: Requirements 8.4, 19.13)', () => {
    fc.assert(
      fc.property(
        arbConsistentArtifacts(),
        availability,
        fc.string({ maxLength: 4 }),
        ({ roads, index }, controls, query) => {
          // The artifacts are consistent by construction.
          const built = buildNetworkContext(index, roads);
          if (!built.ok) throw new Error('inconsistent');
          const ctx = built.context;
          const entries = featureListEntries(roads, ctx, query);
          for (const entry of entries) {
            if (entry.kind === 'edge') {
              const info = must(ctx.edges.get(entry.id));
              expect(info.inStudyArea).toBe(true);
              expect(info.canonicalEdgeId).toBe(entry.id);
            }
            if (query.trim() !== '') {
              expect(`${entry.label}\u0000${entry.id}`.toLowerCase()).toContain(
                query.trim().toLowerCase(),
              );
            }
          }
          // Direction controls exist exactly for canonical, in-study-area edges with direction.set.
          for (const [id, info] of ctx.edges) {
            const set = inspectorControls({ kind: 'edge', id }, ctx, controls);
            const expected =
              info.inStudyArea && info.canonicalEdgeId === id && controls['direction.set'];
            expect(set.direction, id).toBe(expected);
            expect(set.signal).toBe(false);
          }
          // Nothing is editable in Area_Mode.
          for (const id of ctx.edges.keys()) {
            expect(inspectorControls({ kind: 'edge', id }, ctx, controls, true).direction).toBe(
              false,
            );
          }
        },
      ),
    );
  });
});

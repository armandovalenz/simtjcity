import { must } from '../testing/fixtures';
import { buildNetworkContext, normalizePatchSet } from '@simtj/scenario-engine';
import { arbConsistentArtifacts, arbEditSequence } from '@simtj/scenario-engine/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  drive,
  loadedState,
  testEnv,
  SCENARIO_ID,
  PROJECT_ID,
  DEMAND_ID,
} from '../testing/fixtures';
import { isValidSaveRequest } from './reduce';

const versionIds = fc.constantFrom('v000001', 'v000002', 'v000007');

// Feature: 2d-editor, Property 24: Save requests carry the loaded lineage and demand
describe('Feature: 2d-editor', () => {
  it('Property 24: Save requests carry the loaded lineage and demand (Validates: Requirements 5.5, 11.2, 24.14)', () => {
    fc.assert(
      fc.property(
        arbConsistentArtifacts().chain((artifacts) => {
          const built = buildNetworkContext(artifacts.index, artifacts.roads);
          if (!built.ok) throw new Error('generator produced an inconsistent network');
          return fc.tuple(
            fc.constant(artifacts),
            arbEditSequence(built.context),
            versionIds,
            versionIds,
          );
        }),
        ([artifacts, actions, loaded, head]) => {
          const env = testEnv();
          const state = loadedState(env, { roads: artifacts.roads, versionId: loaded, head });
          const edited = drive(
            state,
            env,
            actions.map((action) => ({ type: 'edit' as const, action })),
          );
          const out = drive(edited.state, env, [{ type: 'saveRequested' }]);
          const request = out.effects.find((e) => e.kind === 'api' && e.tag === 'save');
          if (request === undefined) return; // nothing to save, or the draft is invalid
          expect(request).toMatchObject({
            endpoint: 'versions.create',
            params: { projectId: PROJECT_ID, scenarioId: SCENARIO_ID },
          });
          const body = (request as { body: Record<string, unknown> }).body;
          expect(body['parentVersionId']).toBe(loaded);
          expect(body['expectedHeadVersionId']).toBe(head);
          expect(body['demandRevisionId']).toBe(DEMAND_ID);
          expect(body['patchSet']).toEqual(normalizePatchSet(must(edited.state.working)));
          expect(isValidSaveRequest(body)).toBe(true);
        },
      ),
    );
  });
});

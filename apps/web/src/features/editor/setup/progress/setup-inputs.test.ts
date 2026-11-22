// The adapter from main's EditorState to SetupInputs, driven through main's reducer (labeled fakes).
import { describe, expect, it } from 'vitest';
import { drive, loadedWithZones, must, testEnv } from '../../testing/fixtures';
import { areaWithZones } from '../testing/area-state';
import { deriveSetupProgress } from './derive-setup-progress';
import { setupInputsFromState } from './setup-inputs';
describe('setupInputsFromState', () => {
  it('reads the READY area, the zone set and an empty draft in Area mode', () => {
    const env = testEnv();
    const state = areaWithZones(env);
    const inputs = setupInputsFromState(state);
    expect(inputs.areaStatus).toBe('READY');
    expect(inputs.scenarioExists).toBe(false);
    expect(inputs.zoneSetReady).toBe(true);
    expect(inputs.totalZoneCount).toBe(state.zones.zoneSet?.features.length);
    expect(inputs.internalZoneCount).toBeGreaterThanOrEqual(1);
    expect(inputs.build).toEqual({ kind: 'none' });
    const progress = deriveSetupProgress(inputs);
    expect(progress.steps[0]?.status).toBe('done');
    expect(progress.steps[1]?.status).toBe('done');
  });
  it('reads a scenario version as an existing scenario and every step as done', () => {
    const env = testEnv();
    const state = loadedWithZones(env);
    const inputs = setupInputsFromState(state);
    expect(inputs.scenarioExists).toBe(true);
    expect(deriveSetupProgress(inputs).steps.every((s) => s.status === 'done')).toBe(true);
  });
  it('a failed or errored build is a failed build, never done (R7.6)', () => {
    const env = testEnv();
    const state = areaWithZones(env);
    const draft = must(state.demand.draft);
    const failed = {
      ...state,
      demand: {
        ...state.demand,
        build: {
          kind: 'failed' as const,
          build: { demandBuildId: 'dbuild-x', status: 'FAILED' } as never,
        },
      },
    };
    expect(setupInputsFromState(failed).build).toEqual({ kind: 'failed' });
    expect(deriveSetupProgress(setupInputsFromState(failed)).steps[4]?.status).not.toBe('done');
    expect(draft.zoneSetRevisionId).toBe(state.zones.activeId);
  });
  it('marks a direction mismatch: an outside place used as origin with no entrance', () => {
    const env = testEnv();
    const state = areaWithZones(env);
    const outside = must(
      state.zones.zoneSet?.features.find((f) => f.properties.kind === 'SURROUNDING'),
    ).properties;
    const inside = must(
      state.zones.zoneSet?.features.find((f) => f.properties.kind === 'INTERNAL'),
    ).properties;
    const out = drive(state, env, [
      {
        type: 'demandRowAdded',
        cell: {
          originZoneId: outside.zoneId,
          destinationZoneId: inside.zoneId,
          vehicleClass: 'passenger',
          vehiclesPerHour: 50,
        },
      },
    ]).state;
    expect(out.demand.draft?.rows).toHaveLength(1);
    const inputs = setupInputsFromState(out);
    expect(inputs.surrounding.find((s) => s.zoneId === outside.zoneId)).toMatchObject({
      usesAsOrigin: true,
      entranceCount: 0,
    });
    const progress = deriveSetupProgress(inputs);
    expect(progress.steps[4]).toMatchObject({ status: 'blocked', blockedBy: 'entrances' });
    // Mark an entrance on its road: the mismatch clears and Build stops being blocked by it.
    const edge = must(outside.gatewayEdgeIds[0]);
    const marked = drive(out, env, [
      { type: 'trafficInputSet', edgeId: edge, zoneId: outside.zoneId, source: true, sink: false },
    ]).state;
    expect(deriveSetupProgress(setupInputsFromState(marked)).steps[4]?.blockedBy).not.toBe(
      'entrances',
    );
  });
});

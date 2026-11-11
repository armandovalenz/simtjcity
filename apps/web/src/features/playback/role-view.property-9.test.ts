// Feature: 3d-playback, Property 9: The rendered view equals the Permission_Matrix model
// Validates: Requirements 13.15 (and 7.1, 7.2, 7.4, 7.5, 7.7, 9.1, 9.4, 13.3 to 13.11)
import {
  PERMISSION_MATRIX,
  ROLES,
  RUN_STATUSES,
  TERMINAL_RUN_STATUSES,
  type RunStatus,
} from '@simtj/contracts';
import { derivePlaybackView, type ReplayState, type RunView } from '@simtj/playback';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createRoleGate, grantsFor } from './role-gate';

const arbRole = fc.option(fc.constantFrom(...ROLES), { nil: null });
const arbRunView: fc.Arbitrary<RunView> = fc.oneof(
  fc.constant<RunView>({ kind: 'none' }),
  fc.constant<RunView>({ kind: 'error' }),
  fc.record({
    kind: fc.constant('run' as const),
    status: fc.constantFrom(...RUN_STATUSES),
    hasManifestKey: fc.boolean(),
  }),
);
const arbReplay = fc.constantFrom<ReplayState>('idle', 'loading', 'ready', 'invalid');

const terminal = new Set<string>(TERMINAL_RUN_STATUSES);

/** An independent oracle from PERMISSION_MATRIX rows, written without the production rule order. */
function oracle(
  role: (typeof ROLES)[number] | null,
  run: RunView,
  replay: ReplayState,
  fresh: boolean,
  replayReady: boolean,
) {
  const g = (p: 'run.replay' | 'run.viewLive' | 'run.create' | 'scenarioVersion.save') =>
    role !== null && PERMISSION_MATRIX[role][p] === 'ALLOW';
  if (!g('run.replay')) {
    return { mode: 'NO_RUN', status: 'forbidden', links: [], vehicles: false, telemetry: false };
  }
  const links = ['open2d'];
  if (g('run.create')) links.push('runSimulation');
  if (g('scenarioVersion.save')) links.push('editIn2d');
  const base = { links: links.sort() };
  const none = (status: string | null) => ({
    ...base,
    mode: 'NO_RUN',
    status,
    vehicles: false,
    telemetry: false,
  });
  if (run.kind === 'none') return none('noRun');
  if (run.kind === 'error') return none('error');
  if (run.status === 'SUCCEEDED') {
    if (replay === 'invalid') return none('invalid');
    if (!run.hasManifestKey) return none('error');
    // A finished live session offers "Open replay" instead of loading one (7.5).
    if (replay === 'idle' && g('run.viewLive') && replayReady) return none(null);
    return {
      ...base,
      mode: 'REPLAY',
      status: replay === 'ready' ? null : 'loading',
      vehicles: replay === 'ready',
      telemetry: false,
    };
  }
  if (run.status === 'FAILED') return none('failed');
  if (run.status === 'CANCELLED') return none('cancelled');
  if (terminal.has(run.status)) return none(null);
  if (!g('run.viewLive')) return none('inProgressNoLive');
  const live = fresh && !replayReady;
  return {
    ...base,
    mode: live ? 'LIVE' : 'NO_RUN',
    status: 'inProgressLive',
    vehicles: false,
    telemetry: live,
  };
}

describe('Property 9: The rendered view equals the Permission_Matrix model', () => {
  it('derivePlaybackView matches the oracle and never mixes vehicles with telemetry', () => {
    fc.assert(
      fc.property(
        arbRole,
        arbRunView,
        arbReplay,
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        (role, run, replay, fresh, replayReady, buildings) => {
          const gate = createRoleGate(role);
          const vm = derivePlaybackView({
            roleKnown: role !== null,
            grants: grantsFor(gate),
            run,
            replay,
            telemetryFresh: fresh,
            replayReadyReceived: replayReady,
            buildingsAvailable: buildings,
          });
          const expected = oracle(role, run, replay, fresh, replayReady);
          expect(vm.dataMode).toBe(expected.mode);
          expect(vm.status).toBe(expected.status);
          expect([...vm.links].sort()).toEqual(expected.links);
          expect(vm.layers.has('vehicles')).toBe(expected.vehicles);
          expect(vm.layers.has('telemetry')).toBe(expected.telemetry);
          expect(vm.layers.has('vehicles') && vm.layers.has('telemetry')).toBe(false);
          expect(['LIVE', 'REPLAY', 'NO_RUN']).toContain(vm.dataMode);
          if (role !== null && PERMISSION_MATRIX[role]['run.replay'] === 'ALLOW') {
            expect(vm.layers.has('buildings')).toBe(buildings);
          }
        },
      ),
    );
  });

  it('keeps RunStatus values typed', () => {
    const status: RunStatus = 'SUCCEEDED';
    expect(RUN_STATUSES).toContain(status);
  });
});

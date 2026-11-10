import { describe, expect, it } from 'vitest';
import {
  derivePlaybackView,
  isTelemetryFresh,
  type PlaybackViewInputs,
  type RoleGrants,
} from './view-model.js';

const ALL: RoleGrants = { replay: true, viewLive: true, create: true, save: true };
const PLAYER: RoleGrants = { replay: true, viewLive: false, create: false, save: false };

const inputs = (o: Partial<PlaybackViewInputs> = {}): PlaybackViewInputs => ({
  roleKnown: true,
  grants: ALL,
  run: { kind: 'run', status: 'SUCCEEDED', hasManifestKey: true },
  replay: 'ready',
  telemetryFresh: false,
  replayReadyReceived: false,
  buildingsAvailable: true,
  ...o,
});

describe('derivePlaybackView', () => {
  it('rule 1: a missing role is forbidden with no links, layers or telemetry (13.11)', () => {
    const vm = derivePlaybackView(inputs({ roleKnown: false }));
    expect(vm).toMatchObject({ status: 'forbidden', dataMode: 'NO_RUN', acceptTelemetry: false });
    expect(vm.links.size).toBe(0);
    expect(vm.layers.size).toBe(0);
  });
  it('rule 1: a role without run.replay is forbidden', () => {
    expect(derivePlaybackView(inputs({ grants: { ...ALL, replay: false } })).status).toBe(
      'forbidden',
    );
  });
  it('rule 2: links follow create and save grants (13.7 to 13.10)', () => {
    expect([...derivePlaybackView(inputs()).links].sort()).toEqual([
      'editIn2d',
      'open2d',
      'runSimulation',
    ]);
    expect([...derivePlaybackView(inputs({ grants: PLAYER })).links]).toEqual(['open2d']);
  });
  it('rule 5: a SUCCEEDED run loading is REPLAY with status loading and no vehicles (PB-12)', () => {
    const vm = derivePlaybackView(inputs({ replay: 'loading' }));
    expect(vm).toMatchObject({ dataMode: 'REPLAY', status: 'loading' });
    expect(vm.layers.has('vehicles')).toBe(false);
    expect(vm.layers.has('highlight')).toBe(true);
  });
  it('rule 5: a ready replay shows vehicles and no telemetry (7.1, 7.4)', () => {
    const vm = derivePlaybackView(inputs());
    expect(vm).toMatchObject({ dataMode: 'REPLAY', status: null });
    expect(vm.layers.has('vehicles')).toBe(true);
    expect(vm.layers.has('telemetry')).toBe(false);
  });
  it('rule 6: an invalid replay shows no vehicles (8.7)', () => {
    const vm = derivePlaybackView(inputs({ replay: 'invalid' }));
    expect(vm).toMatchObject({ dataMode: 'NO_RUN', status: 'invalid' });
    expect(vm.layers.has('vehicles')).toBe(false);
  });
  it('rule 7: FAILED and CANCELLED show NO_RUN (9.2, 9.3)', () => {
    expect(
      derivePlaybackView(inputs({ run: { kind: 'run', status: 'FAILED', hasManifestKey: false } })),
    ).toMatchObject({ status: 'failed', dataMode: 'NO_RUN' });
    expect(
      derivePlaybackView(
        inputs({ run: { kind: 'run', status: 'CANCELLED', hasManifestKey: false } }),
      ).status,
    ).toBe('cancelled');
  });
  it('rule 8: a RUNNING run with viewLive and fresh telemetry is LIVE with telemetry (7.2)', () => {
    const vm = derivePlaybackView(
      inputs({
        run: { kind: 'run', status: 'RUNNING', hasManifestKey: false },
        replay: 'idle',
        telemetryFresh: true,
      }),
    );
    expect(vm).toMatchObject({ dataMode: 'LIVE', status: 'inProgressLive', liveNotice: null });
    expect(vm.layers.has('telemetry')).toBe(true);
    expect(vm.layers.has('vehicles')).toBe(false);
  });
  it('rule 8: stale telemetry waits for samples and is not LIVE (15.8)', () => {
    const vm = derivePlaybackView(
      inputs({
        run: { kind: 'run', status: 'RUNNING', hasManifestKey: false },
        replay: 'idle',
        telemetryFresh: false,
      }),
    );
    expect(vm).toMatchObject({ dataMode: 'NO_RUN', liveNotice: 'waitingForLiveSamples' });
    expect(vm.layers.has('telemetry')).toBe(false);
  });
  it('rule 9: a Player on a RUNNING run gets inProgressNoLive and ignores telemetry (13.5)', () => {
    const vm = derivePlaybackView(
      inputs({
        grants: PLAYER,
        run: { kind: 'run', status: 'RUNNING', hasManifestKey: false },
        replay: 'idle',
        telemetryFresh: true,
        replayReadyReceived: true,
      }),
    );
    expect(vm).toMatchObject({
      status: 'inProgressNoLive',
      dataMode: 'NO_RUN',
      acceptTelemetry: false,
      liveNotice: null,
    });
    expect(vm.layers.has('telemetry')).toBe(false);
  });
  it('rule 10: offers "Open replay" after replayReady on a finished live session (7.5)', () => {
    const vm = derivePlaybackView(inputs({ replay: 'idle', replayReadyReceived: true }));
    expect(vm).toMatchObject({ offerOpenReplay: true, dataMode: 'NO_RUN' });
    expect(vm.layers.has('telemetry')).toBe(false);
  });
  it('rule 11: an error and no run (7.7, 15.2)', () => {
    expect(derivePlaybackView(inputs({ run: { kind: 'error' } }))).toMatchObject({
      status: 'error',
      dataMode: 'NO_RUN',
    });
    expect(derivePlaybackView(inputs({ run: { kind: 'none' } }))).toMatchObject({
      status: 'noRun',
      dataMode: 'NO_RUN',
    });
  });
  it('adds buildings only when available (2.3)', () => {
    expect(derivePlaybackView(inputs({ buildingsAvailable: false })).layers.has('buildings')).toBe(
      false,
    );
  });
});

describe('isTelemetryFresh', () => {
  it('is fresh at 9,999 ms and stale at 10,000 ms (7.2)', () => {
    expect(isTelemetryFresh(0, 9_999)).toBe(true);
    expect(isTelemetryFresh(0, 10_000)).toBe(false);
    expect(isTelemetryFresh(null, 0)).toBe(false);
  });
});

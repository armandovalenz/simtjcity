// The 3D buildings are on by default: the Buildings switch starts on and the view model carries the
// `buildings` layer whenever the basemap style has building footprints (Requirement 2.3).
import { derivePlaybackView, type PlaybackViewInputs } from '@simtj/playback';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SWITCHES } from './SceneControls';
const base: PlaybackViewInputs = {
  roleKnown: true,
  grants: { replay: true, viewLive: false, create: false, save: false },
  run: { kind: 'run', status: 'SUCCEEDED', hasManifestKey: true },
  replay: 'ready',
  telemetryFresh: false,
  replayReadyReceived: false,
  buildingsAvailable: true,
};
describe('3D buildings default', () => {
  it('starts with the Buildings switch on', () => {
    expect(DEFAULT_SWITCHES.buildings).toBe(true);
  });
  it('has `buildings` in vm.layers when the style has footprints, and not otherwise (2.3)', () => {
    expect(derivePlaybackView(base).layers.has('buildings')).toBe(true);
    expect(derivePlaybackView({ ...base, buildingsAvailable: false }).layers.has('buildings')).toBe(
      false,
    );
  });
});

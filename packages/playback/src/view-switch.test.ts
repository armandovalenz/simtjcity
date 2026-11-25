import { describe, expect, it } from 'vitest';
import { switchViewMode, type ReplaySwitchState } from './view-switch.js';

const base: ReplaySwitchState = {
  mode: '2d',
  timeTicks: 12_500_000,
  playIntent: true,
  speed: 4,
  loop: true,
  runId: 'run-00000000-0000-4000-8000-000000000001',
  scenarioVersionId: 'v000002',
  selectedFeature: { kind: 'edge', id: 'e1' },
};

describe('switchViewMode', () => {
  it('replaces only the mode', () => {
    expect(switchViewMode(base, '3d')).toEqual({ ...base, mode: '3d' });
  });
  it('returns the same object when the mode is unchanged', () => {
    expect(switchViewMode(base, '2d')).toBe(base);
  });
});

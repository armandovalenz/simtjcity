// Example tests for the "Open replay" autoplay hook (7.5, 15.7, 10.5, PB-8) over a real
// Simulation_Clock. The view-level tests are in PlaybackView.test.tsx.
import { act, renderHook } from '@testing-library/react';
import { createSimulationClock, type SimulationClock } from '@simtj/playback';
import { describe, expect, it } from 'vitest';
import { useOpenReplayAutoplay, type OpenReplayAutoplayInput } from './use-open-replay-autoplay';

function setup(initial: Partial<OpenReplayAutoplayInput> = {}) {
  const clock = createSimulationClock({ durationSeconds: 120 });
  const props: OpenReplayAutoplayInput = {
    clock,
    chunkReady: false,
    failed: false,
    systemReducedMotion: false,
    ...initial,
  };
  const hook = renderHook((p: OpenReplayAutoplayInput) => useOpenReplayAutoplay(p), {
    initialProps: props,
  });
  const update = (next: Partial<OpenReplayAutoplayInput>): void => {
    Object.assign(props, next);
    hook.rerender({ ...props });
  };
  const arm = (): void => {
    act(() => {
      hook.result.current();
    });
  };
  return { clock, update, arm };
}

const playing = (clock: SimulationClock): boolean => clock.snapshot().playIntent;

describe('useOpenReplayAutoplay', () => {
  it('plays from 0 at the current speed once the chunk is ready after Open replay', () => {
    const { clock, update, arm } = setup();
    expect(clock.setSpeed(4)).toEqual({ ok: true });
    arm();
    expect(playing(clock)).toBe(false);
    update({ chunkReady: true });
    expect(playing(clock)).toBe(true);
    expect(clock.snapshot().timeSeconds).toBe(0);
    expect(clock.snapshot().speed).toBe(4);
  });

  it('never plays without the Open replay action, even when the chunk is ready', () => {
    const { clock, update } = setup();
    update({ chunkReady: true });
    update({ chunkReady: false });
    update({ chunkReady: true });
    expect(playing(clock)).toBe(false);
  });

  it('a failure before the chunk is ready disarms it, so a later ready state stays paused', () => {
    const { clock, update, arm } = setup();
    arm();
    update({ failed: true });
    update({ failed: false, chunkReady: true });
    expect(playing(clock)).toBe(false);
  });

  it('a pause after autoplay holds: the next ready change does not restart the clock', () => {
    const { clock, update, arm } = setup();
    arm();
    update({ chunkReady: true });
    clock.pause();
    // A seek into a chunk that is not decoded yet toggles chunkReady off and on again.
    update({ chunkReady: false });
    update({ chunkReady: true });
    expect(playing(clock)).toBe(false);
  });

  it('opens paused when the system asks for reduced motion (10.5)', () => {
    const { clock, update, arm } = setup({ systemReducedMotion: true });
    arm();
    update({ chunkReady: true });
    expect(playing(clock)).toBe(false);
  });

  it('starts from 0 when the clock was moved before the data was ready', () => {
    const { clock, update, arm } = setup();
    clock.seek(30);
    arm();
    update({ chunkReady: true });
    expect(playing(clock)).toBe(true);
    expect(clock.snapshot().timeSeconds).toBe(0);
  });
});

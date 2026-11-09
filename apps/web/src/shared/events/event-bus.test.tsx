import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRecordingLogger } from '../logging/testing';
import { createEventBus } from './event-bus';
import {
  claimSimulatedLabel,
  installEventBus,
  setDataModeLabel,
  useBusState,
} from './use-bus';

afterEach(() => {
  installEventBus(null);
});

const GATE = { visible: true, enabled: false, reason: 'UNSAVED_CHANGES' as const };

describe('App_Event_Bus', () => {
  it('replays the last state to a new subscriber', () => {
    const bus = createEventBus(createRecordingLogger());
    expect(bus.set('editor.runGate', GATE)).toBe(true);
    const seen = vi.fn();
    bus.subscribe('editor.runGate', seen);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(seen).toHaveBeenCalledWith(GATE);
  });

  it('delivers events only to current listeners', () => {
    const bus = createEventBus(createRecordingLogger());
    const fn = vi.fn();
    const off = bus.on('realtime.replayReady', fn);
    const payload = {
      runId: 'run-a',
      projectId: 'prj-a',
      correlationId: '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f',
    };
    expect(bus.emit('realtime.replayReady', payload)).toBe(true);
    off();
    expect(bus.emit('realtime.replayReady', payload)).toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('reset() sets realtime.runState and project.active to null and keeps subscriptions', () => {
    const bus = createEventBus(createRecordingLogger());
    bus.setProjectActive({ projectId: 'prj-a' });
    bus.set('editor.runGate', GATE);
    const seen = vi.fn();
    bus.subscribe('project.active', seen);
    seen.mockClear();
    bus.reset();
    expect(bus.get('project.active')).toBeNull();
    expect(bus.get('realtime.runState')).toBeNull();
    expect(bus.get('editor.runGate')).toBeNull();
    expect(seen).toHaveBeenCalledWith(null);
    bus.setProjectActive({ projectId: 'prj-b' });
    expect(seen).toHaveBeenLastCalledWith({ projectId: 'prj-b' });
  });

  it('claimSimulatedLabel release removes only its owner', () => {
    const bus = createEventBus(createRecordingLogger());
    installEventBus(bus);
    const releaseEditor = claimSimulatedLabel('editor');
    claimSimulatedLabel('playback');
    expect(bus.get('labels.simulated')).toEqual(['editor', 'playback']);
    releaseEditor();
    expect(bus.get('labels.simulated')).toEqual(['playback']);
  });

  it('rejects a payload with a token-like extra key without logging its content', () => {
    const logger = createRecordingLogger();
    const bus = createEventBus(logger);
    const accepted = bus.set('editor.runGate', { ...GATE, accessToken: 'SECRET-123' } as never);
    expect(accepted).toBe(false);
    expect(bus.get('editor.runGate')).toBeNull();
    expect(logger.entries).toEqual([
      { level: 'warn', event: 'editor.runGate', failureCategory: 'EVENT_PAYLOAD_INVALID' },
    ]);
    expect(JSON.stringify(logger.entries)).not.toContain('SECRET');
  });

  it('rejects any non-null realtime.runState until the X-13 schema merges', () => {
    const bus = createEventBus(createRecordingLogger());
    expect(bus.set('realtime.runState', { runId: 'run-a' } as never)).toBe(false);
    expect(bus.set('realtime.runState', null)).toBe(true);
  });

  it('useBusState re-renders on set and shows the data-mode claims', () => {
    const bus = createEventBus(createRecordingLogger());
    installEventBus(bus);
    function Probe() {
      const claims = useBusState('labels.dataMode');
      const owners = useBusState('labels.simulated');
      return (
        <p data-testid="out">{`${String(claims.playback)}|${String(claims.realtime)}|${owners.join(',')}`}</p>
      );
    }
    render(<Probe />);
    expect(screen.getByTestId('out').textContent).toBe('null|null|');
    act(() => {
      setDataModeLabel('realtime', 'LIVE');
      claimSimulatedLabel('realtime');
    });
    expect(screen.getByTestId('out').textContent).toBe('null|LIVE|realtime');
    // A realtime claim other than LIVE fails the guard and changes nothing.
    act(() => {
      setDataModeLabel('realtime', 'REPLAY');
    });
    expect(screen.getByTestId('out').textContent).toBe('null|LIVE|realtime');
  });
});

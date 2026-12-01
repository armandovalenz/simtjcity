import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSimulationClock, type SimulationClock } from '@simtj/playback';
import { HELPER_PLAYBACK_LAYERS } from '@simtj/contracts';
import { HelperChatRequestSchema } from '@simtj/contracts';
import { DEFAULT_SWITCHES } from '../scene/SceneControls';
import { createSelectionController } from '../selection/selection-controller';
import { useClearSelectionOnUnmount } from '../selection/use-clear-on-unmount';
import {
  buildReplayHelperValue,
  toHelperLayers,
  useReplayHelperContext,
  validFollowedId,
  validIds,
  type ReplayHelperValue,
  type UseReplayHelperContextInput,
} from './replay-helper-context';

// The shell's `useHelperContext` compares only the fields it knew before DC-52, so `runId` and
// `playback` would not re-register on main yet. This stand-in registers on any content change, the
// way the shell does once its parallel PR lands, and records registrations and removals.
const bridge = vi.hoisted(() => ({
  registrations: [] as unknown[],
  removed: 0,
}));
vi.mock('../../../shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../shared')>()),
  useHelperContext: (value: unknown): void => {
    const key = JSON.stringify(value);
    useEffect(() => {
      bridge.registrations.push(value);
      return () => {
        bridge.removed += 1;
      };
    }, [key]);
  },
}));

const RUN = {
  runId: 'run-1',
  scenarioId: 'scn-1',
  scenarioVersionId: 'v000001',
  networkRevisionId: 'net-1',
  durationSeconds: 600,
};
const ALL_OFF = {
  sceneEnabled: true,
  lanes: false,
  arrows: false,
  signals: false,
  congestion: false,
  pedestrians: false,
};

describe('toHelperLayers and the Buildings switch', () => {
  it('never reports buildings: HELPER_PLAYBACK_LAYERS is a closed set without it', () => {
    expect((HELPER_PLAYBACK_LAYERS as readonly string[]).includes('buildings')).toBe(false);
    // The view spreads its scene switches (buildings included) into the layer state.
    const state = {
      sceneEnabled: true,
      ...DEFAULT_SWITCHES,
      congestion: true,
      pedestrians: true,
    };
    const layers = toHelperLayers(state);
    expect(layers as string[]).not.toContain('buildings');
    expect(layers).toEqual([...HELPER_PLAYBACK_LAYERS]);
    const off = { ...state, buildings: false };
    expect(toHelperLayers(off)).toEqual(layers);
  });
});
describe('toHelperLayers', () => {
  it('maps the scene switches, congestion and pedestrians to DC-52 ids in contract order', () => {
    expect(toHelperLayers({ ...ALL_OFF, lanes: true, signals: true, congestion: true })).toEqual([
      'congestion',
      'lanes',
      'signals',
    ]);
    expect(
      toHelperLayers({
        sceneEnabled: true,
        lanes: true,
        arrows: true,
        signals: true,
        congestion: true,
        pedestrians: true,
      }),
    ).toEqual([...HELPER_PLAYBACK_LAYERS]);
  });
  it('drops the scene groups while the scene is not mounted', () => {
    expect(
      toHelperLayers({ ...ALL_OFF, sceneEnabled: false, lanes: true, pedestrians: true }),
    ).toEqual(['pedestrians']);
  });
});

describe('validFollowedId', () => {
  it('keeps a SUMO id and drops anything else', () => {
    expect(validFollowedId('veh-12')).toBe('veh-12');
    expect(validFollowedId('has space')).toBeUndefined();
    expect(validFollowedId(null)).toBeUndefined();
    expect(validFollowedId(undefined)).toBeUndefined();
  });
});

describe('buildReplayHelperValue', () => {
  const sample = { simTimeSeconds: 42, playbackRate: 2, paused: false };
  it('carries the ids and the playback state', () => {
    expect(
      buildReplayHelperValue({
        run: RUN,
        sample,
        view: '3D',
        mode: 'REPLAY',
        layers: ['congestion', 'lanes'],
        followedVehicleId: 'veh-7',
      }),
    ).toEqual({
      networkRevisionId: 'net-1',
      runId: 'run-1',
      scenarioId: 'scn-1',
      scenarioVersionId: 'v000001',
      playback: {
        mode: 'REPLAY',
        view: '3D',
        simTimeSeconds: 42,
        durationSeconds: 600,
        playbackRate: 2,
        paused: false,
        layers: ['congestion', 'lanes'],
        followedVehicleId: 'veh-7',
      },
    });
  });
  it('omits followedVehicleId when nothing is followed', () => {
    const v = buildReplayHelperValue({ run: RUN, sample, view: '2D', mode: 'REPLAY', layers: [] });
    expect(v.playback).not.toHaveProperty('followedVehicleId');
    expect(v.playback?.view).toBe('2D');
  });
  it('registers only the ids without a clock sample', () => {
    const v = buildReplayHelperValue({
      run: RUN,
      sample: null,
      view: '3D',
      mode: 'LIVE',
      layers: [],
    });
    expect(v.playback).toBeUndefined();
    expect(v.runId).toBe('run-1');
  });
  it('never registers a version without its scenario', () => {
    const v = buildReplayHelperValue({
      run: { ...RUN, scenarioId: '' },
      sample,
      view: '3D',
      mode: 'REPLAY',
      layers: [],
    });
    expect(v.scenarioVersionId).toBeUndefined();
  });
  it('registers nothing without a run', () => {
    expect(
      buildReplayHelperValue({ run: null, sample, view: '3D', mode: 'REPLAY', layers: [] }),
    ).toEqual({});
  });
});

describe('useReplayHelperContext', () => {
  let clock: SimulationClock;
  beforeEach(() => {
    vi.useFakeTimers();
    bridge.registrations.length = 0;
    bridge.removed = 0;
    clock = createSimulationClock({ durationSeconds: 600 });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  function Probe(p: { input: Partial<UseReplayHelperContextInput> }): ReactElement {
    useReplayHelperContext({
      run: RUN,
      clock,
      view: '3D',
      mode: 'REPLAY',
      layers: [],
      ...p.input,
    });
    return <div />;
  }
  const mount = (input: Partial<UseReplayHelperContextInput> = {}) =>
    render(
      <>
        <Probe input={input} />
      </>,
    );
  const registrations = bridge.registrations as ReplayHelperValue[];
  const last = (): ReplayHelperValue | undefined => registrations[registrations.length - 1];

  it('registers ids, view, mode, layers and the followed vehicle', () => {
    mount({ layers: ['congestion', 'signals'], readFollowedVehicleId: () => 'veh-3' });
    expect(last()).toMatchObject({
      runId: 'run-1',
      scenarioId: 'scn-1',
      scenarioVersionId: 'v000001',
      networkRevisionId: 'net-1',
      playback: {
        mode: 'REPLAY',
        view: '3D',
        simTimeSeconds: 0,
        durationSeconds: 600,
        playbackRate: 1,
        paused: true,
        layers: ['congestion', 'signals'],
        followedVehicleId: 'veh-3',
      },
    });
  });

  it('publishes the sim time about once a second while playing', () => {
    mount();
    const before = registrations.length;
    act(() => {
      clock.play();
    });
    const afterPlay = registrations.length;
    expect(afterPlay).toBeGreaterThan(before);
    expect(last()?.playback?.paused).toBe(false);
    // 5 s of wall time with frame-sized advances: the registrations do not follow the frames.
    for (let i = 0; i < 300; i += 1) {
      act(() => {
        clock.advance(1 / 60);
        vi.advanceTimersByTime(1000 / 60);
      });
    }
    const updates = registrations.length - afterPlay;
    expect(updates).toBeGreaterThanOrEqual(4);
    expect(updates).toBeLessThanOrEqual(6);
    expect(last()?.playback?.simTimeSeconds).toBeGreaterThanOrEqual(4);
  });

  it('publishes at once on pause and on seek', () => {
    mount();
    act(() => {
      clock.play();
    });
    act(() => {
      clock.seek(120);
    });
    expect(last()?.playback?.simTimeSeconds).toBe(120);
    act(() => {
      clock.pause();
    });
    expect(last()?.playback?.paused).toBe(true);
    const n = registrations.length;
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(registrations.length).toBe(n);
    act(() => {
      clock.seek(300);
    });
    expect(last()?.playback?.simTimeSeconds).toBe(300);
  });

  it('publishes a speed change at once', () => {
    mount();
    act(() => {
      clock.setSpeed(4);
    });
    expect(last()?.playback?.playbackRate).toBe(4);
  });

  it('does not re-register when nothing observable changed', () => {
    const view = mount();
    const n = registrations.length;
    view.rerender(
      <>
        <Probe input={{ run: { ...RUN }, layers: [] }} />
      </>,
    );
    expect(registrations.length).toBe(n);
  });

  it('clears the registration on unmount and stops the timer', () => {
    const view = mount();
    act(() => {
      clock.play();
    });
    view.unmount();
    // Every registration made was removed: nothing stays registered after unmount.
    expect(bridge.removed).toBe(bridge.registrations.length);
    const n = registrations.length;
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(registrations.length).toBe(n);
  });

  it('registers the ids without playback when there is no clock', () => {
    mount({ clock: null });
    expect(last()?.runId).toBe('run-1');
    expect(last()?.playback).toBeUndefined();
  });
});

describe('selection and focus registration (DC-53)', () => {
  const sample = { simTimeSeconds: 42, playbackRate: 1, paused: true };
  const FOCUS = {
    center: [-117.01, 32.51] as [number, number],
    zoom: 16,
    bearing: 30,
    pitch: 55,
    bounds: [-117.02, 32.5, -117.0, 32.52] as [number, number, number, number],
  };

  it('carries the selected ids of each kind and the focus, always with networkRevisionId', () => {
    const v = buildReplayHelperValue({
      run: RUN,
      sample,
      view: '3D',
      mode: 'REPLAY',
      layers: [],
      selection: { edgeIds: ['e1', 'e2'], junctionIds: ['j1'], signalIds: ['tls-1'] },
      focus: FOCUS,
    });
    expect(v).toMatchObject({
      networkRevisionId: 'net-1',
      runId: 'run-1',
      selectedEdgeIds: ['e1', 'e2'],
      selectedJunctionIds: ['j1'],
      selectedSignalIds: ['tls-1'],
      focus: FOCUS,
    });
    // The playback registration is untouched.
    expect(v.playback).toMatchObject({ view: '3D', simTimeSeconds: 42 });
  });

  it('registers empty lists after a clear, so a stale selection is not kept', () => {
    const v = buildReplayHelperValue({
      run: RUN,
      sample,
      view: '2D',
      mode: 'REPLAY',
      layers: [],
      selection: { edgeIds: [], junctionIds: [], signalIds: [] },
    });
    expect(v.selectedEdgeIds).toEqual([]);
    expect(v.selectedSignalIds).toEqual([]);
    expect(v).not.toHaveProperty('focus');
  });

  it('drops ids the contract would reject and caps each list at 50', () => {
    expect(validIds(['ok', 'has space', '', 'also-ok'])).toEqual(['ok', 'also-ok']);
    const many = Array.from({ length: 80 }, (_, i) => `e${String(i)}`);
    expect(validIds(many)).toHaveLength(50);
  });

  it('is a valid HelperChatRequest context, for 2D and 3D alike', () => {
    for (const view of ['2D', '3D'] as const) {
      const v = buildReplayHelperValue({
        run: RUN,
        sample,
        view,
        mode: 'REPLAY',
        layers: [],
        selection: { edgeIds: ['e1'], junctionIds: ['j1'], signalIds: ['tls-1'] },
        focus: FOCUS,
      });
      const parsed = HelperChatRequestSchema.safeParse({
        projectId: 'prj-abc123',
        scenarioId: v.scenarioId,
        scenarioVersionId: v.scenarioVersionId,
        runId: v.runId,
        networkRevisionId: v.networkRevisionId,
        sessionId: 'a'.repeat(32),
        idempotencyKey: 'k'.repeat(16),
        message: 'What did I select?',
        locale: 'en-US',
        context: {
          selectedEdgeIds: v.selectedEdgeIds,
          selectedJunctionIds: v.selectedJunctionIds,
          selectedSignalIds: v.selectedSignalIds,
          selectedTransitRouteIds: [],
          playback: v.playback,
          focus: v.focus,
        },
      });
      if (!parsed.success) throw new Error(JSON.stringify(parsed.error.issues));
      expect(parsed.success).toBe(true);
    }
  });
});

describe('useReplayHelperContext with a selection store', () => {
  let clock: SimulationClock;
  beforeEach(() => {
    vi.useFakeTimers();
    bridge.registrations.length = 0;
    bridge.removed = 0;
    clock = createSimulationClock({ durationSeconds: 600 });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  const registrations = bridge.registrations as ReplayHelperValue[];
  const last = (): ReplayHelperValue | undefined => registrations[registrations.length - 1];

  it('re-registers when the selection changes and when the focus is published, not otherwise', () => {
    const selection = createSelectionController();
    function Probe(): ReactElement {
      useReplayHelperContext({
        run: RUN,
        clock,
        view: '3D',
        mode: 'REPLAY',
        layers: [],
        selection,
      });
      return <div />;
    }
    render(<Probe />);
    expect(last()).toMatchObject({
      selectedEdgeIds: [],
      selectedJunctionIds: [],
      selectedSignalIds: [],
    });
    const n = registrations.length;
    act(() => {
      selection.select({ kind: 'edge', id: 'e1' }, false);
      selection.select({ kind: 'signal', id: 'tls-1' }, true);
    });
    expect(last()).toMatchObject({ selectedEdgeIds: ['e1'], selectedSignalIds: ['tls-1'] });
    // A hover-like change that leaves the ids alone (the active item) does not re-register.
    const m = registrations.length;
    expect(m).toBeGreaterThan(n);
    act(() => {
      selection.setActive({ kind: 'edge', id: 'e1' });
    });
    expect(registrations.length).toBe(m);
    act(() => {
      selection.setFocus({ center: [-117, 32.5], zoom: 15 });
    });
    expect(last()?.focus).toEqual({ center: [-117, 32.5], zoom: 15 });
    expect(last()).toMatchObject({ networkRevisionId: 'net-1', selectedEdgeIds: ['e1'] });
  });

  it('unmount drops every registration and clears the selection', () => {
    const selection = createSelectionController();
    function Probe(): ReactElement {
      useReplayHelperContext({
        run: RUN,
        clock,
        view: '2D',
        mode: 'REPLAY',
        layers: [],
        selection,
      });
      useClearSelectionOnUnmount(selection);
      return <div />;
    }
    const view = render(<Probe />);
    act(() => {
      selection.select({ kind: 'junction', id: 'j1' }, false);
      selection.setFocus({ center: [-117, 32.5], zoom: 15 });
    });
    expect(selection.snapshot().ids.junctions).toEqual(['j1']);
    view.unmount();
    expect(bridge.removed).toBe(bridge.registrations.length);
    expect(selection.snapshot().ids).toEqual({ edges: [], junctions: [], signals: [] });
    expect(selection.snapshot().focus).toBeNull();
    expect(selection.snapshot().active).toBeNull();
  });
});

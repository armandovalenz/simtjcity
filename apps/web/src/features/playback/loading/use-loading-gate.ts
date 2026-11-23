// Loading_Overlay state (Requirement 26). Turns what the view already knows (the chunk loader, the
// vehicle and people model states) into the steps of a dialog, its displayed progress, the "Show now"
// timer and the flavour line. The rules themselves are pure and live in `@simtj/playback`
// (`loading-progress.ts`, Properties 39 and 40); this file only wires them to React and to timers.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  LOADING_FLAVOUR_INTERVAL_MS,
  LOADING_SKIP_AFTER_MS,
  advanceProgress,
  allStepsFinished,
  flavourIndexAt,
  flavourOrder,
  type LoadProgress,
  type LoadStep,
  type LoadStepId,
} from '@simtj/playback';
import type { ChunkProgress } from '../chunks/chunk-loader';
import { FLAVOUR_KEYS } from './loading-catalog';

/** The subset of `ModelsState` and `PedestrianModelsState` the dialog reads. */
export interface ModelsLoadView {
  status: 'loading' | 'ready' | 'fallback';
  loaded: number;
  failed: number;
  loadedBytes?: number;
  totalBytes?: number | null;
}

/** The replay-data step: `done` once the chunk for the current time is decoded (26.1). */
export function replayStep(i: {
  started: boolean;
  chunkReady: boolean;
  bytes: ChunkProgress | null;
}): LoadStep {
  const loaded = i.bytes?.loadedBytes ?? 0;
  const total = i.bytes?.totalBytes ?? null;
  if (i.chunkReady) {
    return { id: 'replay', status: 'done', loadedBytes: loaded, totalBytes: total ?? loaded };
  }
  return {
    id: 'replay',
    status: i.started ? 'active' : 'pending',
    loadedBytes: loaded,
    totalBytes: total,
  };
}

/**
 * The vehicles or people step from the layer's model state. `knownTotal` is the manifest size of the
 * files the load will fetch, used until the layer reports its own.
 */
export function modelsStep(
  id: Extract<LoadStepId, 'vehicles' | 'people'>,
  state: ModelsLoadView | null,
  knownTotal: number | null,
): LoadStep {
  if (state === null) return { id, status: 'pending', loadedBytes: 0, totalBytes: knownTotal };
  const total = state.totalBytes ?? knownTotal;
  const loaded = Math.max(0, state.loadedBytes ?? 0);
  if (state.status === 'loading') {
    return { id, status: 'active', loadedBytes: loaded, totalBytes: total };
  }
  // `fallback` with a failure and no model: nothing loaded. Without a failure the models are off.
  if (state.status === 'fallback' && state.failed !== 0) {
    return { id, status: 'failed', loadedBytes: loaded, totalBytes: total };
  }
  return { id, status: 'done', loadedBytes: total ?? loaded, totalBytes: total ?? loaded };
}

/** True when the load ended with no model at all (the boxes or plain figures are drawn). */
export const modelsFailed = (state: ModelsLoadView | null): boolean =>
  state !== null && state.status === 'fallback' && state.failed !== 0;

export interface OverlaySession {
  visible: boolean;
  progress: LoadProgress;
  canSkip: boolean;
  skip: () => void;
  skipped: boolean;
  flavourIndex: number;
  /** The dialog closed because every step finished (not because of "Show now"). */
  finishedNow: boolean;
}

/**
 * One dialog. `active` says the gate applies now (a replay is opening, or the people toggle is on);
 * `steps` are its steps. The dialog is visible while active, not skipped and not every step finished.
 * Time enters only through the injected timers, so tests drive it with fake timers.
 */
export function useOverlaySession(o: {
  active: boolean;
  steps: readonly LoadStep[];
  seed: string;
}): OverlaySession {
  const [skipped, setSkipped] = useState(false);
  const [canSkip, setCanSkip] = useState(false);
  const [tick, setTick] = useState(0);
  const finished = allStepsFinished(o.steps);
  const visible = o.active && !finished && !skipped;

  // A new session (the gate applied again) starts without a skip and from progress 0.
  useEffect(() => {
    if (!o.active) {
      setSkipped(false);
      setCanSkip(false);
      setTick(0);
    }
  }, [o.active]);

  useEffect(() => {
    if (!visible) {
      setCanSkip(false);
      return undefined;
    }
    const id = setTimeout(() => {
      setCanSkip(true);
    }, LOADING_SKIP_AFTER_MS);
    return () => {
      clearTimeout(id);
    };
  }, [visible]);

  useEffect(() => {
    if (!visible) return undefined;
    const id = setInterval(() => {
      setTick((n) => n + 1);
    }, LOADING_FLAVOUR_INTERVAL_MS);
    return () => {
      clearInterval(id);
    };
  }, [visible]);

  const order = useMemo(() => flavourOrder(o.seed, FLAVOUR_KEYS.length), [o.seed]);

  // Progress: the displayed value never goes back within one showing of the dialog (Property 39).
  const shown = useRef(0);
  if (!visible && !finished) shown.current = 0;
  const progress = advanceProgress(shown.current, o.steps);
  shown.current = progress.fraction;

  return {
    visible,
    progress,
    canSkip: visible && canSkip,
    skip: () => {
      setSkipped(true);
    },
    skipped: o.active && skipped,
    flavourIndex: flavourIndexAt(order, tick),
    finishedNow: o.active && finished,
  };
}

/** Calls `onChange` once per transition of `visible`, with the value it changed to. */
export function useTransition(visible: boolean, onChange: (visible: boolean) => void): void {
  const previous = useRef(false);
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => {
    if (previous.current === visible) return;
    previous.current = visible;
    latest.current(visible);
  }, [visible]);
}

// PlaybackLoadingGate (Requirement 26): the Loading_Overlay of the 3D view, with its gate.
//
// Main dialog (26.1): covers the map from the moment a replay opens until (a) the chunk for the
// current time is decoded and (b) the vehicle model library finished, loaded or failed. It holds the
// Simulation_Clock while it is up. LIVE never sets `replayActive`, so telemetry is not gated by
// vehicle models. Compact dialog (26.1): the same dialog while the people toggle loads the people
// subset and the dog. Seeking never reaches this component: the chunk step is latched once done.
//
// Failure (26.7): the dialog closes, the boxes or plain figures stay, and one non-blocking line says
// so, through the replay Snackbar (`onModelsFailed`, shown silent) and one Live_Region announcement.
//
// Z-order (decision): the overlay sits above the floating panels, player bar and snackbars (z-40).
// Only the status chips (z-50, pointer-events none) stay above it, so LIVE / REPLAY stays visible.
// While it is up it covers the controls and blocks pointer input to them; the clock is held, so
// nothing they do can move the replay. When it closes they are exactly as the user left them: the
// gate keeps no state of theirs.
import { useEffect, useMemo, useRef, type ReactElement } from 'react';
import type { LoadStep, SimulationClock } from '@simtj/playback';
import { announce, useT } from '../../../shared';
import type { ChunkProgress } from '../chunks/chunk-loader';
import { peopleLibraryBytes, vehicleLibraryBytes } from '../models/model-bytes';
import { LoadingOverlay } from './LoadingOverlay';
import {
  modelsFailed,
  modelsStep,
  replayStep,
  useOverlaySession,
  useTransition,
  type ModelsLoadView,
} from './use-loading-gate';

export interface PlaybackLoadingGateProps {
  runId: string | null;
  /** A replay is opening or open in REPLAY mode. Never true in LIVE mode. */
  replayActive: boolean;
  /** The chunk loader exists and has started to open the run. */
  loaderStarted: boolean;
  /** The chunk for the current time is decoded. */
  chunkReady: boolean;
  chunkBytes: ChunkProgress | null;
  vehicleModels: ModelsLoadView | null;
  /** The people toggle is on and the plan has figures; carries the files the load will fetch. */
  people: { files: readonly { file: string }[]; withDog: boolean } | null;
  pedestrianModels: ModelsLoadView | null;
  reducedMotion: boolean;
  clock: Pick<SimulationClock, 'setHeld'> | null;
  /** Gives keyboard focus back to the map when the dialog closes with focus inside it. */
  restoreFocus: () => void;
  /** Shows the non-blocking "simple shapes" line; the gate has already announced it once. */
  onModelsFailed: (text: string) => void;
  /** Tells the view whether any loading dialog is up, so the vehicle pill stays out of its way (29.1). */
  onVisibleChange?: (visible: boolean) => void;
}

export function PlaybackLoadingGate(p: PlaybackLoadingGateProps): ReactElement | null {
  const t = useT();
  const seed = p.runId ?? '';

  // The chunk step is latched: a seek that needs another chunk never reopens the dialog (26.1).
  const replayDone = useRef(false);
  if (p.chunkReady) replayDone.current = true;
  const vehicleTotal = useMemo(() => vehicleLibraryBytes(), []);
  const mainSteps: LoadStep[] = [
    replayStep({
      started: p.loaderStarted,
      chunkReady: replayDone.current,
      bytes: p.chunkBytes,
    }),
    modelsStep('vehicles', p.vehicleModels, vehicleTotal),
  ];
  const main = useOverlaySession({ active: p.replayActive, steps: mainSteps, seed });

  const peopleTotal = useMemo(
    () => (p.people === null ? null : peopleLibraryBytes(p.people.files, p.people.withDog)),
    [p.people],
  );
  const peopleSteps: LoadStep[] = [modelsStep('people', p.pedestrianModels, peopleTotal)];
  const people = useOverlaySession({
    active: p.people !== null,
    steps: peopleSteps,
    seed: `${seed}|people`,
  });

  const anyVisible = main.visible || people.visible;
  const { onVisibleChange } = p;
  useEffect(() => {
    onVisibleChange?.(anyVisible);
  }, [anyVisible, onVisibleChange]);
  // The clock does not start before the gate opens (26.1).
  const { clock } = p;
  useEffect(() => {
    clock?.setHeld(main.visible);
    return () => {
      clock?.setHeld(false);
    };
  }, [clock, main.visible]);

  // Announcements (26.9): one at the start and one at the end of each dialog, none per flavour line.
  const failed = modelsFailed(p.vehicleModels) || modelsFailed(p.pedestrianModels);
  const failureAnnounced = useRef(false);
  const focusInside = useRef(false);
  const close = (
    done: 'playback.loading.announce.done' | 'playback.loading.announce.peopleDone',
    s: typeof main,
  ) => {
    if (focusInside.current) {
      focusInside.current = false;
      p.restoreFocus();
    }
    if (s.skipped) announce(t('playback.loading.skipHint'));
    else if (s.finishedNow) {
      if (failed) {
        failureAnnounced.current = true;
        announce(t('playback.loading.modelsFailed'));
      } else announce(t(done));
    }
  };
  useTransition(main.visible, (visible) => {
    if (visible) announce(t('playback.loading.announce.start'));
    else close('playback.loading.announce.done', main);
  });
  useTransition(people.visible, (visible) => {
    if (visible) announce(t('playback.loading.announce.peopleStart'));
    else close('playback.loading.announce.peopleDone', people);
  });
  // A failure that arrives after the dialog is gone (for example after "Show now") is said once.
  useEffect(() => {
    if (!failed || main.visible || people.visible || failureAnnounced.current) return;
    failureAnnounced.current = true;
    announce(t('playback.loading.modelsFailed'));
  }, [failed, main.visible, people.visible, t]);

  const failureShown = useRef(false);
  const { onModelsFailed } = p;
  const failedText = t('playback.loading.modelsFailed');
  useEffect(() => {
    if (!failed || failureShown.current) return;
    failureShown.current = true;
    onModelsFailed(failedText);
  }, [failed, failedText, onModelsFailed]);
  const onFocusInside = (inside: boolean): void => {
    focusInside.current = inside;
  };
  return (
    <>
      {main.visible ? (
        <LoadingOverlay
          steps={mainSteps}
          progress={main.progress}
          flavourIndex={main.flavourIndex}
          reducedMotion={p.reducedMotion}
          canSkip={main.canSkip}
          onSkip={main.skip}
          onFocusInside={onFocusInside}
        />
      ) : people.visible ? (
        <LoadingOverlay
          compact
          steps={peopleSteps}
          progress={people.progress}
          flavourIndex={people.flavourIndex}
          reducedMotion={p.reducedMotion}
          canSkip={people.canSkip}
          onSkip={people.skip}
          onFocusInside={onFocusInside}
        />
      ) : null}
    </>
  );
}

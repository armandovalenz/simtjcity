// Playback_Controls (Requirement 10). Native buttons, a range input and a select; keyboard map on the
// controls container; one announcement per user action and none on clock ticks (10.4). Time text is
// refreshed at 4 Hz (10.3). The focus ring is the shell's global `:focus-visible` rule over the
// `--focus-ring` token: this component never overrides the outline (10.8).
import { useEffect, useReducer, useRef, type KeyboardEvent, type ReactElement } from 'react';
import {
  formatSimTime,
  PLAYBACK_SPEEDS,
  type ClockSnapshot,
  type SimulationClock,
} from '@simtj/playback';
import { Button, CONTROL_CLASS, cx, useT } from '../../../shared';
import { useReplayT } from '../replay/replay-catalog';
import { changeSpeed, runKeyAction, toggleRepeat, togglePlay } from './actions';
import { keyToAction } from './keymap';

export interface PlaybackControlsProps {
  clock: Pick<
    SimulationClock,
    'play' | 'pause' | 'seek' | 'setSpeed' | 'step' | 'snapshot' | 'subscribe' | 'setLoop'
  >;
  sampleIntervalSeconds: number;
  /** Chunk index the clock is waiting for (8.9), or `null`. */
  waitingChunkIndex: number | null;
  /** Refresh period of the time text; 250 ms = 4 Hz. */
  refreshMs?: number;
  /** Called after every seek, scrub or step, so the camera cuts and Pedestrian_Time resyncs (22.9, 23.25). */
  onSeek?: () => void;
}

export function PlaybackControls({
  clock,
  sampleIntervalSeconds,
  waitingChunkIndex,
  refreshMs = 250,
  onSeek,
}: PlaybackControlsProps): ReactElement {
  const t = useT();
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const snapshotRef = useRef<ClockSnapshot>(clock.snapshot());

  useEffect(() => {
    const refresh = (): void => {
      snapshotRef.current = clock.snapshot();
      rerender();
    };
    const off = clock.subscribe(refresh);
    const id = setInterval(refresh, refreshMs);
    refresh();
    return () => {
      off();
      clearInterval(id);
    };
  }, [clock, refreshMs]);

  const s = snapshotRef.current;

  const rt = useReplayT();
  const text = { t, rt };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    const action = keyToAction(e);
    if (action === null) return;
    // Mapped keys only; a mapped arrow replaces the native range step (10.2).
    e.preventDefault();
    runKeyAction(clock, action, text);
    if (action.kind === 'step' || action.kind === 'seekBy') onSeek?.();
  };

  return (
    <div
      role="group"
      aria-label={t('playback.controls.label')}
      onKeyDown={onKeyDown}
      className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-raised p-3"
    >
      <Button
        variant="primary"
        onClick={() => {
          togglePlay(clock, text);
        }}
      >
        {s.playIntent ? t('playback.pause') : t('playback.play')}
      </Button>
      <Button
        onClick={() => {
          clock.step(-1);
          onSeek?.();
        }}
      >
        {t('playback.stepBack')}
      </Button>
      <Button
        onClick={() => {
          clock.step(1);
          onSeek?.();
        }}
      >
        {t('playback.stepForward')}
      </Button>
      <label className="flex min-w-48 flex-1 items-center gap-2 text-sm font-medium text-on-surface">
        {t('playback.simTime')}
        <input
          type="range"
          className="min-w-0 flex-1 accent-primary"
          min={0}
          max={s.durationSeconds}
          step={sampleIntervalSeconds}
          value={s.timeSeconds}
          onChange={(e) => {
            clock.seek(Number(e.currentTarget.value));
            onSeek?.();
          }}
        />
      </label>
      <span className="font-mono text-sm tabular-nums text-on-surface">
        {t('playback.timeOf', {
          time: formatSimTime(s.timeSeconds),
          duration: formatSimTime(s.durationSeconds),
        })}
      </span>
      <label className="flex items-center gap-2 text-sm font-medium text-on-surface">
        {t('playback.speed')}
        <select
          className={cx(CONTROL_CLASS, 'w-auto')}
          value={s.speed}
          onChange={(e) => {
            changeSpeed(clock, Number(e.currentTarget.value), text);
          }}
        >
          {PLAYBACK_SPEEDS.map((speed) => (
            <option key={speed} value={speed}>
              {t('playback.speedValue', { speed: String(speed) })}
            </option>
          ))}
        </select>
      </label>
      <Button
        aria-pressed={s.loop}
        onClick={() => {
          toggleRepeat(clock, text);
        }}
      >
        {rt('repeat')}
      </Button>
      {waitingChunkIndex !== null ? (
        <p role="status" className="m-0 w-full text-sm text-muted">
          {t('playback.loadingChunk', { index: String(waitingChunkIndex) })}
        </p>
      ) : null}
    </div>
  );
}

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
import { announce, Button, CONTROL_CLASS, cx, useT } from '../../../shared';
import { keyToAction, type KeyAction } from './keymap';

export interface PlaybackControlsProps {
  clock: Pick<
    SimulationClock,
    'play' | 'pause' | 'seek' | 'setSpeed' | 'step' | 'snapshot' | 'subscribe'
  >;
  sampleIntervalSeconds: number;
  /** Chunk index the clock is waiting for (8.9), or `null`. */
  waitingChunkIndex: number | null;
  /** Refresh period of the time text; 250 ms = 4 Hz. */
  refreshMs?: number;
}

export function PlaybackControls({
  clock,
  sampleIntervalSeconds,
  waitingChunkIndex,
  refreshMs = 250,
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

  const togglePlay = (): void => {
    if (clock.snapshot().playIntent) {
      clock.pause();
      announce(t('playback.announce.paused'));
    } else {
      clock.play();
      announce(t('playback.announce.playing', { speed: String(clock.snapshot().speed) }));
    }
  };
  const changeSpeed = (speed: number): void => {
    if (clock.setSpeed(speed).ok) announce(t('playback.announce.speed', { speed: String(speed) }));
  };
  const run = (action: KeyAction): void => {
    switch (action.kind) {
      case 'togglePlay':
        togglePlay();
        break;
      case 'step':
        clock.step(action.dir);
        break;
      case 'seekBy':
        clock.seek(clock.snapshot().timeSeconds + action.seconds);
        break;
      case 'speed': {
        const index = PLAYBACK_SPEEDS.indexOf(clock.snapshot().speed);
        const next = PLAYBACK_SPEEDS[index + action.dir];
        if (next !== undefined) changeSpeed(next);
        break;
      }
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    const action = keyToAction(e);
    if (action === null) return;
    // Mapped keys only; a mapped arrow replaces the native range step (10.2).
    e.preventDefault();
    run(action);
  };

  return (
    <div
      role="group"
      aria-label={t('playback.controls.label')}
      onKeyDown={onKeyDown}
      className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-raised p-3"
    >
      <Button variant="primary" onClick={togglePlay}>
        {s.playIntent ? t('playback.pause') : t('playback.play')}
      </Button>
      <Button
        onClick={() => {
          clock.step(-1);
        }}
      >
        {t('playback.stepBack')}
      </Button>
      <Button
        onClick={() => {
          clock.step(1);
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
            changeSpeed(Number(e.currentTarget.value));
          }}
        >
          {PLAYBACK_SPEEDS.map((speed) => (
            <option key={speed} value={speed}>
              {t('playback.speedValue', { speed: String(speed) })}
            </option>
          ))}
        </select>
      </label>
      {waitingChunkIndex !== null ? (
        <p role="status" className="m-0 w-full text-sm text-muted">
          {t('playback.loadingChunk', { index: String(waitingChunkIndex) })}
        </p>
      ) : null}
    </div>
  );
}

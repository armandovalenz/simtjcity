// Playback_Controls (Requirement 10). Native buttons, a range input and a select; keyboard map on the
// controls container; one announcement per user action and none on clock ticks (10.4). Time text is
// refreshed at 4 Hz (10.3). The focus ring is the shell's global `:focus-visible` rule over the
// `--focus-ring` token: this component never overrides the outline (10.8).
//
// Four groups: (1) Play or Pause, Step back, Step forward, Restart; (2) the timeline and the current
// and total time; (3) speed and Repeat; (4) an optional trailing slot (Fullscreen in the 3D view). The
// `overlay` variant floats over the map frame; `inline` keeps the card used around the 2D map. Both
// drive the one Simulation_Clock they are given: there is no second clock.
import {
  useEffect,
  useReducer,
  useRef,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  formatSimTime,
  PLAYBACK_SPEEDS,
  type ClockSnapshot,
  type SimulationClock,
} from '@simtj/playback';
import { CONTROL_CLASS, cx, useT } from '../../../shared';
import { useReplayT } from '../replay/replay-catalog';
import { ICON_BUTTON, PRIMARY_ICON_BUTTON, SURFACE, TEXT_BUTTON } from '../ui/classes';
import { Icon } from '../ui/icons';
import { useOverlayT } from '../ui/overlay-catalog';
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
  /** Called after every seek, scrub, step or restart, so the camera cuts and Pedestrian_Time resyncs (22.9, 23.25). */
  onSeek?: () => void;
  /** `overlay` floats at the bottom of the map frame; `inline` (default) is a card in the page flow. */
  variant?: 'inline' | 'overlay';
  /** Called after the user changed the speed (the clock accepted it), for a snackbar. */
  onSpeedChange?: (speed: number) => void;
  /** The fourth group, for example the Fullscreen button. */
  trailing?: ReactNode;
}

export function PlaybackControls({
  clock,
  sampleIntervalSeconds,
  waitingChunkIndex,
  refreshMs = 250,
  onSeek,
  variant = 'inline',
  onSpeedChange,
  trailing,
}: PlaybackControlsProps): ReactElement {
  const t = useT();
  const ot = useOverlayT();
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
  const overlay = variant === 'overlay';
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    const action = keyToAction(e);
    if (action === null) return;
    // Mapped keys only; a mapped arrow replaces the native range step (10.2).
    e.preventDefault();
    runKeyAction(clock, action, text);
    if (action.kind === 'step' || action.kind === 'seekBy') onSeek?.();
  };
  const timeText = t('playback.timeOf', {
    time: formatSimTime(s.timeSeconds),
    duration: formatSimTime(s.durationSeconds),
  });
  const playLabel = s.playIntent ? t('playback.pause') : t('playback.play');
  return (
    <div
      role="group"
      aria-label={t('playback.controls.label')}
      data-variant={variant}
      onKeyDown={onKeyDown}
      className={cx(
        overlay
          ? cx(SURFACE, 'absolute inset-x-3 bottom-8 z-20 px-3 py-2')
          : 'mt-3 rounded-lg border border-line bg-raised p-3',
        'flex flex-wrap items-center gap-x-4 gap-y-2',
      )}
    >
      <div
        role="group"
        aria-label={ot('ui.player.groupMain')}
        className="flex shrink-0 items-center gap-1.5"
      >
        <button
          type="button"
          className={PRIMARY_ICON_BUTTON}
          aria-label={playLabel}
          title={playLabel}
          onClick={() => {
            togglePlay(clock, text);
          }}
        >
          <Icon name={s.playIntent ? 'pause' : 'play'} size={22} />
        </button>
        <button
          type="button"
          className={ICON_BUTTON}
          aria-label={t('playback.stepBack')}
          title={t('playback.stepBack')}
          onClick={() => {
            clock.step(-1);
            onSeek?.();
          }}
        >
          <Icon name="stepBack" />
        </button>
        <button
          type="button"
          className={ICON_BUTTON}
          aria-label={t('playback.stepForward')}
          title={t('playback.stepForward')}
          onClick={() => {
            clock.step(1);
            onSeek?.();
          }}
        >
          <Icon name="stepForward" />
        </button>
        <button
          type="button"
          className={ICON_BUTTON}
          aria-label={ot('ui.player.restart')}
          title={ot('ui.player.restart')}
          onClick={() => {
            clock.seek(0);
            onSeek?.();
          }}
        >
          <Icon name="restart" />
        </button>
      </div>
      <div
        role="group"
        aria-label={ot('ui.player.groupTime')}
        className="flex min-w-48 flex-1 items-center gap-3"
      >
        <input
          type="range"
          aria-label={t('playback.simTime')}
          aria-valuetext={timeText}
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
        <span className="shrink-0 font-mono text-sm tabular-nums text-on-surface">{timeText}</span>
        {waitingChunkIndex !== null ? (
          <p
            role="status"
            className={cx('m-0 text-sm text-muted', overlay ? 'shrink-0 text-xs' : 'w-full')}
          >
            {t('playback.loadingChunk', { index: String(waitingChunkIndex) })}
          </p>
        ) : null}
      </div>
      <div
        role="group"
        aria-label={ot('ui.player.groupSpeed')}
        className="flex shrink-0 items-center gap-2"
      >
        <select
          aria-label={t('playback.speed')}
          title={t('playback.speed')}
          className={cx(CONTROL_CLASS, 'w-auto')}
          value={s.speed}
          onChange={(e) => {
            const speed = Number(e.currentTarget.value);
            const before = clock.snapshot().speed;
            changeSpeed(clock, speed, text);
            if (clock.snapshot().speed !== before) onSpeedChange?.(speed);
          }}
        >
          {PLAYBACK_SPEEDS.map((speed) => (
            <option key={speed} value={speed}>
              {t('playback.speedValue', { speed: String(speed) })}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={TEXT_BUTTON}
          aria-pressed={s.loop}
          onClick={() => {
            toggleRepeat(clock, text);
          }}
        >
          <Icon name="repeat" size={16} />
          {rt('repeat')}
        </button>
      </div>
      {trailing === undefined ? null : (
        <div
          role="group"
          aria-label={ot('ui.player.groupView')}
          className="flex shrink-0 items-center gap-2"
        >
          {trailing}
        </div>
      )}
    </div>
  );
}

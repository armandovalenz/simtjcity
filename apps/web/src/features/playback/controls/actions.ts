// Key and control actions shared by the controls container and the map canvas container (10.2, 18.7):
// one announcement per user action (10.4), none on clock ticks. Pure over a clock and two translators.
import { PLAYBACK_SPEEDS, type SimulationClock } from '@simtj/playback';
import { announce } from '../../../shared';
import type { MessageKey, Translated } from '../../../shared';
import type { ReplayKey } from '../replay/replay-catalog';
import type { KeyAction } from './keymap';

export type ActionClock = Pick<
  SimulationClock,
  'play' | 'pause' | 'seek' | 'setSpeed' | 'step' | 'snapshot' | 'setLoop'
>;

export interface ActionText {
  t: (key: MessageKey, params?: Readonly<Record<string, string>>) => Translated;
  rt: (key: ReplayKey) => Translated;
}

export function togglePlay(clock: ActionClock, { t }: ActionText): void {
  if (clock.snapshot().playIntent) {
    clock.pause();
    announce(t('playback.announce.paused'));
  } else {
    clock.play();
    announce(t('playback.announce.playing', { speed: String(clock.snapshot().speed) }));
  }
}

export function changeSpeed(clock: ActionClock, speed: number, { t }: ActionText): void {
  if (clock.setSpeed(speed).ok) announce(t('playback.announce.speed', { speed: String(speed) }));
}

/** Turns Repeat on or off and announces it once (18.7). The wrap itself announces nothing. */
export function toggleRepeat(clock: ActionClock, { rt }: ActionText): void {
  const next = !clock.snapshot().loop;
  clock.setLoop(next);
  announce(rt(next ? 'repeatOn' : 'repeatOff'));
}

export function runKeyAction(clock: ActionClock, action: KeyAction, text: ActionText): void {
  switch (action.kind) {
    case 'togglePlay':
      togglePlay(clock, text);
      break;
    case 'toggleRepeat':
      toggleRepeat(clock, text);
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
      if (next !== undefined) changeSpeed(clock, next, text);
      break;
    }
  }
}

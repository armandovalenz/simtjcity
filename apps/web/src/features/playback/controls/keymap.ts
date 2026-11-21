// Keyboard map for the playback controls (Requirement 10.2). Returns `null` for any chord with
// Ctrl, Alt or Meta, so browser and screen-reader shortcuts keep working.
import { SEEK_JUMP_SECONDS } from '@simtj/playback';

export type KeyAction =
  | { kind: 'togglePlay' }
  | { kind: 'step'; dir: 1 | -1 }
  | { kind: 'seekBy'; seconds: number }
  | { kind: 'speed'; dir: 1 | -1 }
  | { kind: 'toggleRepeat' };

export interface KeyLike {
  key: string;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

export function keyToAction(e: KeyLike): KeyAction | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null;
  switch (e.key) {
    case ' ':
    case 'Spacebar':
      return e.shiftKey ? null : { kind: 'togglePlay' };
    case 'ArrowLeft':
      return e.shiftKey
        ? { kind: 'seekBy', seconds: -SEEK_JUMP_SECONDS }
        : { kind: 'step', dir: -1 };
    case 'ArrowRight':
      return e.shiftKey ? { kind: 'seekBy', seconds: SEEK_JUMP_SECONDS } : { kind: 'step', dir: 1 };
    case '[':
      return { kind: 'speed', dir: -1 };
    case ']':
      return { kind: 'speed', dir: 1 };
    case 'l':
    case 'L':
      return { kind: 'toggleRepeat' };
    default:
      return null;
  }
}

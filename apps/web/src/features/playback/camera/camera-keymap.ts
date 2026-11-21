// Camera keys (Requirement 21.4). Letters compare case-insensitively; Shift is ignored on `+`;
// any chord with Ctrl, Alt or Meta returns `null`, so browser and screen-reader shortcuts pass
// through. No key here is also in the playback keymap of `controls/keymap.ts` (10.2).
import {
  CAMERA_PAN_STEP_VIEWPORT_FRACTION,
  CAMERA_PITCH_STEP_DEGREES,
  CAMERA_ROTATE_STEP_DEGREES,
  CAMERA_ZOOM_STEP,
  type CameraOp,
} from '@simtj/playback';

export type CameraKeyAction =
  | { type: 'op'; op: CameraOp }
  | { type: 'toggleFollow' }
  | { type: 'showBusiestArea' }
  | { type: 'escape' };

export interface CameraKeyLike {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

const PAN = CAMERA_PAN_STEP_VIEWPORT_FRACTION;

/** The map from a key to a camera operation, shared with the Camera_Panel buttons (21.5). */
export const CAMERA_OPS = {
  panUp: { kind: 'pan', dxViewport: 0, dyViewport: -PAN },
  panDown: { kind: 'pan', dxViewport: 0, dyViewport: PAN },
  panLeft: { kind: 'pan', dxViewport: -PAN, dyViewport: 0 },
  panRight: { kind: 'pan', dxViewport: PAN, dyViewport: 0 },
  rotateLeft: { kind: 'rotate', degrees: -CAMERA_ROTATE_STEP_DEGREES },
  rotateRight: { kind: 'rotate', degrees: CAMERA_ROTATE_STEP_DEGREES },
  tiltUp: { kind: 'tilt', degrees: CAMERA_PITCH_STEP_DEGREES },
  tiltDown: { kind: 'tilt', degrees: -CAMERA_PITCH_STEP_DEGREES },
  zoomIn: { kind: 'zoom', delta: CAMERA_ZOOM_STEP },
  zoomOut: { kind: 'zoom', delta: -CAMERA_ZOOM_STEP },
  reset: { kind: 'reset' },
} as const satisfies Record<string, CameraOp>;

export type CameraOpName = keyof typeof CAMERA_OPS;

/** Every key this map handles, lower case, for the no-collision test with `keyToAction`. */
export const CAMERA_KEYS = [
  'w',
  'a',
  's',
  'd',
  'q',
  'e',
  'r',
  'f',
  '+',
  '=',
  '-',
  '0',
  'v',
  'g',
  'Escape',
] as const;

export function cameraKeyToAction(e: CameraKeyLike): CameraKeyAction | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const op = (name: CameraOpName): CameraKeyAction => ({ type: 'op', op: CAMERA_OPS[name] });
  switch (key) {
    case 'w':
      return op('panUp');
    case 's':
      return op('panDown');
    case 'a':
      return op('panLeft');
    case 'd':
      return op('panRight');
    case 'q':
      return op('rotateLeft');
    case 'e':
      return op('rotateRight');
    case 'r':
      return op('tiltUp');
    case 'f':
      return op('tiltDown');
    case '+':
    case '=':
      return op('zoomIn');
    case '-':
      return op('zoomOut');
    case '0':
      return op('reset');
    case 'v':
      return { type: 'toggleFollow' };
    case 'g':
      return { type: 'showBusiestArea' };
    case 'Escape':
      return { type: 'escape' };
    default:
      return null;
  }
}

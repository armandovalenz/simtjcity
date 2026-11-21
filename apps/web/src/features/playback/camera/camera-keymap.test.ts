import { describe, expect, it } from 'vitest';
import { keyToAction } from '../controls/keymap';
import { CAMERA_KEYS, CAMERA_OPS, cameraKeyToAction } from './camera-keymap';

const key = (k: string, mods: Partial<Record<'ctrlKey' | 'altKey' | 'metaKey', boolean>> = {}) => ({
  key: k,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  ...mods,
});

describe('cameraKeyToAction (21.4)', () => {
  it('maps every key of the table', () => {
    expect(cameraKeyToAction(key('w'))).toEqual({ type: 'op', op: CAMERA_OPS.panUp });
    expect(cameraKeyToAction(key('A'))).toEqual({ type: 'op', op: CAMERA_OPS.panLeft });
    expect(cameraKeyToAction(key('s'))).toEqual({ type: 'op', op: CAMERA_OPS.panDown });
    expect(cameraKeyToAction(key('d'))).toEqual({ type: 'op', op: CAMERA_OPS.panRight });
    expect(cameraKeyToAction(key('q'))).toEqual({ type: 'op', op: CAMERA_OPS.rotateLeft });
    expect(cameraKeyToAction(key('E'))).toEqual({ type: 'op', op: CAMERA_OPS.rotateRight });
    expect(cameraKeyToAction(key('r'))).toEqual({ type: 'op', op: CAMERA_OPS.tiltUp });
    expect(cameraKeyToAction(key('f'))).toEqual({ type: 'op', op: CAMERA_OPS.tiltDown });
    expect(cameraKeyToAction(key('+'))).toEqual({ type: 'op', op: CAMERA_OPS.zoomIn });
    expect(cameraKeyToAction(key('='))).toEqual({ type: 'op', op: CAMERA_OPS.zoomIn });
    expect(cameraKeyToAction(key('-'))).toEqual({ type: 'op', op: CAMERA_OPS.zoomOut });
    expect(cameraKeyToAction(key('0'))).toEqual({ type: 'op', op: CAMERA_OPS.reset });
    expect(cameraKeyToAction(key('v'))).toEqual({ type: 'toggleFollow' });
    expect(cameraKeyToAction(key('G'))).toEqual({ type: 'showBusiestArea' });
    expect(cameraKeyToAction(key('Escape'))).toEqual({ type: 'escape' });
  });

  it('returns null for unmapped keys and for any Ctrl, Alt or Meta chord', () => {
    expect(cameraKeyToAction(key('x'))).toBeNull();
    expect(cameraKeyToAction(key(' '))).toBeNull();
    for (const mod of ['ctrlKey', 'altKey', 'metaKey'] as const) {
      expect(cameraKeyToAction(key('w', { [mod]: true }))).toBeNull();
    }
  });

  it('shares no key with the playback keymap (10.2)', () => {
    const playbackKeys = [' ', 'ArrowLeft', 'ArrowRight', '[', ']', 'Spacebar'];
    for (const k of [...CAMERA_KEYS, ...playbackKeys]) {
      const playback = keyToAction({
        key: k,
        shiftKey: false,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
      });
      const camera = cameraKeyToAction(key(k));
      expect(playback !== null && camera !== null).toBe(false);
    }
    for (const k of CAMERA_KEYS) expect(cameraKeyToAction(key(k))).not.toBeNull();
  });
});

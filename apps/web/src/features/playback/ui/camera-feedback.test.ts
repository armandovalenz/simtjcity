import { describe, expect, it } from 'vitest';
import { cameraKeyToAction } from '../camera/camera-keymap';
import { cameraKeyNotice, type NoticeSource } from './camera-feedback';

const key = (k: string) =>
  cameraKeyToAction({ key: k, ctrlKey: false, altKey: false, metaKey: false });
const source = (over: Partial<NoticeSource> = {}): NoticeSource => ({
  state: () => ({ mode: 'free' }),
  hasVisibleVehicle: () => true,
  canShowBusiest: () => true,
  ...over,
});

describe('cameraKeyNotice', () => {
  it('warns when V has no vehicle to follow, but not when one is visible or already following', () => {
    expect(cameraKeyNotice(key('v'), source({ hasVisibleVehicle: () => false }))).toBe('noVehicle');
    expect(cameraKeyNotice(key('v'), source())).toBeNull();
    expect(
      cameraKeyNotice(
        key('v'),
        source({ state: () => ({ mode: 'follow' }), hasVisibleVehicle: () => false }),
      ),
    ).toBeNull();
  });
  it('warns when G has no busy area to show', () => {
    expect(cameraKeyNotice(key('g'), source({ canShowBusiest: () => false }))).toBe('noHotspot');
    expect(cameraKeyNotice(key('g'), source())).toBeNull();
  });
  it('has nothing to say for other keys or without a controller', () => {
    expect(cameraKeyNotice(key('w'), source({ hasVisibleVehicle: () => false }))).toBeNull();
    expect(cameraKeyNotice(key('v'), null)).toBeNull();
    expect(cameraKeyNotice(null, source())).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { INITIAL_CAMERA_MODE, reduceCameraMode, type CameraModeState } from './camera-mode.js';

const following: CameraModeState = { mode: 'follow', vehicleId: 'veh1' };

describe('reduceCameraMode', () => {
  it('starts free with nothing to resume (21.13)', () => {
    expect(INITIAL_CAMERA_MODE).toEqual({ mode: 'free', resumeVehicleId: null });
  });

  it.each(['userDrag', 'userPan'] as const)(
    '%s ends follow and keeps the vehicle to resume',
    (type) => {
      expect(reduceCameraMode(following, { type })).toEqual({
        mode: 'free',
        resumeVehicleId: 'veh1',
      });
    },
  );

  it('resumes the same vehicle, and ignores resume with nothing to resume (21.22)', () => {
    const dragged = reduceCameraMode(following, { type: 'userDrag' });
    expect(reduceCameraMode(dragged, { type: 'resumeFollow' })).toEqual(following);
    expect(reduceCameraMode(INITIAL_CAMERA_MODE, { type: 'resumeFollow' })).toBe(
      INITIAL_CAMERA_MODE,
    );
  });

  it.each(['followStop', 'targetLost', 'seekRemovedTarget'] as const)(
    '%s clears the resume vehicle',
    (type) => {
      const dragged = reduceCameraMode(following, { type: 'userDrag' });
      expect(reduceCameraMode(dragged, { type })).toEqual({ mode: 'free', resumeVehicleId: null });
      expect(reduceCameraMode(following, { type })).toEqual({
        mode: 'free',
        resumeVehicleId: null,
      });
    },
  );

  it('focusActivated ends follow and clears the resume vehicle', () => {
    const dragged = reduceCameraMode(following, { type: 'userDrag' });
    expect(reduceCameraMode(dragged, { type: 'focusActivated', targetId: 'e1' })).toEqual({
      mode: 'focus',
      targetId: 'e1',
    });
    expect(reduceCameraMode(following, { type: 'focusActivated', targetId: 'e1' })).toEqual({
      mode: 'focus',
      targetId: 'e1',
    });
  });

  it('userMoved (zoom, rotate, tilt) and reset keep follow', () => {
    expect(reduceCameraMode(following, { type: 'userMoved' })).toBe(following);
    expect(reduceCameraMode(following, { type: 'reset' })).toBe(following);
  });

  it('a free camera moved by the user stays free with its resume vehicle', () => {
    const dragged = reduceCameraMode(following, { type: 'userDrag' });
    expect(reduceCameraMode(dragged, { type: 'userMoved' })).toBe(dragged);
    expect(reduceCameraMode(dragged, { type: 'userPan' })).toBe(dragged);
  });

  it('user movement ends a focus view', () => {
    const focus: CameraModeState = { mode: 'focus', targetId: 'e1' };
    for (const type of ['userDrag', 'userPan', 'userMoved', 'reset'] as const) {
      expect(reduceCameraMode(focus, { type })).toEqual({ mode: 'free', resumeVehicleId: null });
    }
  });

  it('enters follow only through an explicit followStart event (22.12)', () => {
    for (const type of ['userDrag', 'userMoved', 'targetLost', 'reset', 'followStop'] as const) {
      expect(reduceCameraMode(INITIAL_CAMERA_MODE, { type }).mode).toBe('free');
    }
    expect(reduceCameraMode(INITIAL_CAMERA_MODE, { type: 'followStart', vehicleId: 'v' })).toEqual({
      mode: 'follow',
      vehicleId: 'v',
    });
  });
});

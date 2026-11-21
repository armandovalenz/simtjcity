// Camera_Mode reducer (Requirements 21.13, 21.22, 22.1, 22.8, 22.10, 22.12). A pure state
// machine: `followStart`, `resumeFollow` and `focusActivated` exist only as explicit
// events, so nothing derived from data can move the camera on its own (22.12).

export type CameraModeState =
  | { mode: 'free'; resumeVehicleId: string | null }
  | { mode: 'follow'; vehicleId: string }
  | { mode: 'focus'; targetId: string };

export type CameraModeEvent =
  | { type: 'followStart'; vehicleId: string }
  | { type: 'followStop' }
  | { type: 'targetLost' }
  | { type: 'userDrag' }
  | { type: 'userPan' }
  | { type: 'focusActivated'; targetId: string }
  | { type: 'userMoved' }
  | { type: 'reset' }
  | { type: 'resumeFollow' }
  | { type: 'seekRemovedTarget' };

/** Never restored from storage or Shared_View_State (21.13). */
export const INITIAL_CAMERA_MODE: CameraModeState = Object.freeze({
  mode: 'free',
  resumeVehicleId: null,
});

const FREE: CameraModeState = Object.freeze({ mode: 'free', resumeVehicleId: null });

export function reduceCameraMode(s: CameraModeState, e: CameraModeEvent): CameraModeState {
  switch (e.type) {
    case 'followStart':
      return { mode: 'follow', vehicleId: e.vehicleId };
    case 'followStop':
      return FREE;
    case 'targetLost':
    case 'seekRemovedTarget':
      // Ends follow, and a pending "Resume follow" has no target left to resume.
      return s.mode === 'focus' ? s : FREE;
    case 'userDrag':
    case 'userPan':
      if (s.mode === 'follow') return { mode: 'free', resumeVehicleId: s.vehicleId };
      if (s.mode === 'focus') return FREE;
      return s;
    case 'userMoved':
    case 'reset':
      // Zoom, keyboard rotate and keyboard tilt keep following; they end a focus view.
      return s.mode === 'focus' ? FREE : s;
    case 'focusActivated':
      return { mode: 'focus', targetId: e.targetId };
    case 'resumeFollow':
      return s.mode === 'free' && s.resumeVehicleId !== null
        ? { mode: 'follow', vehicleId: s.resumeVehicleId }
        : s;
  }
}

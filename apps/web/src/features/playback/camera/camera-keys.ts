// Runs a camera key on the controller (Requirement 21.4). Mapped keys call `preventDefault`;
// unmapped keys are left alone. Used by the canvas container and the Camera_Panel only, never
// by a `document` listener.
import { cameraKeyToAction, type CameraKeyLike } from './camera-keymap';
import type { CameraController } from './camera-controller';

export type KeyEventLike = CameraKeyLike & { preventDefault: () => void };

/** Returns true when the key was a camera key. */
export function runCameraKey(e: KeyEventLike, controller: CameraController | null): boolean {
  const action = cameraKeyToAction(e);
  if (action === null || controller === null) return false;
  e.preventDefault();
  switch (action.type) {
    case 'op':
      controller.perform(action.op);
      break;
    case 'toggleFollow':
      if (controller.state().mode === 'follow') controller.stopFollow();
      else controller.startFollowNearest();
      break;
    case 'showBusiestArea':
      controller.showBusiestArea();
      break;
    case 'escape':
      // Ends a follow and closes the selection (27.4); with nothing to close it does nothing.
      controller.clearSelection();
      break;
  }
  return true;
}

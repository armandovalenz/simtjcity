// What a camera key or button could not do, so the view can say so in a snackbar instead of staying
// silent. Pure over the controller reads; the controller itself is unchanged.
import type { CameraKeyAction } from '../camera/camera-keymap';

export type CameraNotice = 'noVehicle' | 'noHotspot';

export interface NoticeSource {
  state(): { mode: 'free' | 'follow' | 'focus' };
  hasVisibleVehicle(): boolean;
  canShowBusiest(): boolean;
}

/** `null` when the action will do something, or has nothing to report. */
export function cameraKeyNotice(
  action: CameraKeyAction | null,
  controller: NoticeSource | null,
): CameraNotice | null {
  if (action === null || controller === null) return null;
  if (
    action.type === 'toggleFollow' &&
    controller.state().mode !== 'follow' &&
    !controller.hasVisibleVehicle()
  ) {
    return 'noVehicle';
  }
  if (action.type === 'showBusiestArea' && !controller.canShowBusiest()) return 'noHotspot';
  return null;
}

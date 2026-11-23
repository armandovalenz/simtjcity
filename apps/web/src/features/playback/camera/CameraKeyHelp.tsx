// Camera_Key_Help (Requirements 21.6, 21.17): text listing every camera key and the pointer mapping.
// The canvas container points `aria-describedby` at its id. It is always in the DOM; `visible` only
// decides whether it is also shown on screen (the Shortcuts card expands it with the "?" button), so
// the full list stays the accessible description of the scene.
import type { ReactElement } from 'react';
import { cx, useT } from '../../../shared';

export const CAMERA_KEY_HELP_ID = 'pb-camera-key-help';

export function CameraKeyHelp({ visible = true }: { visible?: boolean }): ReactElement {
  const t = useT();
  return (
    <p id={CAMERA_KEY_HELP_ID} className={cx('m-0 text-xs text-muted', !visible && 'sr-only')}>
      {t('playback.camera.keyHelp')}
    </p>
  );
}

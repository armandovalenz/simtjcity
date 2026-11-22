// Camera_Key_Help (Requirements 21.6, 21.17): visible text listing every camera key and the pointer
// mapping. The canvas container points `aria-describedby` at its id.
import type { ReactElement } from 'react';
import { useT } from '../../../shared';

export const CAMERA_KEY_HELP_ID = 'pb-camera-key-help';

export function CameraKeyHelp(): ReactElement {
  const t = useT();
  return <p id={CAMERA_KEY_HELP_ID}>{t('playback.camera.keyHelp')}</p>;
}

// Camera_Key_Help (Requirements 21.6, 21.17): visible text listing every camera key and the pointer
// mapping. The canvas container points `aria-describedby` at its id.
import type { ReactElement } from 'react';
import { usePlaybackT } from '../pending-catalog';

export const CAMERA_KEY_HELP_ID = 'pb-camera-key-help';

export function CameraKeyHelp(): ReactElement {
  const t = usePlaybackT();
  return <p id={CAMERA_KEY_HELP_ID}>{t('camera.keyHelp')}</p>;
}

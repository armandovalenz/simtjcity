// Pedestrian_Label (Requirement 18.9): persistent visible text while the layer is mounted. It does not
// depend on hover or focus, and it stays even when the figures have faded out at overview zoom (18.26).
import type { ReactElement } from 'react';
import { usePlaybackT } from '../pending-catalog';

export function PedestrianLabel(): ReactElement {
  const t = usePlaybackT();
  return (
    <p data-testid="pedestrian-label" style={{ margin: 0 }}>
      {t('pedestrians.label')}
    </p>
  );
}

/** The "turned off to keep playback smooth" notice of the fallback (18.19). */
export function PedestrianAutoOffNotice(): ReactElement {
  const t = usePlaybackT();
  return <p role="status">{t('pedestrians.autoOff')}</p>;
}

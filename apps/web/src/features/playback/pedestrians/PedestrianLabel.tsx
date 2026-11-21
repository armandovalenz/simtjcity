// Pedestrian_Label (Requirement 23.9): persistent visible text while the layer is mounted. It does not
// depend on hover or focus, and it stays even when the figures have faded out at overview zoom (23.26).
import type { ReactElement } from 'react';
import { usePlaybackT, type PendingKey } from '../pending-catalog';
import type { PedestrianNote } from './use-pedestrian-session';

export function PedestrianLabel(): ReactElement {
  const t = usePlaybackT();
  return (
    <p data-testid="pedestrian-label" style={{ margin: 0 }}>
      {t('pedestrians.label')}
    </p>
  );
}

/** The "turned off to keep playback smooth" notice of the fallback (23.19). */
export function PedestrianAutoOffNotice(): ReactElement {
  const t = usePlaybackT();
  return <p role="status">{t('pedestrians.autoOff')}</p>;
}

export const PEDESTRIAN_NOTE_KEY: Readonly<Record<NonNullable<PedestrianNote>, PendingKey>> = {
  approximate: 'pedestrians.note.approximate',
  noSidewalks: 'pedestrians.note.noSidewalks',
  sidewalksFailed: 'pedestrians.note.sidewalksFailed',
};
/** The disclosure of 23.28 and 23.29: where the figures walk when it is not a mapped footway. */
export function PedestrianNoteText({ note }: { note: PedestrianNote }): ReactElement | null {
  const t = usePlaybackT();
  if (note === null) return null;
  return (
    <p data-testid="pedestrian-note" style={{ margin: 0 }}>
      {t(PEDESTRIAN_NOTE_KEY[note])}
    </p>
  );
}

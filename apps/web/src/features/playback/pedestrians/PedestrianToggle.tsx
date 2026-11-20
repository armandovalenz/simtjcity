// Pedestrian_Toggle (Requirements 18.10, 18.11, 18.16): a native button with `aria-pressed`, named by
// the catalog, off by default, disabled with an explanation when no figure fits. One announcement
// per user toggle.
import type { ReactElement } from 'react';
import { announce } from '../../../shared';
import { usePlaybackT } from '../pending-catalog';

export interface PedestrianToggleProps {
  on: boolean;
  available: boolean;
  onChange: (on: boolean) => void;
}

export function PedestrianToggle({ on, available, onChange }: PedestrianToggleProps): ReactElement {
  const t = usePlaybackT();
  return (
    <span>
      <button
        type="button"
        aria-pressed={on}
        disabled={!available}
        aria-describedby={available ? undefined : 'pb-pedestrians-unavailable'}
        onClick={() => {
          const next = !on;
          onChange(next);
          announce(t(next ? 'announce.pedestrians.on' : 'announce.pedestrians.off'));
        }}
      >
        {t('pedestrians.toggle')}
      </button>
      {available ? null : (
        <span id="pb-pedestrians-unavailable">{t('pedestrians.unavailable')}</span>
      )}
    </span>
  );
}

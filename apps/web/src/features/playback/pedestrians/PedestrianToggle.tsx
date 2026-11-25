// Pedestrian_Toggle (Requirements 23.10, 23.11, 23.16): a native button with `aria-pressed`, named by
// the catalog, on by default when available, disabled with an explanation when no figure fits. One announcement
// per user toggle.
import type { ReactElement } from 'react';
import { Icon, announce, useT } from '../../../shared';
import { TEXT_BUTTON } from '../ui/classes';

export interface PedestrianToggleProps {
  on: boolean;
  available: boolean;
  onChange: (on: boolean) => void;
}

export function PedestrianToggle({ on, available, onChange }: PedestrianToggleProps): ReactElement {
  const t = useT();
  return (
    <span className="flex flex-col gap-1">
      <button
        type="button"
        className={TEXT_BUTTON}
        aria-pressed={on}
        disabled={!available}
        aria-describedby={available ? undefined : 'pb-pedestrians-unavailable'}
        onClick={() => {
          const next = !on;
          onChange(next);
          announce(
            t(next ? 'playback.announce.pedestrians.on' : 'playback.announce.pedestrians.off'),
          );
        }}
      >
        <Icon name="footprints" />
        {t('playback.pedestrians.toggle')}
      </button>
      {available ? null : (
        <span id="pb-pedestrians-unavailable" className="text-xs text-muted">
          {t('playback.pedestrians.unavailable')}
        </span>
      )}
    </span>
  );
}

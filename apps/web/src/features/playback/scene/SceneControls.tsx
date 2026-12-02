// The three layer switches (Requirement 17.2): labeled, keyboard reachable, on by default. A switch
// changes only the visibility of its own layers.
import type { ReactElement } from 'react';
import { Icon, useT, type IconName, type MessageKey } from '../../../shared';
import { useOverlayT } from '../ui/overlay-catalog';
import type { SceneGroup } from './scene-layers';
/** A switch of the Scene layers list: the three ground groups plus the 3D buildings and the bridge
 *  decks (map layers, not scene groups). */
export type SceneSwitchKey = SceneGroup | 'buildings' | 'bridges';
export type SceneSwitches = Readonly<Record<SceneSwitchKey, boolean>>;
/** All on: the 3D buildings are shown by default when the style has building footprints. */
export const DEFAULT_SWITCHES: SceneSwitches = {
  lanes: true,
  arrows: true,
  signals: true,
  buildings: true,
  bridges: true,
};

const LABEL: Readonly<Record<SceneGroup, MessageKey>> = {
  lanes: 'playback.scene.switchLanes',
  arrows: 'playback.scene.switchArrows',
  signals: 'playback.scene.switchSignals',
};

const SWITCH_ORDER: readonly SceneSwitchKey[] = [
  'lanes',
  'arrows',
  'signals',
  'buildings',
  'bridges',
];
const ICON: Readonly<Record<SceneSwitchKey, IconName>> = {
  lanes: 'layers',
  arrows: 'arrow-right',
  signals: 'traffic-light',
  buildings: 'home',
  bridges: 'route',
};
export interface SceneControlsProps {
  switches: SceneSwitches;
  /** A group with nothing to show (no signals, no geometry) is disabled. */
  disabled?: Partial<Record<SceneSwitchKey, boolean>>;
  onChange: (group: SceneSwitchKey, on: boolean) => void;
  /** Inside a floating panel: no card chrome of its own. */
  embedded?: boolean;
  /** Which switches to list (default all). Without a ground scene only the buildings switch makes sense. */
  only?: readonly SceneSwitchKey[] | undefined;
}

export function SceneControls({
  switches,
  disabled,
  onChange,
  embedded = false,
  only,
}: SceneControlsProps): ReactElement {
  const t = useT();
  const ot = useOverlayT();
  const labelOf = (group: SceneSwitchKey): string =>
    group === 'buildings'
      ? ot('ui.scene.switchBuildings')
      : group === 'bridges'
        ? ot('ui.scene.switchBridges')
        : t(LABEL[group]);
  return (
    <fieldset
      className={
        embedded
          ? 'm-0 flex min-w-0 flex-col gap-1 border-0 p-0 text-xs'
          : 'm-0 flex flex-col gap-1 rounded-md border border-map-overlay-line bg-map-overlay px-2 py-1 text-xs shadow-overlay'
      }
    >
      <legend className={embedded ? 'mb-1 p-0 font-medium' : 'px-1 font-medium'}>
        {t('playback.scene.switchesTitle')}
      </legend>
      {SWITCH_ORDER.filter((g) => only === undefined || only.includes(g)).map((group) => (
        <label key={group} className="flex items-center gap-2">
          <input
            type="checkbox"
            role="switch"
            checked={switches[group]}
            disabled={disabled?.[group] === true}
            onChange={(e) => {
              onChange(group, e.target.checked);
            }}
          />
          <Icon name={ICON[group]} size={14} />
          <span>{labelOf(group)}</span>
        </label>
      ))}
    </fieldset>
  );
}

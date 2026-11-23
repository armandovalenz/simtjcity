// The three layer switches (Requirement 17.2): labeled, keyboard reachable, on by default. A switch
// changes only the visibility of its own layers.
import type { ReactElement } from 'react';
import { Icon, type IconName } from '../../../shared';
import type { SceneGroup } from './scene-layers';
import { useSceneT, type SceneKey } from './scene-catalog';

export type SceneSwitches = Readonly<Record<SceneGroup, boolean>>;

export const DEFAULT_SWITCHES: SceneSwitches = { lanes: true, arrows: true, signals: true };

const LABEL: Readonly<Record<SceneGroup, SceneKey>> = {
  lanes: 'scene.switchLanes',
  arrows: 'scene.switchArrows',
  signals: 'scene.switchSignals',
};

const ICON: Readonly<Record<SceneGroup, IconName>> = {
  lanes: 'layers',
  arrows: 'arrow-right',
  signals: 'traffic-light',
};
export interface SceneControlsProps {
  switches: SceneSwitches;
  /** A group with nothing to show (no signals, no geometry) is disabled. */
  disabled?: Partial<Record<SceneGroup, boolean>>;
  onChange: (group: SceneGroup, on: boolean) => void;
  /** Inside a floating panel: no card chrome of its own. */
  embedded?: boolean;
}

export function SceneControls({
  switches,
  disabled,
  onChange,
  embedded = false,
}: SceneControlsProps): ReactElement {
  const st = useSceneT();
  return (
    <fieldset
      className={
        embedded
          ? 'm-0 flex min-w-0 flex-col gap-1 border-0 p-0 text-xs'
          : 'm-0 flex flex-col gap-1 rounded-md border border-map-overlay-line bg-map-overlay px-2 py-1 text-xs shadow-overlay'
      }
    >
      <legend className={embedded ? 'mb-1 p-0 font-medium' : 'px-1 font-medium'}>
        {st('scene.switchesTitle')}
      </legend>
      {(Object.keys(LABEL) as SceneGroup[]).map((group) => (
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
          <span>{st(LABEL[group])}</span>
        </label>
      ))}
    </fieldset>
  );
}

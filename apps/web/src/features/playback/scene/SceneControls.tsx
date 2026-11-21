// The three layer switches (Requirement 17.2): labeled, keyboard reachable, on by default. A switch
// changes only the visibility of its own layers.
import type { ReactElement } from 'react';
import type { SceneGroup } from './scene-layers';
import { useSceneT, type SceneKey } from './scene-catalog';

export type SceneSwitches = Readonly<Record<SceneGroup, boolean>>;

export const DEFAULT_SWITCHES: SceneSwitches = { lanes: true, arrows: true, signals: true };

const LABEL: Readonly<Record<SceneGroup, SceneKey>> = {
  lanes: 'scene.switchLanes',
  arrows: 'scene.switchArrows',
  signals: 'scene.switchSignals',
};

export interface SceneControlsProps {
  switches: SceneSwitches;
  /** A group with nothing to show (no signals, no geometry) is disabled. */
  disabled?: Partial<Record<SceneGroup, boolean>>;
  onChange: (group: SceneGroup, on: boolean) => void;
}

export function SceneControls({ switches, disabled, onChange }: SceneControlsProps): ReactElement {
  const st = useSceneT();
  return (
    <fieldset className="m-0 flex flex-col gap-1 rounded-md border border-map-overlay-line bg-map-overlay px-2 py-1 text-xs shadow-overlay">
      <legend className="px-1 font-medium">{st('scene.switchesTitle')}</legend>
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
          <span>{st(LABEL[group])}</span>
        </label>
      ))}
    </fieldset>
  );
}

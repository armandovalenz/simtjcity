// The map's Map key and Layers menu, driven by the current Setup_Step (scenario-setup-ux R9). It
// keeps the user's Layers choices for the session in React state and hands the step's focus to the
// key. Rendered inside the map container, so it sits over the map.
import { useMemo, useState, type ReactElement } from 'react';
import { useEditorState } from '../session/store';
import type { FocusLayer, LayerOverride, LayerOverrides } from './focus/map-focus';
import { MapKey } from './MapKey';
import { deriveSetupProgress } from './progress/derive-setup-progress';
import { setupInputsFromState } from './progress/setup-inputs';
export function MapDecor(): ReactElement {
  const state = useEditorState();
  const step = useMemo(() => deriveSetupProgress(setupInputsFromState(state)).current, [state]);
  const [overrides, setOverrides] = useState<LayerOverrides>({});
  return (
    <MapKey
      step={step}
      overrides={overrides}
      onOverride={(layer: FocusLayer, value: LayerOverride | null) => {
        setOverrides((prev) => {
          const rest = Object.fromEntries(
            Object.entries(prev).filter(([key]) => key !== layer),
          ) as Partial<Record<FocusLayer, LayerOverride>>;
          return value === null ? rest : { ...rest, [layer]: value };
        });
      }}
    />
  );
}

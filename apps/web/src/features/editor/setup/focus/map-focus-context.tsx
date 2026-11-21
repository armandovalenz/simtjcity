// The Map_Focus state of the session: the current Setup_Step (derived) and the user's Layers menu
// choices (kept in React state for the session, R9.6). One provider wraps the map and the Map key,
// so the layers and the menu read the same values.
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useEditorState } from '../../session/store';
import { deriveSetupProgress, type StepId } from '../progress/derive-setup-progress';
import { setupInputsFromState } from '../progress/setup-inputs';
import type { FocusLayer, LayerOverride, LayerOverrides } from './map-focus';

/** What the pointer or keyboard focus is on, for the popover (R9.3). */
export type HoverTarget =
  | { readonly kind: 'gateway'; readonly edgeId: string }
  | { readonly kind: 'zone'; readonly zoneId: string };

interface MapFocusValue {
  readonly step: StepId;
  readonly overrides: LayerOverrides;
  readonly setOverride: (layer: FocusLayer, value: LayerOverride | null) => void;
  readonly hover: HoverTarget | null;
  readonly setHover: (target: HoverTarget | null) => void;
}

const Context = createContext<MapFocusValue | null>(null);

export function MapFocusProvider(props: { readonly children?: ReactNode }): ReactElement {
  const state = useEditorState();
  const step = useMemo(() => deriveSetupProgress(setupInputsFromState(state)).current, [state]);
  const [overrides, setOverrides] = useState<LayerOverrides>({});
  const [hover, setHoverState] = useState<HoverTarget | null>(null);
  const setHover = useCallback((target: HoverTarget | null) => {
    setHoverState((prev) => (JSON.stringify(prev) === JSON.stringify(target) ? prev : target));
  }, []);
  const value = useMemo<MapFocusValue>(
    () => ({
      step,
      overrides,
      hover,
      setHover,
      setOverride: (layer, next) => {
        setOverrides((prev) => {
          const rest = Object.fromEntries(
            Object.entries(prev).filter(([key]) => key !== layer),
          ) as Partial<Record<FocusLayer, LayerOverride>>;
          return next === null ? rest : { ...rest, [layer]: next };
        });
      },
    }),
    [step, overrides, hover, setHover],
  );
  return <Context.Provider value={value}>{props.children}</Context.Provider>;
}

export function useMapFocus(): MapFocusValue {
  const v = useContext(Context);
  if (v === null) throw new Error('useMapFocus must be used inside MapFocusProvider');
  return v;
}

/** Like `useMapFocus`, but null outside the provider (step views are also rendered on their own). */
export function useMapFocusOptional(): MapFocusValue | null {
  return useContext(Context);
}

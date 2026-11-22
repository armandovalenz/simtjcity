// The Setup_Panel's shared view state: which step body is open, the Trips view, the Layers menu
// overrides, and a request to focus a field once the step that owns it has rendered. Map layers
// (Zone_Layer, Desire_Line_Layer) read the per-step Map_Focus from here; they never read the panel.
// Outside Area_Mode, or without a provider, nothing is focused or dimmed: every layer is drawn at
// 100 percent, as before the Setup_Panel.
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
import { setupInputsFromState } from '../progress/setup-inputs';
import {
  deriveSetupProgress,
  type SetupProgress,
  type StepId,
} from '../progress/derive-setup-progress';
import {
  layerOpacity,
  type FocusLayer,
  type LayerOverride,
  type LayerOverrides,
} from '../../map/map-focus';
export type TripsView = 'simple' | 'advanced';
export interface SetupFocusValue {
  /** `null` outside Area_Mode: no Setup_Panel, no focus. */
  readonly progress: SetupProgress | null;
  /** The step body that is open: the user's choice, else the current step. */
  readonly openStep: StepId | null;
  readonly userOpenStep: StepId | null;
  readonly setOpenStep: (step: StepId | null) => void;
  readonly tripsView: TripsView;
  readonly setTripsView: (view: TripsView) => void;
  readonly overrides: LayerOverrides;
  readonly setOverride: (layer: FocusLayer, value: LayerOverride | null) => void;
  readonly clearOverrides: () => void;
  /** Open `step` (and the Trips view) and focus the element with this id or `data-setup-field`. */
  readonly reveal: (target: RevealTarget) => void;
  readonly pendingFocus: string | null;
  readonly clearPendingFocus: () => void;
}
export interface RevealTarget {
  readonly step: StepId;
  readonly tripsView?: TripsView;
  /** An element id, or a `data-setup-field` token prefixed with `field:`. */
  readonly focus?: string;
}
const NONE: SetupFocusValue = {
  progress: null,
  openStep: null,
  userOpenStep: null,
  setOpenStep: () => undefined,
  tripsView: 'simple',
  setTripsView: () => undefined,
  overrides: {},
  setOverride: () => undefined,
  clearOverrides: () => undefined,
  reveal: () => undefined,
  pendingFocus: null,
  clearPendingFocus: () => undefined,
};
const Ctx = createContext<SetupFocusValue>(NONE);
export function SetupFocusProvider(props: { readonly children: ReactNode }): ReactElement {
  const state = useEditorState();
  const area = state.mode === 'area' && state.load.kind === 'ready';
  const progress = useMemo(
    () => (area ? deriveSetupProgress(setupInputsFromState(state)) : null),
    [area, state],
  );
  const [userOpenStep, setUserOpen] = useState<StepId | null>(null);
  const [tripsView, setTripsView] = useState<TripsView>('simple');
  const [overrides, setOverrides] = useState<LayerOverrides>({});
  const [pendingFocus, setPendingFocus] = useState<string | null>(null);
  const setOpenStep = useCallback((step: StepId | null) => {
    setUserOpen(step);
  }, []);
  const setOverride = useCallback((layer: FocusLayer, value: LayerOverride | null) => {
    setOverrides((prev) => {
      const rest = Object.fromEntries(Object.entries(prev).filter(([name]) => name !== layer));
      return value === null ? rest : { ...rest, [layer]: value };
    });
  }, []);
  const clearOverrides = useCallback(() => {
    setOverrides({});
  }, []);
  const reveal = useCallback((target: RevealTarget) => {
    setUserOpen(target.step);
    if (target.tripsView !== undefined) setTripsView(target.tripsView);
    setPendingFocus(target.focus ?? null);
  }, []);
  const clearPendingFocus = useCallback(() => {
    setPendingFocus(null);
  }, []);
  const value = useMemo<SetupFocusValue>(
    () => ({
      progress,
      openStep: progress === null ? null : (userOpenStep ?? progress.current),
      userOpenStep,
      setOpenStep,
      tripsView,
      setTripsView,
      overrides,
      setOverride,
      clearOverrides,
      reveal,
      pendingFocus,
      clearPendingFocus,
    }),
    [
      progress,
      userOpenStep,
      setOpenStep,
      tripsView,
      overrides,
      setOverride,
      clearOverrides,
      reveal,
      pendingFocus,
      clearPendingFocus,
    ],
  );
  return <Ctx.Provider value={value}>{props.children}</Ctx.Provider>;
}
export function useSetupFocus(): SetupFocusValue {
  return useContext(Ctx);
}
export interface MapFocusOpacity {
  readonly zones: number;
  readonly gateways: number;
  readonly desireLines: number;
}
const FULL: MapFocusOpacity = { zones: 1, gateways: 1, desireLines: 1 };
/** Opacity of the three focusable overlay layers for the open step and the Layers menu overrides. */
export function useMapFocusOpacity(): MapFocusOpacity {
  const { openStep, overrides } = useSetupFocus();
  return useMemo(
    () =>
      openStep === null
        ? FULL
        : {
            zones: layerOpacity(openStep, 'zones', overrides),
            gateways: layerOpacity(openStep, 'gateways', overrides),
            desireLines: layerOpacity(openStep, 'desireLines', overrides),
          },
    [openStep, overrides],
  );
}

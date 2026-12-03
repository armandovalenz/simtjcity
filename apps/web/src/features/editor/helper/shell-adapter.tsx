// The ONLY editor file that knows the shell's AI Helper API (`useHelperContext` and
// `useHelperUiActions` from the `shared` barrel). Without a HelperBridgeProvider both shell hooks
// do nothing, so the editor renders the same in isolation and in tests.
import { useEffect, useState, type ReactElement } from 'react';
import type { HelperMapFocus } from '@simtj/contracts';
import {
  useMap,
  useHelperContext,
  useHelperUiActions as useShellUiActions,
  type HelperContextValue,
} from '../../../shared';
import { useHelperCompose } from '../../../shared/helper';
import { useTool } from '../panels/tool-context';
import { useEditorState } from '../session/store';
import type { MapPort } from '../map/map-port';
import { browserClock } from '../session/perf';
import {
  createFocusThrottle,
  deriveHelperContext,
  focusFromCamera,
  type EditorHelperContext,
} from './helper-context';
import { routeIdsOfAction } from './route-highlight';
import { useRouteHighlight } from './route-highlight-store';
/** What the shell hands to a uiAction subscriber: one action from a Helper reply, unvalidated here. */
export type ShellUiAction = unknown;
const NO_CONTEXT: HelperContextValue = {};
/** Pure mapping of the editor's context to the shell's registration. `null` registers nothing. */
export function toShellContext(context: EditorHelperContext | null): HelperContextValue {
  if (context === null) return NO_CONTEXT;
  // `scenarioId` (DC-51) and the DC-58 zone fields may not be on the shell's HelperContextValue
  // yet. Building through a wider type keeps this compiling either way; once the shell fields
  // land the value is typed.
  const value: HelperContextValue & {
    scenarioId?: string | undefined;
    selectedSignalIds?: string[] | undefined;
    selectedZoneIds?: readonly string[] | undefined;
    selectedDesireLines?:
      readonly { originZoneId: string; destinationZoneId: string }[] | undefined;
    zoneSetRevisionId?: string | undefined;
  } = {
    networkRevisionId: context.networkRevisionId,
    areaId: context.areaId,
    scenarioId: context.scenarioId,
    // Never a version without its scenario.
    scenarioVersionId: context.scenarioId === undefined ? undefined : context.scenarioVersionId,
    selectedEdgeIds: context.context.selectedEdgeIds,
    selectedJunctionIds: context.context.selectedJunctionIds,
    selectedSignalIds: context.context.selectedSignalIds,
    selectedTransitRouteIds: context.context.selectedTransitRouteIds,
    // A zone or trip line names a zone set (contract refinement): never one without it.
    zoneSetRevisionId: context.zoneSetRevisionId,
    selectedZoneIds:
      context.zoneSetRevisionId === undefined ? undefined : context.context.selectedZoneIds,
    selectedDesireLines:
      context.zoneSetRevisionId === undefined ? undefined : context.context.selectedDesireLines,
    activeTool: context.context.activeTool,
  };
  return value;
}
/** Publish the editor's current context; dropped when the editor unmounts. */
function useRegisterHelperContext(context: EditorHelperContext | null): void {
  useHelperContext(toShellContext(context));
}

/**
 * The map focus as a shell value. A focus names a network revision (contract refinement), so
 * without one nothing is registered. Built through a wider type until the shell's own field lands.
 */
export function toFocusShellContext(
  networkRevisionId: string | undefined,
  focus: HelperMapFocus | null,
): HelperContextValue {
  if (networkRevisionId === undefined || focus === null) return NO_CONTEXT;
  const value: HelperContextValue & { focus?: HelperMapFocus } = { networkRevisionId, focus };
  return value;
}

/** One focus per second at most. */
export const FOCUS_INTERVAL_MS = 1000;

/**
 * The map camera as a `HelperMapFocus`, read on `moveend` (never per frame) and throttled to
 * FOCUS_INTERVAL_MS. `null` until the map has settled, while there is no network revision, and
 * after unmount.
 */
export function useMapFocus(enabled: boolean): HelperMapFocus | null {
  const { map, status } = useMap();
  const [focus, setFocus] = useState<HelperMapFocus | null>(null);
  const port = map === null || status !== 'ready' ? null : (map as unknown as MapPort);
  useEffect(() => {
    if (port === null || !enabled) {
      setFocus(null);
      return;
    }
    const read = (): void => {
      const center = port.getCenter();
      const b = port.getBounds?.();
      setFocus(
        focusFromCamera({
          center: [center.lng, center.lat],
          zoom: port.getZoom(),
          bearing: port.getBearing(),
          pitch: port.getPitch(),
          bounds: b === undefined ? null : [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
        }),
      );
    };
    const throttle = createFocusThrottle<true>(read, FOCUS_INTERVAL_MS, () => browserClock.now(), {
      set: (fn, ms) => setTimeout(fn, ms),
      clear: (h) => {
        clearTimeout(h as ReturnType<typeof setTimeout>);
      },
    });
    const onMoveEnd = (): void => {
      throttle.push(true);
    };
    port.on('moveend', onMoveEnd);
    // Report where the map is now, so a Helper turn before the first move still has a focus.
    throttle.push(true);
    return () => {
      port.off('moveend', onMoveEnd);
      throttle.cancel();
      setFocus(null);
    };
  }, [port, enabled]);
  return enabled ? focus : null;
}
/** Call `handler` for every uiAction of a Helper reply. */
function useHelperUiActions(handler: (action: ShellUiAction) => void): void {
  useShellUiActions(handler);
}
/** Pure dispatcher, exported for tests. Unknown or malformed actions are ignored. */
export function runHelperUiAction(
  action: ShellUiAction,
  show: (routeIds: readonly string[]) => number,
): void {
  const routeIds = routeIdsOfAction(action);
  if (routeIds !== null) show(routeIds);
}

/** Renders nothing. Mount once inside the editor providers. */
export function EditorHelperBridge(): ReactElement | null {
  const state = useEditorState();
  const { tool, activeRouteId } = useTool();
  const highlight = useRouteHighlight();
  const { area, version, selection, zones } = state;

  const context = deriveHelperContext({
    state: { area, version, selection, zones },
    tool,
    activeRouteId,
    geometry: area?.geometry ?? null,
  });
  useRegisterHelperContext(context);
  useHelperUiActions((action) => {
    runHelperUiAction(action, highlight.show);
  });
  return null;
}

/**
 * Renders nothing. Mount inside the MapProvider: it needs the map, which the bridge above sits
 * outside of. Registers the camera focus separately; the shell merges the two registrations.
 */
export function EditorHelperFocus(): ReactElement | null {
  const networkRevisionId = useEditorState().area?.context.networkRevisionId;
  const focus = useMapFocus(networkRevisionId !== undefined);
  useHelperContext(toFocusShellContext(networkRevisionId, focus));
  return null;
}

/**
 * Prepares a message in Spín's message box (opens the panel, fills the box, never sends), or `null`
 * when the editor runs without the shell's Helper bridge. The context menu hides its Spín items then.
 */
export function useEditorCompose(): ((request: { text: string }) => void) | null {
  return useHelperCompose();
}

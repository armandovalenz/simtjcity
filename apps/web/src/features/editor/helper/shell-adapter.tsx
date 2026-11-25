// The ONLY editor file that knows the shell's AI Helper API (`useHelperContext` and
// `useHelperUiActions` from the `shared` barrel). Without a HelperBridgeProvider both shell hooks
// do nothing, so the editor renders the same in isolation and in tests.
import type { ReactElement } from 'react';
import {
  useHelperContext,
  useHelperUiActions as useShellUiActions,
  type HelperContextValue,
} from '../../../shared';
import { useTool } from '../panels/tool-context';
import { useEditorState } from '../session/store';
import { deriveHelperContext, type EditorHelperContext } from './helper-context';
import { routeIdsOfAction } from './route-highlight';
import { useRouteHighlight } from './route-highlight-store';
/** What the shell hands to a uiAction subscriber: one action from a Helper reply, unvalidated here. */
export type ShellUiAction = unknown;
const NO_CONTEXT: HelperContextValue = {};
/** Pure mapping of the editor's context to the shell's registration. `null` registers nothing. */
export function toShellContext(context: EditorHelperContext | null): HelperContextValue {
  if (context === null) return NO_CONTEXT;
  return {
    networkRevisionId: context.networkRevisionId,
    areaId: context.areaId,
    scenarioVersionId: context.scenarioVersionId,
    selectedEdgeIds: context.context.selectedEdgeIds,
    selectedJunctionIds: context.context.selectedJunctionIds,
    selectedTransitRouteIds: context.context.selectedTransitRouteIds,
    activeTool: context.context.activeTool,
  };
}
/** Publish the editor's current context; dropped when the editor unmounts. */
function useRegisterHelperContext(context: EditorHelperContext | null): void {
  useHelperContext(toShellContext(context));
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
  const { area, version, selection } = state;

  const context = deriveHelperContext({ state: { area, version, selection }, tool, activeRouteId });
  useRegisterHelperContext(context);
  useHelperUiActions((action) => {
    runHelperUiAction(action, highlight.show);
  });
  return null;
}

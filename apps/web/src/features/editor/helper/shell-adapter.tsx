// The ONLY file that knows the shell's AI Helper API. When web-shell-agent's widget lands, replace
// the two stubs below (`useRegisterHelperContext`, `useHelperUiActions`) with the shell's hooks and
// nothing else in the editor changes.
//
// STATUS: the shell API is not merged yet, so both stubs are inert. They are labeled, not faked:
// with the stubs the editor registers nothing and receives no actions.
import type { ReactElement } from 'react';
import { useTool } from '../panels/tool-context';
import { useEditorState } from '../session/store';
import { deriveHelperContext, type EditorHelperContext } from './helper-context';
import { routeIdsOfAction } from './route-highlight';
import { useRouteHighlight } from './route-highlight-store';

/** What the shell hands to a uiAction subscriber: one action from a Helper reply, unvalidated. */
export type ShellUiAction = unknown;

// --- Replace these two with the shell's API ------------------------------------------------------
/** Shell hook: publish the editor's current context, or `null` when the editor unmounts. */
const useRegisterHelperContext: (context: EditorHelperContext | null) => void = () => {
  // TODO(shell): e.g. `useHelperContext(context)` once the shell exposes it.
};
/** Shell hook: call `handler` for every uiAction of a Helper reply. */
const useHelperUiActions: (handler: (action: ShellUiAction) => void) => void = () => {
  // TODO(shell): e.g. `useHelperUiAction(handler)` once the shell exposes it.
};
// -------------------------------------------------------------------------------------------------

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

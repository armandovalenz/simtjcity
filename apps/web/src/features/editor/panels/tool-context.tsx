// The active editing tool of the left rail. UI-only state: it decides which panels the side column
// shows and never touches the patch set, so it lives outside the session reducer.
import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
export type EditorTool =
  'pointer' | 'roads' | 'directions' | 'signals' | 'routes' | 'stops' | 'layers';
export const EDITOR_TOOLS: ReadonlyArray<{ readonly tool: EditorTool; readonly key: string }> = [
  { tool: 'pointer', key: 'V' },
  { tool: 'roads', key: 'R' },
  { tool: 'directions', key: 'D' },
  { tool: 'signals', key: 'S' },
  { tool: 'routes', key: 'T' },
  { tool: 'stops', key: 'P' },
  { tool: 'layers', key: 'L' },
];
interface ToolValue {
  readonly tool: EditorTool;
  readonly setTool: (tool: EditorTool) => void;
}
const ToolContext = createContext<ToolValue>({ tool: 'pointer', setTool: () => undefined });
export function ToolProvider(props: { readonly children: ReactNode }): ReactElement {
  const [tool, setTool] = useState<EditorTool>('pointer');
  const value = useMemo(() => ({ tool, setTool }), [tool]);
  return <ToolContext.Provider value={value}>{props.children}</ToolContext.Provider>;
}
export function useTool(): ToolValue {
  return useContext(ToolContext);
}
/** Pure: the tool a bare key press selects, or null. Modified keys and text fields never match. */
export function toolForKey(event: {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly target: EventTarget | null;
}): EditorTool | null {
  if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return null;
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !==
      null
  ) {
    return null;
  }
  const upper = event.key.toUpperCase();
  return EDITOR_TOOLS.find((entry) => entry.key === upper)?.tool ?? null;
}

// The active editing tool of the left rail. UI-only state: it decides which panels the side column
// shows and never touches the patch set, so it lives outside the session reducer.
import {
  createContext,
  useCallback,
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
  /** The bus route the Routes and Stops tools edit; shared by the side panel and the map. */
  readonly activeRouteId: string | null;
  readonly setActiveRouteId: (routeId: string | null) => void;
  /** A short status message for the map hint bar (a live region), or null. */
  readonly notice: string | null;
  readonly setNotice: (notice: string | null) => void;
}
const ToolContext = createContext<ToolValue>({
  tool: 'pointer',
  setTool: () => undefined,
  activeRouteId: null,
  setActiveRouteId: () => undefined,
  notice: null,
  setNotice: () => undefined,
});
export function ToolProvider(props: { readonly children: ReactNode }): ReactElement {
  const [tool, setToolState] = useState<EditorTool>('pointer');
  const [activeRouteId, setActiveRouteId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const setTool = useCallback((next: EditorTool): void => {
    setToolState(next);
    setNotice(null);
  }, []);
  const value = useMemo(
    () => ({ tool, setTool, activeRouteId, setActiveRouteId, notice, setNotice }),
    [tool, setTool, activeRouteId, notice],
  );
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

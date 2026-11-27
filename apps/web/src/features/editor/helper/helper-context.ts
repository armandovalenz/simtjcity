// Pure: what the AI Helper may know about the editor (DC-49 `HelperChatContext` plus the scope
// IDs of `HelperChatRequest`). Bounded to MAX_HELPER_ID_LIST, de-duplicated, order kept, and only
// IDs that are valid SUMO IDs. Nothing here reads the DOM, time or randomness.
import {
  MAX_HELPER_ID_LIST,
  SUMO_ID_PATTERN,
  type HelperActiveTool,
  type HelperChatContext,
} from '@simtj/contracts';
import type { EditorTool } from '../panels/tool-context';
import type { EditorState } from '../session/editor-state';

/** The editor's context for one chat turn; the shell adds `projectId`, `locale` and the message. */
export interface EditorHelperContext {
  readonly networkRevisionId?: string;
  readonly areaId?: string;
  /** DC-51: the open scenario. `scenarioVersionId` is only ever set together with it. */
  readonly scenarioId?: string;
  readonly scenarioVersionId?: string;
  readonly context: HelperChatContext;
}

/** Editor rail tool to the contract's closed tool set. Tools with no editing mode read as SELECT. */
export function helperToolFor(tool: EditorTool): HelperActiveTool {
  switch (tool) {
    case 'directions':
      return 'DIRECTION';
    case 'signals':
      return 'SIGNAL';
    case 'routes':
    case 'stops':
      return 'TRANSIT';
    case 'pointer':
    case 'roads':
    case 'layers':
      return 'SELECT';
  }
}

/** Valid, unique, first `MAX_HELPER_ID_LIST` of `ids`. */
export function boundedIds(ids: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (out.length >= MAX_HELPER_ID_LIST) break;
    if (seen.has(id) || !SUMO_ID_PATTERN.test(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export interface HelperContextInput {
  readonly state: Pick<EditorState, 'area' | 'version' | 'selection'>;
  readonly tool: EditorTool;
  /** The bus route the Routes and Stops tools edit, if any. */
  readonly activeRouteId: string | null;
}

export function deriveHelperContext(input: HelperContextInput): EditorHelperContext {
  const { state, tool, activeRouteId } = input;
  const selection = state.selection;
  const edges = selection?.kind === 'edge' ? [selection.id] : [];
  const junctions = selection?.kind === 'junction' ? [selection.id] : [];
  const routes = activeRouteId === null ? [] : [activeRouteId];
  const networkRevisionId = state.area?.context.networkRevisionId;
  const areaId = state.area?.area.areaId;
  const scenarioId = state.version?.scenario.scenarioId;
  // The contract rejects a version without its scenario, so the version is never registered alone.
  const scenarioVersionId = scenarioId === undefined ? undefined : state.version?.version.versionId;
  // A selected edge or junction is only meaningful with its network revision (contract refinement).
  const hasRevision = networkRevisionId !== undefined;
  return {
    ...(hasRevision ? { networkRevisionId } : {}),
    ...(areaId === undefined ? {} : { areaId }),
    ...(scenarioId === undefined ? {} : { scenarioId }),
    ...(scenarioVersionId === undefined ? {} : { scenarioVersionId }),
    context: {
      selectedEdgeIds: hasRevision ? boundedIds(edges) : [],
      selectedJunctionIds: hasRevision ? boundedIds(junctions) : [],
      selectedTransitRouteIds: boundedIds(routes),
      activeTool: helperToolFor(tool),
    },
  };
}

// Pure: what the AI Helper may know about the editor (DC-49 `HelperChatContext` plus the scope
// IDs of `HelperChatRequest`; DC-58 zones, trip lines and the Active_Zone_Set). Bounded to MAX_HELPER_ID_LIST, de-duplicated, order kept, and only
// IDs that are valid SUMO IDs. Nothing here reads the DOM, time or randomness.
import {
  ID_SCHEMAS,
  MAX_HELPER_ID_LIST,
  SUMO_ID_PATTERN,
  type HelperActiveTool,
  HelperMapFocusSchema,
  type HelperChatContext,
  type HelperDesireLine,
  type HelperMapFocus,
  type NetworkGeometry,
} from '@simtj/contracts';
import { zonesOfLine } from '../context-menu/menu-target';
import type { EditorTool } from '../panels/tool-context';
import type { EditorState, ZoneState } from '../session/editor-state';
import { chooseActiveZoneSet } from '../zones/active-zone-set';

/** The editor's context for one chat turn; the shell adds `projectId`, `locale` and the message. */
export interface EditorHelperContext {
  readonly networkRevisionId?: string;
  readonly areaId?: string;
  /** DC-51: the open scenario. `scenarioVersionId` is only ever set together with it. */
  readonly scenarioId?: string;
  readonly scenarioVersionId?: string;
  /** DC-58: the Active_Zone_Set. Present whenever a zone set is active, selection or not. */
  readonly zoneSetRevisionId?: string;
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

/**
 * The decoded trip lines of `lineIds`: both ends valid SUMO IDs and different, unique by ordered
 * pair, at most `MAX_HELPER_ID_LIST`. A line ID that does not decode is left out, never guessed.
 */
export function boundedDesireLines(lineIds: readonly string[]): HelperDesireLine[] {
  const out: HelperDesireLine[] = [];
  const seen = new Set<string>();
  for (const lineId of lineIds) {
    if (out.length >= MAX_HELPER_ID_LIST) break;
    const ends = zonesOfLine(lineId);
    if (ends === null) continue;
    const [originZoneId, destinationZoneId] = ends;
    if (originZoneId === destinationZoneId) continue;
    if (!SUMO_ID_PATTERN.test(originZoneId) || !SUMO_ID_PATTERN.test(destinationZoneId)) continue;
    const key = `${originZoneId}\u0000${destinationZoneId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ originZoneId, destinationZoneId });
  }
  return out;
}

/** The zone slice fields the Helper context reads. */
export type HelperZoneInput = Pick<
  ZoneState,
  'reads' | 'userChoice' | 'demandZoneSet' | 'pointers' | 'selectedZoneId'
>;

/**
 * The Active_Zone_Set as `chooseActiveZoneSet` picks it (the "Choose zone set" pick, else the
 * version's demand zone set, else the newest `READY` pointer), once both zone reads answered, as
 * the session decides it. `null` while undecided, when none is active, or for a malformed ID.
 */
export function activeZoneSetOf(zones: HelperZoneInput | undefined): string | null {
  if (zones === undefined || !zones.reads.list || !zones.reads.demand) return null;
  const id = chooseActiveZoneSet({
    userChoice: zones.userChoice,
    versionDemandZoneSet: zones.demandZoneSet,
    readyPointers: zones.pointers,
  });
  return id !== null && ID_SCHEMAS.zones.safeParse(id).success ? id : null;
}

export interface HelperContextInput {
  readonly state: Pick<EditorState, 'area' | 'version' | 'selection'> & {
    /** DC-58: zones and trip lines. Absent, no zone context is published. */
    readonly zones?: HelperZoneInput;
  };
  readonly tool: EditorTool;
  /** The bus route the Routes and Stops tools edit, if any. */
  readonly activeRouteId: string | null;
  /** Network data the editor already holds; the junction to traffic-light (`tlsId`) mapping. */
  readonly geometry?: NetworkGeometry | null;
}

/** The `tlLogic` ID of a junction, from the network's own `tlsId`; `null` if unsignalized or unknown. Never guessed. */
export function signalIdOfJunction(
  geometry: NetworkGeometry | null | undefined,
  junctionId: string,
): string | null {
  const junction = geometry?.junctions.find((j) => j.junctionId === junctionId);
  return junction?.tlsId ?? null;
}

export function deriveHelperContext(input: HelperContextInput): EditorHelperContext {
  const { state, tool, activeRouteId, geometry } = input;
  const selection = state.selection;
  const edges = selection?.kind === 'edge' ? [selection.id] : [];
  const junctions = selection?.kind === 'junction' ? [selection.id] : [];
  // The signal tool and the plain junction selection both resolve through the junction's `tlsId`.
  const signalId =
    selection?.kind === 'junction' ? signalIdOfJunction(geometry, selection.id) : null;
  const routes = activeRouteId === null ? [] : [activeRouteId];
  // DC-58: a selected or highlighted zone, and the selected trip line, decoded into its two zones.
  const zoneId = selection?.kind === 'zone' ? selection.id : (state.zones?.selectedZoneId ?? null);
  const lines = selection?.kind === 'desireLine' ? [selection.id] : [];
  const zoneSetRevisionId = activeZoneSetOf(state.zones) ?? undefined;
  // A zone ID is only meaningful with its zone set (contract refinement).
  const hasZoneSet = zoneSetRevisionId !== undefined;
  const zoneIds = hasZoneSet && zoneId !== null ? boundedIds([zoneId]) : [];
  const desireLines = hasZoneSet ? boundedDesireLines(lines) : [];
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
    ...(hasZoneSet ? { zoneSetRevisionId } : {}),
    context: {
      selectedEdgeIds: hasRevision ? boundedIds(edges) : [],
      selectedJunctionIds: hasRevision ? boundedIds(junctions) : [],
      selectedSignalIds: hasRevision && signalId !== null ? boundedIds([signalId]) : [],
      selectedTransitRouteIds: boundedIds(routes),
      // Absent rather than empty when nothing is selected: the pre-DC-58 shape stays unchanged.
      ...(zoneIds.length > 0 ? { selectedZoneIds: zoneIds } : {}),
      ...(desireLines.length > 0 ? { selectedDesireLines: desireLines } : {}),
      activeTool: helperToolFor(tool),
    },
  };
}

/** A map camera as MapLibre reports it. `bounds` is `[west, south, east, north]`. */
export interface CameraSample {
  readonly center: readonly [number, number];
  readonly zoom: number;
  readonly bearing: number;
  readonly pitch: number;
  readonly bounds?: readonly [number, number, number, number] | null;
}

/**
 * The camera as a contract `HelperMapFocus`. Bearing is folded into 0..360 (MapLibre reports
 * -180..180). Bounds wider than the contract span are left out rather than failing the focus.
 * `null` when even the bounds-free focus does not satisfy the contract.
 */
export function focusFromCamera(camera: CameraSample): HelperMapFocus | null {
  const base = {
    center: [camera.center[0], camera.center[1]],
    zoom: camera.zoom,
    bearing: ((camera.bearing % 360) + 360) % 360,
    pitch: camera.pitch,
  };
  if (camera.bounds !== null && camera.bounds !== undefined) {
    const [west, south, east, north] = camera.bounds;
    const withBounds = HelperMapFocusSchema.safeParse({
      ...base,
      bounds: [west, south, east, north],
    });
    if (withBounds.success) return withBounds.data;
  }
  const plain = HelperMapFocusSchema.safeParse(base);
  return plain.success ? plain.data : null;
}

/**
 * At most one emit per `intervalMs`: the first call fires at once, later calls inside the window
 * keep only the newest sample and fire it when the window ends. `cancel` drops a pending one.
 */
export function createFocusThrottle<T>(
  emit: (value: T) => void,
  intervalMs: number,
  now: () => number,
  timers: {
    set: (fn: () => void, ms: number) => unknown;
    clear: (handle: unknown) => void;
  },
): { push(value: T): void; cancel(): void } {
  let last: number | null = null;
  let pending: { value: T } | null = null;
  let handle: unknown = null;
  const fire = (value: T): void => {
    last = now();
    emit(value);
  };
  return {
    push(value) {
      const t = now();
      if (last === null || t - last >= intervalMs) {
        if (handle !== null) timers.clear(handle);
        handle = null;
        pending = null;
        fire(value);
        return;
      }
      pending = { value };
      if (handle === null) {
        handle = timers.set(
          () => {
            handle = null;
            const held = pending;
            pending = null;
            if (held !== null) fire(held.value);
          },
          intervalMs - (t - last),
        );
      }
    },
    cancel() {
      if (handle !== null) timers.clear(handle);
      handle = null;
      pending = null;
    },
  };
}

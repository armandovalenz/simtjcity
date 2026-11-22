// Adapter from main's `EditorState` to `SetupInputs` (see derive-setup-progress.ts). Reads the study
// area status, whether a scenario version is open, and the zones, demand draft and demand build
// slices. Where a slice is not loaded it reads as empty: an unknown value is never reported as done.
import { cellTripTotal } from '../../demand/logic/time-profile';
import type { EditorState } from '../../session/editor-state';
import { zoneDraftDirty } from '../../session/editor-state';
import { surroundingInputs } from '../entrances/choice';
import { placesOf } from '../model/places';
import {
  EMPTY_SETUP_INPUTS,
  type AreaStatus,
  type BuildInput,
  type SetupInputs,
} from './derive-setup-progress';
function areaStatusOf(state: EditorState): AreaStatus {
  if (state.area !== null) return state.area.area.status;
  if (state.load.kind === 'areaNotReady') {
    const s = state.load.status;
    return s === 'PENDING' || s === 'PREPARING' || s === 'VALIDATING' || s === 'FAILED'
      ? s
      : 'NONE';
  }
  return 'NONE';
}
/** Issues the Entrances step owns: they are not "trips to fix" (and are listed as entrance items). */
const ENTRANCE_ISSUES: ReadonlySet<string> = new Set([
  'ZONE_HAS_NO_SOURCE',
  'ZONE_HAS_NO_SINK',
  'TRAFFIC_INPUT_NOT_GATEWAY',
]);
function buildOf(state: EditorState): BuildInput {
  const b = state.demand.build;
  switch (b.kind) {
    case 'idle':
      return { kind: 'none' };
    case 'inFlight':
    case 'polling':
      return { kind: 'inFlight' };
    // A failed build, and a build whose request or status read failed, are both failures: a failed
    // build is never reported as done (R7.6).
    case 'failed':
    case 'error':
      return { kind: 'failed' };
    case 'ready':
      return { kind: 'succeeded', zoneSetRevisionId: b.build.zoneSetRevisionId };
  }
}
export function setupInputsFromState(state: EditorState): SetupInputs {
  const base: SetupInputs = {
    ...EMPTY_SETUP_INPUTS,
    areaStatus: areaStatusOf(state),
    scenarioExists: state.mode === 'version' && state.version !== null,
  };
  const z = state.zones;
  const draft = state.demand.draft;
  if (z.kind !== 'ready' || z.zoneSet === null || z.networkMismatch || draft === null) return base;
  const places = placesOf(state);
  const cells = draft.rows.map((r) => r.cell);
  return {
    ...base,
    zoneSetReady: z.activeId !== null && !zoneDraftDirty(state) && places.length > 0,
    zoneSetRevisionId: z.activeId,
    internalZoneCount: places.filter((p) => p.kind === 'INTERNAL').length,
    totalZoneCount: places.length,
    surrounding: surroundingInputs(places, cells),
    positiveCellCount: cells.filter((c) => c.vehiclesPerHour > 0).length,
    draftCellCount: cells.length,
    draftHasErrors: state.demand.issues.some((i) => !ENTRANCE_ISSUES.has(i.code)),
    totalTrips: cells.reduce(
      (n, c) => n + (cellTripTotal(c.vehiclesPerHour, draft.timeProfile) ?? c.vehiclesPerHour),
      0,
    ),
    build: buildOf(state),
  };
}

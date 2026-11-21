// Adapter from the editor session to `SetupInputs` (see derive-setup-progress.ts). Reads the study
// area (selector slice while one is being prepared, else the loaded area), whether a scenario
// version is open, and, in Area mode, the `zones` and `demand` slices. Where a slice is not loaded
// it reads as empty: an unknown value is never reported as done.
import { demandIssues, effectiveDraft, requestedTrips } from '../../demand/demand-state';
import { draftFingerprint } from '../../demand/logic/demand-draft';
import type { EditorState } from '../../session/editor-state';
import { hasUnsavedZoneChanges } from '../../zones/zone-state';
import { surroundingInputs } from '../entrances/choice';
import { placesOf } from '../model/build-model';
import {
  EMPTY_SETUP_INPUTS,
  type AreaStatus,
  type BuildInput,
  type SetupInputs,
} from './derive-setup-progress';

function areaStatusOf(state: EditorState): AreaStatus {
  const prepare = state.studyArea?.prepare;
  // A poll that stopped on a read error leaves the status unknown: never report it as working.
  if (prepare?.kind === 'tracking') return prepare.pollStopped ? 'NONE' : prepare.area.status;
  if (prepare?.kind === 'inFlight') return 'PENDING';
  if (state.area !== null) return state.area.area.status;
  if (state.load.kind === 'areaNotReady') {
    const s = state.load.status;
    return s === 'PENDING' || s === 'PREPARING' || s === 'VALIDATING' || s === 'FAILED'
      ? s
      : 'NONE';
  }
  return 'NONE';
}

export function setupInputsFromState(state: EditorState): SetupInputs {
  const base: SetupInputs = {
    ...EMPTY_SETUP_INPUTS,
    areaStatus: areaStatusOf(state),
    scenarioExists: state.mode === 'version' && state.version !== null,
  };
  const z = state.zones;
  const d = state.demand;
  const draft = effectiveDraft(state);
  if (z.kind !== 'ready' || d.kind !== 'ready' || draft === null) return base;
  const places = placesOf(state, { nameOf: (edgeId) => edgeId });
  const revision = z.activeZoneSetRevisionId;
  const build: BuildInput =
    d.build.kind === 'idle'
      ? { kind: 'none' }
      : d.build.kind === 'inFlight'
        ? { kind: 'inFlight' }
        : d.build.kind === 'failed'
          ? { kind: 'failed' }
          : {
              kind: 'succeeded',
              zoneSetRevisionId: d.build.revision.zoneSetRevisionId,
              draftFingerprint: d.build.fingerprint,
            };
  return {
    ...base,
    zoneSetReady: revision !== null && !hasUnsavedZoneChanges(z) && z.draft.zones.length > 0,
    zoneSetRevisionId: revision,
    internalZoneCount: places.filter((p) => p.kind === 'INTERNAL').length,
    totalZoneCount: places.length,
    surrounding: surroundingInputs(places, draft.odMatrix),
    positiveCellCount: draft.odMatrix.filter((c) => c.vehiclesPerHour > 0).length,
    draftCellCount: draft.odMatrix.length,
    draftHasErrors: demandIssues(state).length > 0,
    totalTrips: requestedTrips(draft),
    draftFingerprint: revision === null ? '' : draftFingerprint(draft, revision),
    build,
  };
}

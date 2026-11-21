// Adapter from the editor session to `SetupInputs` (see the STUB BOUNDARY in
// derive-setup-progress.ts). Reads only what the session holds today:
//  - the study area: the selector slice while one is being prepared, else the loaded area;
//  - whether a scenario version is open.
// STUBBED until 2d-editor tasks 15 to 18 land their slices: the `zones` and `demand` slices are
// `{ kind: 'notLoaded' }` placeholders, so places, entrances, trips and build read as empty. This
// never reports an unknown value as done.
import type { EditorState } from '../../session/editor-state';
import { EMPTY_SETUP_INPUTS, type AreaStatus, type SetupInputs } from './derive-setup-progress';
function areaStatusOf(state: EditorState): AreaStatus {
  const prepare = state.studyArea?.prepare;
  if (prepare?.kind === 'tracking') return prepare.area.status;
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
  return {
    ...EMPTY_SETUP_INPUTS,
    areaStatus: areaStatusOf(state),
    scenarioExists: state.mode === 'version' && state.version !== null,
  };
}

// What the unsaved-work guard protects (Requirements 11.6, 11.7, 20.17, 25.4). Pure.
//
// Version mode: the Working_Patch_Set, when it differs from the loaded version and the user can
// save. Area_Mode has no Working_Patch_Set, but it holds work the browser cannot read back
// (no read endpoint for zone sets, demand drafts or the built revision list, G-03): an unsaved
// zone draft, the trip draft (entrance marks, OD cells, starter values) and the traffic setups
// built in this visit. Leaving the page or the route drops them, so both the in-app navigation
// guard and `beforeunload` cover them.
import { hasUnsavedZoneChanges } from '../zones/zone-state';
import { hasUnsavedChanges, type EditorState } from './editor-state';

/** Area_Mode work that exists only in this session. */
export function hasUnsavedAreaWork(state: EditorState): boolean {
  if (hasUnsavedZoneChanges(state.zones)) return true;
  const d = state.demand;
  if (d.kind !== 'ready') return false;
  return d.draft.odMatrix.length > 0 || d.draft.trafficInputs.length > 0 || d.revisions.length > 0;
}

/** True when leaving now would lose work: the guard asks first and `beforeunload` is registered. */
export function guardsUnsavedWork(state: EditorState): boolean {
  return (hasUnsavedChanges(state) && !state.readOnly) || hasUnsavedAreaWork(state);
}

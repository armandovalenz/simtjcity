// The data the step views (Places to Create) read, and the actions they call. The views take both
// as props, so they work the same over the real session and over a test fixture.
//
// STUB BOUNDARY: the 2d-editor `zones` and `demand` slices (tasks 15 to 18) are placeholders, and
// the endpoints that would load a zone set (`zoneSets.get`, `zoneSets.list`), list demand
// revisions and create a scenario (`scenarios.create`) are in PENDING_ENDPOINTS because their
// contracts are not registered (gap G-03). So `useSetupModel` returns `UNAVAILABLE_MODEL`: no
// places, an empty draft, `available: false`. Every action is `undefined`; a view that needs one
// shows a disabled control with a visible reason instead of pretending.
import type { ClientError, MessageKey } from '../../../../shared';
import type { DemandDraft, PlaceVM } from './types';
import { EMPTY_DRAFT } from './types';
export type BuildVM =
  | { readonly kind: 'none' }
  | { readonly kind: 'inFlight'; readonly status: string }
  | {
      readonly kind: 'succeeded';
      readonly demandRevisionId: string;
      readonly routedTrips: number;
      readonly unroutableTrips: number;
    }
  | { readonly kind: 'failed'; readonly error: ClientError };
export interface DemandRevisionVM {
  readonly demandRevisionId: string;
  /** Build date, already formatted by the caller. */
  readonly builtOn: string;
  readonly trips: number;
  readonly note: string;
}
export interface SetupModel {
  /** False while the zones and demand slices do not exist. The views then show a labeled stub. */
  readonly available: boolean;
  readonly zoneSetRevisionId: string | null;
  readonly places: readonly PlaceVM[];
  readonly draft: DemandDraft;
  /** Keys (`odKey`) of cells the user typed, as opposed to starter values. */
  readonly edited: readonly string[];
  readonly hours: number;
  /** `maxDemandTrips`. Not a contract constant; null means "unknown", so no cap hint is shown. */
  readonly maxTrips: number | null;
  /** Server errors by zone ID, already turned into words. */
  readonly zoneErrors: Readonly<
    Record<string, { key: MessageKey; params: Record<string, string> }>
  >;
  readonly build: BuildVM;
  readonly demandRevisions: readonly DemandRevisionVM[];
  /** The chosen traffic setup for the new scenario, or null. */
  readonly selectedDemandRevisionId: string | null;
  readonly scenarioName: string;
  readonly creating: boolean;
}
export interface SetupActions {
  // Places
  readonly addPlace?: () => void;
  readonly selectPlace?: (zoneId: string) => void;
  // Entrances
  readonly chooseEntrance?: (edgeId: string, zoneId: string, choice: string) => void;
  readonly selectRoad?: (edgeId: string) => void;
  // Trips
  readonly changeDraft?: (next: DemandDraft, edited: readonly string[]) => void;
  readonly selectDesireLine?: (fromZoneId: string, toZoneId: string) => void;
  // Build and create
  readonly build?: () => void;
  readonly goToStep?: (step: 'places' | 'entrances' | 'trips') => void;
  readonly setScenarioName?: (name: string) => void;
  readonly chooseDemandRevision?: (id: string) => void;
  readonly create?: () => void;
}
export const UNAVAILABLE_MODEL: SetupModel = Object.freeze<SetupModel>({
  available: false,
  zoneSetRevisionId: null,
  places: [],
  draft: EMPTY_DRAFT,
  edited: [],
  hours: 0,
  maxTrips: null,
  zoneErrors: {},
  build: { kind: 'none' },
  demandRevisions: [],
  selectedDemandRevisionId: null,
  scenarioName: '',
  creating: false,
});
export const NO_ACTIONS: SetupActions = Object.freeze({});
/** What the views read today. Replace the body when the zones and demand slices exist. */
export function useSetupModel(): { model: SetupModel; actions: SetupActions } {
  return { model: UNAVAILABLE_MODEL, actions: NO_ACTIONS };
}

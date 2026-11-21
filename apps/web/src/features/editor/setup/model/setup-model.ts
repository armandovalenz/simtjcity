// The data the step views (Places to Create) read, and the actions they call. The views take both
// as props, so they work the same over the real session and over a test fixture.
//
// `useSetupModel` reads the session (`zones` and `demand` slices) and dispatches its events. Two
// things the browser cannot do yet are marked in the model rather than hidden:
//  - `zones.loadable === false`: no read endpoint for zone sets is registered (G-03), so a zone set
//    saved in an earlier visit does not load;
//  - `create` is undefined: `scenarios.create` has no registered response contract (G-03), so the
//    Create step shows a visible reason instead of acting.
import type { ClientError, MessageKey } from '../../../../shared';
import type { DemandDraft, PlaceVM, TimeProfile } from './types';
import { EMPTY_DRAFT } from './types';

export type BuildVM =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'inFlight';
      readonly status: string;
      /** The last failed status read while the poll tries again, or null. */
      readonly readError?: ClientError | null;
    }
  | {
      readonly kind: 'succeeded';
      readonly demandRevisionId: string;
      /** Null when the count is not available: the manifest has no registered read endpoint. */
      readonly routedTrips: number | null;
      readonly unroutableTrips: number | null;
      /** Trips the draft asked for. */
      readonly requestedTrips?: number;
    }
  | {
      readonly kind: 'failed';
      readonly error: ClientError;
      readonly retryable?: boolean;
    };

export interface DemandRevisionVM {
  readonly demandRevisionId: string;
  /** Build date, already formatted by the caller. */
  readonly builtOn: string;
  readonly trips: number;
  readonly note: string;
}

/** A problem in the trips, by where it is. The view turns `code` and `path` into words. */
export interface DemandIssueVM {
  readonly code: string;
  readonly path: string;
}

/** Why "Build traffic" cannot start, or null. Mirrors `BuildBlock` of the demand slice. */
export type BuildBlockVM = 'noPlaces' | 'unsavedPlaces' | 'hasErrors' | 'noTrips' | 'inFlight';

export interface ZonesInfoVM {
  /** There are changes to the places that are not saved yet. */
  readonly unsaved: boolean;
  readonly saving: boolean;
  readonly saveError: ClientError | null;
  /** Server errors that name no place (a path without a zone index). */
  readonly generalErrors: readonly { key: MessageKey; params: Record<string, string> }[];
  /** False while no read endpoint for zone sets exists: places saved earlier do not load. */
  readonly loadable: boolean;
  readonly selectedZoneId: string | null;
  /** Corners clicked so far while drawing a place, or null when not drawing. */
  readonly drawing: number | null;
  /** The road currently selected on the map or in the list, for "use the selected road". */
  readonly selectedRoad: { readonly edgeId: string; readonly name: string } | null;
}

export interface SetupModel {
  /** False while the zones and demand slices are not loaded. The views then show a labeled stub. */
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
  readonly zones: ZonesInfoVM;
  readonly timeProfile: TimeProfile | null;
  readonly issues: readonly DemandIssueVM[];
  readonly buildBlock: BuildBlockVM | null;
  readonly build: BuildVM;
  readonly demandRevisions: readonly DemandRevisionVM[];
  /** The chosen traffic setup for the new scenario, or null. */
  readonly selectedDemandRevisionId: string | null;
  readonly scenarioName: string;
  readonly creating: boolean;
}

export type VertexAction =
  | { readonly kind: 'move'; readonly index: number; readonly to: readonly [number, number] }
  | { readonly kind: 'add'; readonly after: number }
  | { readonly kind: 'remove'; readonly index: number }
  | { readonly kind: 'up' | 'down'; readonly index: number };

export interface SetupActions {
  // Places
  readonly addPlace?: () => void;
  readonly drawPlace?: () => void;
  readonly finishDrawing?: () => void;
  readonly undoDrawing?: () => void;
  readonly cancelDrawing?: () => void;
  readonly selectPlace?: (zoneId: string) => void;
  readonly renamePlace?: (zoneId: string, name: string) => void;
  readonly setPlaceKind?: (zoneId: string, kind: PlaceVM['kind']) => void;
  readonly deletePlace?: (zoneId: string) => void;
  readonly editCorner?: (zoneId: string, action: VertexAction) => void;
  readonly linkSelectedRoad?: (zoneId: string) => void;
  readonly unlinkRoad?: (zoneId: string, edgeId: string) => void;
  readonly savePlaces?: () => void;
  readonly retrySavePlaces?: () => void;
  // Entrances
  readonly chooseEntrance?: (edgeId: string, zoneId: string, choice: string) => void;
  readonly selectRoad?: (edgeId: string) => void;
  // Trips
  readonly changeDraft?: (next: DemandDraft, edited: readonly string[]) => void;
  readonly changeTimeProfile?: (next: TimeProfile) => void;
  readonly changeSeed?: (seed: number) => void;
  readonly selectDesireLine?: (fromZoneId: string, toZoneId: string) => void;
  // Build and create
  readonly build?: () => void;
  readonly retryBuild?: () => void;
  readonly goToStep?: (step: 'places' | 'entrances' | 'trips') => void;
  readonly setScenarioName?: (name: string) => void;
  readonly chooseDemandRevision?: (id: string) => void;
  readonly create?: () => void;
}

export const NO_ZONES_INFO: ZonesInfoVM = Object.freeze({
  unsaved: false,
  saving: false,
  saveError: null,
  generalErrors: [],
  loadable: true,
  selectedZoneId: null,
  drawing: null,
  selectedRoad: null,
});

export const UNAVAILABLE_MODEL: SetupModel = Object.freeze<SetupModel>({
  available: false,
  zoneSetRevisionId: null,
  places: [],
  draft: EMPTY_DRAFT,
  edited: [],
  hours: 0,
  maxTrips: null,
  zoneErrors: {},
  zones: NO_ZONES_INFO,
  timeProfile: null,
  issues: [],
  buildBlock: null,
  build: { kind: 'none' },
  demandRevisions: [],
  selectedDemandRevisionId: null,
  scenarioName: '',
  creating: false,
});

export const NO_ACTIONS: SetupActions = Object.freeze({});

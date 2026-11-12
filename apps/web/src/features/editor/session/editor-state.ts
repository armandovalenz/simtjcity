// Editor session state (design "Session"). One plain object, changed only by `reduce`.
// Slices for proposals, zones, demand, study area and scenario creation exist as typed
// placeholders: tasks 14 to 18 fill them. Nothing in this file reads time, randomness or the DOM.
import type { ContractOf, NetworkIdIndex, PatchSet } from '@simtj/contracts';
import type { FeatureIndex, RoadsFeatureCollection } from '@simtj/geospatial';
import {
  serializePatchSet,
  type EditHistory,
  type NetworkContext,
  type ValidationResult,
} from '@simtj/scenario-engine';
import type { ClientError, RunGate } from '../../../shared';
import type { MergeSummary } from '../proposals/merge-summary';
import type { Attempt } from './attempts';
import type { EditorRoute } from './route-params';
import { emptyHistory } from '@simtj/scenario-engine';

export type StudyArea = ContractOf<'StudyArea'>;
export type Scenario = ContractOf<'Scenario'>;
export type ScenarioVersion = ContractOf<'ScenarioVersion'>;

export type ArtifactRole = 'roads' | 'networkIdIndex' | 'featureIndex' | 'interventions';

/** What a load has received so far. Nothing is shown until every network artifact is in. */
export interface LoadProgress {
  readonly scenario: Scenario | null;
  readonly version: ScenarioVersion | null;
  readonly area: StudyArea | null;
  readonly presigned: readonly ArtifactRole[];
  readonly artifacts: {
    readonly roads?: RoadsFeatureCollection;
    readonly networkIdIndex?: NetworkIdIndex;
    readonly featureIndex?: FeatureIndex;
    readonly interventions?: PatchSet;
  };
}

export type LoadState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading'; readonly progress: LoadProgress }
  /** An API or artifact failure: error copy and "Retry" when retryable, no partial overlay (1.8). */
  | { readonly kind: 'error'; readonly error: ClientError }
  /** An artifact failed `parseContract` or the context builder: "The network data is invalid." (13.3). */
  | { readonly kind: 'invalid'; readonly correlationId: string }
  /** Index, Feature_Index or patch set disagree with the version's network revision (1.3). */
  | { readonly kind: 'mismatch'; readonly correlationId: string }
  /** Area_Mode and the study area is not READY (25.2). */
  | { readonly kind: 'areaNotReady'; readonly status: string }
  | { readonly kind: 'ready' };

export interface AreaContext {
  readonly area: StudyArea;
  readonly roads: RoadsFeatureCollection;
  readonly index: NetworkIdIndex;
  readonly featureIndex: FeatureIndex;
  readonly context: NetworkContext;
}

export interface VersionContext {
  readonly scenario: Scenario;
  readonly version: ScenarioVersion;
  /** The head version when the editor loaded; sent as `expectedHeadVersionId` (5.5). */
  readonly headAtLoad: string;
  readonly loadedPatchSet: PatchSet;
}

export interface Selection {
  readonly kind: 'edge' | 'junction' | 'stop' | 'zone' | 'desireLine';
  readonly id: string;
}

export type SaveState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'inFlight'; readonly attempt: Attempt }
  | { readonly kind: 'conflict'; readonly attempt: Attempt; readonly error: ClientError }
  | { readonly kind: 'failed'; readonly attempt: Attempt; readonly error: ClientError };

/** A new bus route with fewer than 2 stops lives here, not in the patch set (4.1). */
export interface RouteDraft {
  readonly routeId: string;
  readonly name?: string;
  readonly stopIds: readonly string[];
  readonly headwayMinutes: number;
}

// Placeholders for slices that tasks 14 to 18 own.
export type PlanningProposal = ContractOf<'PlanningProposal'>;
/** The planning request the Proposal_Review_Panel sent (17.3, 17.4). */
export type PlanningState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'requesting'; readonly attempt: Attempt }
  | { readonly kind: 'polling'; readonly requestId: string; readonly lastStartedAt: number }
  /** An envelope or status `FAILED`: error copy and `correlationId`, no candidate (17.4). */
  | { readonly kind: 'failed'; readonly error: ClientError }
  | { readonly kind: 'ready'; readonly requestId: string; readonly proposal: PlanningProposal };
export type ApproveState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'inFlight'; readonly attempt: Attempt }
  /** The preview stays; for `VERSION_CONFLICT` the panel offers "Reload latest version" (17.19, 17.20). */
  | { readonly kind: 'failed'; readonly attempt: Attempt; readonly error: ClientError };
/** An open Proposal_Preview (17.7). Never touches the Working_Patch_Set or Edit_History. */
export interface ProposalPreviewState {
  readonly proposal: PlanningProposal;
  readonly candidateId: string;
  readonly patchSet: PatchSet;
  readonly candidateOpIds: ReadonlySet<string>;
  readonly summary: MergeSummary;
  readonly validation: ValidationResult;
  readonly networkMismatch: boolean;
  readonly approve: ApproveState;
}
export type ZoneState = { readonly kind: 'notLoaded' };
export type DemandState = { readonly kind: 'notLoaded' };
export interface StudyAreaSelectorState {
  readonly kind: 'notBuilt';
}
export interface CreateScenarioState {
  readonly kind: 'notBuilt';
}

export interface EditorState {
  readonly route: EditorRoute;
  readonly projectId: string;
  readonly mode: 'picker' | 'version' | 'area';
  /** Bumped by every load; late responses carry the token they were sent under. */
  readonly loadToken: number;
  /** One id for the whole load: API calls, artifact fetches and the log (13.3). */
  readonly correlationId: string;
  readonly load: LoadState;
  readonly area: AreaContext | null;
  readonly version: VersionContext | null;
  readonly working: PatchSet | null;
  readonly history: EditHistory;
  readonly validation: ValidationResult | null;
  readonly selection: Selection | null;
  /** `affectedIds` of the issue "Show on map" points at. */
  readonly highlight: readonly string[];
  readonly readOnly: boolean;
  readonly roleChangedNotice: boolean;
  readonly planning: PlanningState;
  readonly preview: ProposalPreviewState | null;
  readonly save: SaveState;
  readonly routeDraft: RouteDraft | null;
  readonly zones: ZoneState;
  readonly demand: DemandState;
  readonly studyArea: StudyAreaSelectorState | null;
  readonly createScenario: CreateScenarioState | null;
  readonly lastRunGate: RunGate | null;
  /** Whether a `beforeunload` listener is registered (11.7, 15.8). */
  readonly beforeUnloadRegistered: boolean;
  /** `ControlAvailability.save` last seen, to notice a role change (15.14). */
  readonly canSave: boolean;
  /** Set when the project answered NOT_FOUND mid-session: every write stops (ED-17). */
  readonly projectGone: boolean;
  /** Codes of server issues from a save that client validation accepted (VALIDATION_DRIFT). */
  readonly serverIssueCodes: readonly string[];
}

export function initialEditorState(projectId: string, route: EditorRoute): EditorState {
  return {
    route,
    projectId,
    mode: route.mode,
    loadToken: 0,
    correlationId: '',
    load: { kind: 'idle' },
    area: null,
    version: null,
    working: null,
    history: emptyHistory,
    validation: null,
    selection: null,
    highlight: [],
    readOnly: true,
    roleChangedNotice: false,
    planning: { kind: 'idle' },
    preview: null,
    save: { kind: 'idle' },
    routeDraft: null,
    zones: { kind: 'notLoaded' },
    demand: { kind: 'notLoaded' },
    studyArea: null,
    createScenario: null,
    lastRunGate: null,
    beforeUnloadRegistered: false,
    canSave: false,
    projectGone: false,
    serverIssueCodes: [],
  };
}

/** True when the Working_Patch_Set differs from the loaded one (11.5). */
export function hasUnsavedChanges(state: EditorState): boolean {
  if (state.working === null || state.version === null) return false;
  return serializePatchSet(state.working) !== serializePatchSet(state.version.loadedPatchSet);
}

// --- Derived views (pure) ---------------------------------------------------------------------

export interface FeatureListEntry {
  readonly kind: 'edge' | 'junction';
  readonly id: string;
  /** The street name, or the ID when the road segment has none. */
  readonly label: string;
}

/** Junction IDs touched by at least one in-study-area edge: the intersections the user may edit. */
function studyAreaJunctions(ctx: NetworkContext): Set<string> {
  const out = new Set<string>();
  for (const edge of ctx.edges.values()) {
    if (!edge.inStudyArea) continue;
    out.add(edge.fromJunctionId);
    out.add(edge.toJunctionId);
  }
  return out;
}

/**
 * The feature list (8.4, 19.13): canonical, in-study-area road segments and the intersections
 * around them, filtered by a case-insensitive match on label or ID, sorted by label then ID.
 */
export function featureListEntries(
  roads: RoadsFeatureCollection,
  ctx: NetworkContext,
  query: string,
): FeatureListEntry[] {
  const needle = query.trim().toLowerCase();
  const inArea = studyAreaJunctions(ctx);
  const out: FeatureListEntry[] = [];
  for (const f of roads.features) {
    if (f.properties.kind === 'edge') {
      const info = ctx.edges.get(f.id);
      if (info === undefined || !info.inStudyArea || info.canonicalEdgeId !== f.id) continue;
      out.push({ kind: 'edge', id: f.id, label: info.name ?? f.id });
    } else if (f.properties.kind === 'junction' && inArea.has(f.id)) {
      out.push({ kind: 'junction', id: f.id, label: f.id });
    }
  }
  const matches =
    needle === ''
      ? out
      : out.filter(
          (e) => e.label.toLowerCase().includes(needle) || e.id.toLowerCase().includes(needle),
        );
  return matches.sort(
    (a, b) => a.label.localeCompare(b.label, 'en') || a.id.localeCompare(b.id, 'en'),
  );
}

export interface InspectorControlSet {
  readonly direction: boolean;
  readonly signal: boolean;
  readonly transit: boolean;
  /** Why a selected feature has no controls: shown instead of them (3.6, 19.14). */
  readonly note: null | 'unsignalized' | 'outsideStudyArea';
}

const NO_CONTROLS_FOR: InspectorControlSet = Object.freeze({
  direction: false,
  signal: false,
  transit: false,
  note: null,
});

/** Which editing controls the Inspector offers for a selection (8.6, 19.13). None in Area_Mode. */
export function inspectorControls(
  selection: Selection | null,
  ctx: NetworkContext,
  availability: Readonly<Record<string, boolean>>,
  areaMode = false,
): InspectorControlSet {
  if (selection === null || areaMode) return NO_CONTROLS_FOR;
  if (selection.kind === 'edge') {
    const info = ctx.edges.get(selection.id);
    if (info === undefined) return NO_CONTROLS_FOR;
    if (!info.inStudyArea) return { ...NO_CONTROLS_FOR, note: 'outsideStudyArea' };
    const editable =
      info.canonicalEdgeId === selection.id && availability['direction.set'] === true;
    return { ...NO_CONTROLS_FOR, direction: editable };
  }
  if (selection.kind === 'junction') {
    const info = ctx.junctions.get(selection.id);
    if (info === undefined) return NO_CONTROLS_FOR;
    if (!info.signalized) return { ...NO_CONTROLS_FOR, note: 'unsignalized' };
    if (!studyAreaJunctions(ctx).has(selection.id)) {
      return { ...NO_CONTROLS_FOR, note: 'outsideStudyArea' };
    }
    return { ...NO_CONTROLS_FOR, signal: availability['signal.setPhase'] === true };
  }
  if (selection.kind === 'stop') {
    return { ...NO_CONTROLS_FOR, transit: availability['transit.edit'] === true };
  }
  return NO_CONTROLS_FOR;
}

// Editor session state (design "Session"). One plain object, changed only by `reduce`.
// Slices for proposals, zones, demand, study area and scenario creation exist as typed
// placeholders: tasks 14 to 18 fill them. Nothing in this file reads time, randomness or the DOM.
import type {
  AxisAlignedBox,
  ContractOf,
  FieldError,
  NetworkGeometry,
  NetworkIdIndex,
  PatchSet,
} from '@simtj/contracts';
import type { BoxCode, FeatureIndex, RoadsFeatureCollection } from '@simtj/geospatial';
import {
  serializePatchSet,
  type EditHistory,
  type NetworkContext,
  type ValidationResult,
} from '@simtj/scenario-engine';
import type { ClientError, RunGate } from '../../../shared';
import { initialDemandDraft, type DemandDraft } from '../demand/logic/demand-draft';
import type { DemandIssue } from '../demand/logic/validate-demand-draft';
import type { MergeSummary } from '../proposals/merge-summary';
import type { BoxDraft } from '../study-area/box-draft';
import { EMPTY_ZONE_DRAFT, zoneDraftEquals, type ZoneDraft } from '../zones/zone-draft';
import type { Attempt } from './attempts';
import type { EditorRoute } from './route-params';
import { emptyHistory } from '@simtj/scenario-engine';

export type StudyArea = ContractOf<'StudyArea'>;
export type Scenario = ContractOf<'Scenario'>;
export type ScenarioVersion = ContractOf<'ScenarioVersion'>;

export type ArtifactRole =
  'roads' | 'networkIdIndex' | 'networkGeometry' | 'featureIndex' | 'interventions';

/** What a load has received so far. Nothing is shown until every network artifact is in. */
export interface LoadProgress {
  readonly scenario: Scenario | null;
  readonly version: ScenarioVersion | null;
  readonly area: StudyArea | null;
  readonly presigned: readonly ArtifactRole[];
  readonly artifacts: {
    readonly roads?: RoadsFeatureCollection;
    readonly networkIdIndex?: NetworkIdIndex;
    /** `null` once the revision is known to have no `network-geometry.json` (older revisions). */
    readonly networkGeometry?: NetworkGeometry | null;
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
  /** The network as SUMO understands it; absent or `null` on revisions without the artifact. */
  readonly geometry?: NetworkGeometry | null;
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
export type ZoneSetPointer = ContractOf<'ZoneSetPointer'>;
export type ZoneSet = ContractOf<'ZoneSet'>;
export type ZoneSetManifest = ContractOf<'ZoneSetManifest'>;
export type DemandPointerView = ContractOf<'DemandPointerView'>;
export type DemandBuild = ContractOf<'DemandBuild'>;
export type DemandOdInputs = ContractOf<'DemandOdInputs'>;
export type DefaultDemand = ContractOf<'DefaultDemand'>;
export type DemandRevisionManifest = ContractOf<'DemandRevisionManifest'>;
/** A write that the zone panel, demand panel or a dialog sent (the same shape for each). */
export type WriteState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'inFlight'; readonly attempt: Attempt }
  | { readonly kind: 'failed'; readonly attempt: Attempt; readonly error: ClientError };

/** Zone reads and the Zone_Draft (Requirements 19 and 20). Zone events change only this slice. */
export interface ZoneState {
  readonly kind: 'notLoaded' | 'loading' | 'ready' | 'none' | 'failed';
  /** A read failure: shown in the zone panel only; the Network_Overlay stays (19.16). */
  readonly error: ClientError | null;
  /** `READY` pointers of the study area, newest first. */
  readonly pointers: readonly ZoneSetPointer[];
  /** Which of the two opening reads have answered: the pointer list and the demand pointer. */
  readonly reads: { readonly list: boolean; readonly demand: boolean };
  readonly userChoice: string | null;
  /** The zone set of the loaded version's demand revision, once read. */
  readonly demandZoneSet: string | null;
  readonly activeId: string | null;
  readonly zoneSet: ZoneSet | null;
  readonly manifest: ZoneSetManifest | null;
  /** The manifest belongs to another network revision: no Zone_Layer (19.2). */
  readonly networkMismatch: boolean;
  /** The Zone_Draft the Admin edits, and the draft of the stored zone set it is compared with. */
  readonly draft: ZoneDraft;
  readonly baseline: ZoneDraft;
  readonly drawing: boolean;
  /** Vertices clicked for the zone being drawn (20.4). */
  readonly pending: readonly [number, number][];
  readonly selectedZoneId: string | null;
  readonly save: WriteState;
  /** Field errors of a rejected save, listed by zone name (20.12). */
  readonly saveFieldErrors: readonly FieldError[];
}

export type DemandBuildState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'inFlight'; readonly attempt: Attempt }
  | {
      readonly kind: 'polling';
      readonly attempt: Attempt;
      readonly build: DemandBuild;
      readonly lastStartedAt: number;
    }
  | { readonly kind: 'ready'; readonly build: DemandBuild }
  | { readonly kind: 'failed'; readonly build: DemandBuild }
  | { readonly kind: 'error'; readonly attempt: Attempt; readonly error: ClientError };

export type RevisionList =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly items: readonly DemandPointerView[] }
  | { readonly kind: 'failed'; readonly error: ClientError };

export interface DemandState {
  readonly kind: 'notLoaded' | 'ready';
  /** `null` until the Active_Zone_Set is known (the draft belongs to one zone set). */
  readonly draft: DemandDraft | null;
  readonly issues: readonly DemandIssue[];
  readonly build: DemandBuildState;
  readonly revisions: RevisionList;
  readonly switchState: WriteState;
  readonly switchTarget: string | null;
  /** The OD inputs the current version's demand revision was built from, when read. */
  readonly odInputs: DemandOdInputs | null;
  readonly odInputsZoneSet: string | null;
  /** The stored inputs could not be read, so the draft started from the defaults. */
  readonly loadError: ClientError | null;
}

export type StudyAreaFixture =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ClientError }
  | { readonly kind: 'ready'; readonly boundary: AxisAlignedBox; readonly maxKm2: number };

export type StudyAreaCreate =
  | { readonly kind: 'idle' }
  | { readonly kind: 'inFlight'; readonly attempt: Attempt }
  | {
      readonly kind: 'polling';
      readonly attempt: Attempt;
      readonly areaId: string;
      readonly lastStartedAt: number;
    }
  | { readonly kind: 'failed'; readonly attempt: Attempt; readonly error: ClientError }
  | { readonly kind: 'done' };

export interface StudyAreaSelectorState {
  readonly fixture: StudyAreaFixture;
  readonly draft: BoxDraft | null;
  readonly name: string;
  readonly validation: { valid: boolean; areaKm2: number | null; codes: BoxCode[] } | null;
  readonly create: StudyAreaCreate;
  /** Codes the server returned at `/boundary`, shown even when the local check passed (18.20). */
  readonly serverCodes: readonly string[];
  /** The last study area read, for the status text (18.17 to 18.19, 18.22). */
  readonly area: StudyArea | null;
}

/** What the Default_Demand_Panel read for the READY default demand revision (27.4, 27.5). */
export type DefaultDemandDetails =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'loading';
      readonly demandRevisionId: string;
      readonly pointer: DemandPointerView | null;
      readonly manifest: DemandRevisionManifest | null;
      readonly odInputs: DemandOdInputs | null;
    }
  | {
      readonly kind: 'ready';
      readonly demandRevisionId: string;
      readonly pointer: DemandPointerView;
      readonly manifest: DemandRevisionManifest;
      readonly odInputs: DemandOdInputs;
    }
  /** The revision is not a default one, or its manifest or inputs fail their Contract (27.5). */
  | { readonly kind: 'invalid' }
  | { readonly kind: 'failed'; readonly error: ClientError };
/** Bounded polling while the default demand builds (27.3). */
export type DefaultDemandPoll =
  | { readonly kind: 'idle' }
  | { readonly kind: 'polling'; readonly startedAt: number; readonly lastStartedAt: number }
  /** 10 minutes passed with the status still `PENDING` or `BUILDING`: no further reads. */
  | { readonly kind: 'exhausted' }
  | { readonly kind: 'failed'; readonly error: ClientError };
/** Default synthetic demand of the open study area (Requirement 27). Changes only this slice. */
export interface DefaultDemandState {
  /** `StudyArea.defaultDemand` as last read; `null` when absent. */
  readonly current: DefaultDemand | null;
  /** The `correlationId` of the read that returned `current`, shown with a `FAILED` status. */
  readonly correlationId: string;
  readonly poll: DefaultDemandPoll;
  readonly details: DefaultDemandDetails;
  /** The "Retry" request (27.6). */
  readonly retry: WriteState;
  /** The loaded version's demand revision has `origin` `DEFAULT` (27.13). */
  readonly versionDemandIsDefault: boolean;
}
export interface CreateScenarioState {
  readonly open: boolean;
  /** One-click creation in progress: no dialog until it needs the user. */
  readonly quick: boolean;
  readonly name: string;
  readonly revisions: RevisionList;
  readonly selectedId: string | null;
  readonly submit: WriteState;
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
  readonly defaultDemand: DefaultDemandState;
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

export function initialZones(): ZoneState {
  return {
    kind: 'notLoaded',
    error: null,
    pointers: [],
    reads: { list: false, demand: true },
    userChoice: null,
    demandZoneSet: null,
    activeId: null,
    zoneSet: null,
    manifest: null,
    networkMismatch: false,
    draft: EMPTY_ZONE_DRAFT,
    baseline: EMPTY_ZONE_DRAFT,
    drawing: false,
    pending: [],
    selectedZoneId: null,
    save: { kind: 'idle' },
    saveFieldErrors: [],
  };
}

export function initialDemand(): DemandState {
  return {
    kind: 'notLoaded',
    draft: null,
    issues: [],
    build: { kind: 'idle' },
    revisions: { kind: 'idle' },
    switchState: { kind: 'idle' },
    switchTarget: null,
    odInputs: null,
    odInputsZoneSet: null,
    loadError: null,
  };
}

export function initialDefaultDemand(): DefaultDemandState {
  return {
    current: null,
    correlationId: '',
    poll: { kind: 'idle' },
    details: { kind: 'idle' },
    retry: { kind: 'idle' },
    versionDemandIsDefault: false,
  };
}
export function initialCreateScenario(): CreateScenarioState {
  return {
    open: false,
    quick: false,
    name: '',
    revisions: { kind: 'idle' },
    selectedId: null,
    submit: { kind: 'idle' },
  };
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
    zones: initialZones(),
    demand: initialDemand(),
    studyArea: null,
    createScenario: null,
    defaultDemand: initialDefaultDemand(),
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
export function studyAreaJunctions(ctx: NetworkContext): Set<string> {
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
 * around them, filtered by a case-insensitive match on label or ID, sorted by kind (road segments first), label, then ID.
 */
export function featureListEntries(
  roads: RoadsFeatureCollection,
  ctx: NetworkContext,
  query: string,
  /** Label for an edge with no name; the default keeps the SUMO id (callers pass the catalog text). */
  unnamedLabel?: (laneCount: number) => string,
): FeatureListEntry[] {
  const needle = query.trim().toLowerCase();
  const inArea = studyAreaJunctions(ctx);
  const out: FeatureListEntry[] = [];
  for (const f of roads.features) {
    if (f.properties.kind === 'edge') {
      const info = ctx.edges.get(f.id);
      if (info === undefined || !info.inStudyArea || info.canonicalEdgeId !== f.id) continue;
      out.push({
        kind: 'edge',
        id: f.id,
        label:
          info.name ?? (unnamedLabel === undefined ? f.id : unnamedLabel(f.properties.laneCount)),
      });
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
    (a, b) =>
      (a.kind === b.kind ? 0 : a.kind === 'edge' ? -1 : 1) ||
      a.label.localeCompare(b.label, 'en') ||
      a.id.localeCompare(b.id, 'en'),
  );
}

export interface InspectorControlSet {
  readonly direction: boolean;
  /** Phase timing controls: a signal of the network revision that this draft keeps. */
  readonly signal: boolean;
  /**
   * The add or remove button of an intersection (Requirement 31.9). `restore` re-adds a signal
   * this draft removed. The button is present, possibly disabled, whenever the intersection is
   * editable; `signalToggleEnabled` says whether it can be used.
   */
  readonly signalToggle: null | 'add' | 'remove' | 'restore';
  readonly signalToggleEnabled: boolean;
  readonly transit: boolean;
  /** Why a selected feature has no controls: shown instead of them (3.6, 19.14). */
  readonly note: null | 'unsignalized' | 'outsideStudyArea' | 'signalAdded' | 'signalRemoved';
}
const NO_CONTROLS_FOR: InspectorControlSet = Object.freeze({
  direction: false,
  signal: false,
  signalToggle: null,
  signalToggleEnabled: false,
  transit: false,
  note: null,
});
/**
 * Which editing controls the Inspector offers for a selection (8.6, 19.13). None in Area_Mode.
 * `signalized` is the Effective_Network set; without it the base signals count.
 */
export function inspectorControls(
  selection: Selection | null,
  ctx: NetworkContext,
  availability: Readonly<Record<string, boolean>>,
  areaMode = false,
  signalized?: ReadonlySet<string>,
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
    if (!studyAreaJunctions(ctx).has(selection.id)) {
      return { ...NO_CONTROLS_FOR, note: 'outsideStudyArea' };
    }
    const now = signalized === undefined ? info.signalized : signalized.has(selection.id);
    if (!now) {
      return {
        ...NO_CONTROLS_FOR,
        signalToggle: info.signalized ? 'restore' : 'add',
        signalToggleEnabled: availability['signal.add'] === true,
        note: info.signalized ? 'signalRemoved' : 'unsignalized',
      };
    }
    return {
      ...NO_CONTROLS_FOR,
      signal: info.signalized && availability['signal.setPhase'] === true,
      signalToggle: 'remove',
      signalToggleEnabled: availability['signal.remove'] === true,
      note: info.signalized ? null : 'signalAdded',
    };
  }
  if (selection.kind === 'stop') {
    return { ...NO_CONTROLS_FOR, transit: availability['transit.edit'] === true };
  }
  return NO_CONTROLS_FOR;
}

/** The Zone_Draft differs from the zone set it started from (20.17). */
export function zoneDraftDirty(state: EditorState): boolean {
  return !zoneDraftEquals(state.zones.draft, state.zones.baseline);
}

function sameDraftContent(a: DemandDraft, b: DemandDraft): boolean {
  const cells = (d: DemandDraft): string => JSON.stringify(d.rows.map((r) => r.cell));
  return (
    JSON.stringify(a.trafficInputs) === JSON.stringify(b.trafficInputs) &&
    cells(a) === cells(b) &&
    JSON.stringify(a.timeProfile) === JSON.stringify(b.timeProfile)
  );
}
/**
 * Area_Mode work that is only in the browser: the Demand_Draft differs from what the server
 * stored (the demand revision's inputs, or the default demand it started from) and no finished
 * build holds it. Leaving would lose the trips, entrances and starter values the user entered.
 */
export function demandDraftDirty(state: EditorState): boolean {
  const d = state.demand.draft;
  if (state.mode !== 'area' || d === null || state.demand.build.kind === 'ready') return false;
  const stored = initialDemandDraft({
    zoneSetRevisionId: d.zoneSetRevisionId,
    odInputs: state.demand.odInputs,
    odInputsZoneSet: state.demand.odInputsZoneSet,
    seed: d.seed,
  });
  if (sameDraftContent(d, stored)) return false;
  const details = state.defaultDemand.details;
  if (details.kind === 'ready') {
    const fromDefault = initialDemandDraft({
      zoneSetRevisionId: d.zoneSetRevisionId,
      odInputs: details.odInputs,
      odInputsZoneSet: d.zoneSetRevisionId,
      seed: d.seed,
    });
    if (sameDraftContent(d, fromDefault)) return false;
  }
  return true;
}

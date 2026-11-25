// Reducer branches for Area_Mode, scenario creation, the Study_Area_Selector, zones, demand and the
// demand switch (Requirements 15 to 25, design "Session"). Pure, like `reduce.ts`: no clock, no
// randomness, no network. `reduce.ts` routes events and API results here and finishes every
// transition; this module never touches the Working_Patch_Set, the Edit_History or the save state,
// so zone and demand editing stay in their own slices (Property 31).
import type { CreateScenarioRequest, FieldError, OdCell } from '@simtj/contracts';
import { validateStudyAreaBox } from '@simtj/geospatial';
import { emptyHistory } from '@simtj/scenario-engine';
import type { ApiResult, ClientError } from '../../../shared';
import {
  createControlState,
  preselectDemandRevision,
  toCreateScenarioRequest,
} from '../area-mode/create-scenario';
import {
  initialDemandDraft,
  toCreateDemandBuildRequest,
  type DemandDraft,
  type OdRow,
} from '../demand/logic/demand-draft';
import { setTrafficInputFlags, trafficInputState } from '../demand/logic/traffic-inputs';
import { validateDemandDraft } from '../demand/logic/validate-demand-draft';
import { boxDraftToPolygon, type BoxDraft } from '../study-area/box-draft';
import { chooseActiveZoneSet, newestReadyPointer } from '../zones/active-zone-set';
import {
  applyVertexOp,
  newZoneId,
  setZoneKind,
  toCreateZoneSetRequest,
  zoneDraftFromZoneSet,
  distinctVertexCount,
  MIN_VERTICES,
  type ZoneDraft,
  type ZoneDraftZone,
} from '../zones/zone-draft';
import { newAttempt } from './attempts';
import type { Effect } from './effects';
import {
  hasUnsavedChanges,
  initialCreateScenario,
  initialDemand,
  initialZones,
  type CreateScenarioState,
  type DemandBuild,
  type DemandPointerView,
  type DemandState,
  type EditorState,
  type RevisionList,
  type ScenarioVersion,
  type StudyArea,
  type StudyAreaSelectorState,
  type ZoneSet,
  type ZoneSetManifest,
  type ZoneSetPointer,
  type ZoneState,
} from './editor-state';
import type { ArtifactOutcome, EditorEvent } from './events';
import { nextPollDelay } from './poll';
import type { Reduced, ReducerEnv } from './reduce';
import {
  onDefaultDemandPollTick,
  reduceDefaultDemandApi,
  reduceDefaultDemandArtifact,
  reduceDefaultDemandEvent,
  startDefaultDemand,
} from './reduce-default-demand';

const same = (state: EditorState): Reduced => ({ state, effects: [] });
const withZones = (state: EditorState, patch: Partial<ZoneState>): EditorState => ({
  ...state,
  zones: { ...state.zones, ...patch },
});
const withDemand = (state: EditorState, patch: Partial<DemandState>): EditorState => ({
  ...state,
  demand: { ...state.demand, ...patch },
});
const errorCode = (error: ClientError): string => error.envelope.code;
const fieldErrorsOf = (error: ClientError): readonly FieldError[] =>
  (error.envelope as { fieldErrors?: readonly FieldError[] }).fieldErrors ?? [];

function failureLog(state: EditorState, event: string, error: ClientError): Effect {
  return {
    kind: 'log',
    entry: {
      level: 'warn',
      event,
      projectId: state.projectId,
      correlationId: error.envelope.correlationId,
      failureCategory: errorCode(error),
    },
  };
}

/** The study area this session edits: the version's area, or the Area_Mode area. */
export function sessionAreaId(state: EditorState): string | null {
  if (state.mode === 'version') return state.version?.scenario.areaId ?? null;
  return state.area?.area.areaId ?? null;
}

/** The network revision a zone set must belong to (19.2). */
function expectedNetworkRevision(state: EditorState): string | null {
  if (state.mode === 'version') return state.version?.version.networkRevisionId ?? null;
  return state.area?.area.networkRevisionId ?? null;
}

function ready(state: EditorState): boolean {
  return state.load.kind === 'ready' && state.area !== null;
}

// --- Zone reads --------------------------------------------------------------------------------

function common(state: EditorState): { token: number; correlationId: string } {
  return { token: state.loadToken, correlationId: state.correlationId };
}

/** Starts the zone reads of a loaded session (19.1, 25.6). The Network_Overlay does not wait for them. */
export function startZoneReads(state: EditorState, keepChoice = false): Reduced {
  const areaId = sessionAreaId(state);
  if (areaId === null || !ready(state)) return same(state);
  const demandRevisionId =
    state.mode === 'version' ? (state.version?.version.demandRevisionId ?? null) : null;
  const zones: ZoneState = {
    ...initialZones(),
    kind: 'loading',
    userChoice: keepChoice ? state.zones.userChoice : null,
    reads: { list: false, demand: demandRevisionId === null },
  };
  const effects: Effect[] = [
    {
      kind: 'api',
      tag: 'zonePointers',
      endpoint: 'zoneSets.list',
      params: { projectId: state.projectId, areaId },
      ...common(state),
    },
  ];
  if (demandRevisionId !== null) {
    effects.push({
      kind: 'api',
      tag: 'demandPointer',
      endpoint: 'demandRevisions.get',
      params: { projectId: state.projectId, demandRevisionId },
      ...common(state),
    });
  }
  return {
    state: { ...state, zones, demand: { ...initialDemand(), kind: 'ready' } },
    effects,
  };
}

function zoneReadFailed(state: EditorState, error: ClientError): Reduced {
  return {
    state: withZones(state, { kind: 'failed', error, zoneSet: null, manifest: null }),
    effects: [failureLog(state, 'editor.zones.failed', error)],
  };
}

/** Reads one zone set revision (pointer and manifest), then its zones artifact. */
function readZoneSet(state: EditorState, zoneSetRevisionId: string): Reduced {
  const areaId = sessionAreaId(state);
  if (areaId === null) return same(state);
  return {
    state: withZones(state, {
      kind: 'loading',
      error: null,
      activeId: zoneSetRevisionId,
      zoneSet: null,
      manifest: null,
      networkMismatch: false,
    }),
    effects: [
      {
        kind: 'api',
        tag: 'zoneSet',
        endpoint: 'zoneSets.get',
        params: { projectId: state.projectId, areaId, zoneSetRevisionId },
        ...common(state),
      },
    ],
  };
}

/** Chooses the Active_Zone_Set once both reads answered (19.1). */
function decideActive(state: EditorState): Reduced {
  const reads = state.zones.reads;
  if (!reads.list || !reads.demand) return same(state);
  const activeId = chooseActiveZoneSet({
    userChoice: state.zones.userChoice,
    versionDemandZoneSet: state.zones.demandZoneSet,
    readyPointers: state.zones.pointers,
  });
  if (activeId === null) {
    return maybeLoadCreateRevisions(withZones(state, { kind: 'none', activeId: null }));
  }
  return readZoneSet(state, activeId);
}

function onZonePointers(state: EditorState, result: ApiResult<unknown>): Reduced {
  if (state.zones.kind !== 'loading') return same(state);
  if (!result.ok) return zoneReadFailed(state, result.error);
  const page = result.data as { items: ZoneSetPointer[] };
  const pointers = page.items.sort((a, b) =>
    newestReadyPointer([a, b])?.zoneSetRevisionId === a.zoneSetRevisionId ? -1 : 1,
  );
  return decideActive(withZones(state, { pointers, reads: { ...state.zones.reads, list: true } }));
}

function onDemandPointer(state: EditorState, result: ApiResult<unknown>): Reduced {
  if (state.zones.kind !== 'loading') return same(state);
  // A failed read falls back to the newest `READY` pointer (A-15); it is not an error to show.
  const demandZoneSet = result.ok ? (result.data as DemandPointerView).zoneSetRevisionId : null;
  const isDefault = result.ok && (result.data as DemandPointerView).origin === 'DEFAULT';
  const next: EditorState = {
    ...state,
    defaultDemand: { ...state.defaultDemand, versionDemandIsDefault: isDefault },
  };
  return decideActive(
    withZones(next, { demandZoneSet, reads: { ...state.zones.reads, demand: true } }),
  );
}

function onZoneSetResult(state: EditorState, result: ApiResult<unknown>): Reduced {
  if (state.zones.kind !== 'loading' || state.zones.activeId === null) return same(state);
  if (!result.ok) return zoneReadFailed(state, result.error);
  const data = result.data as { pointer: ZoneSetPointer; manifest: ZoneSetManifest };
  if (data.pointer.zoneSetRevisionId !== state.zones.activeId) return same(state);
  const expected = expectedNetworkRevision(state);
  if (expected !== null && data.manifest.networkRevisionId !== expected) {
    // 19.2: the zones belong to another network. No Zone_Layer, and the demand draft stays empty.
    const next: ZoneState = {
      ...state.zones,
      kind: 'ready',
      manifest: data.manifest,
      zoneSet: null,
      networkMismatch: true,
    };
    return {
      state: { ...state, zones: next },
      effects: [
        {
          kind: 'log',
          entry: {
            level: 'warn',
            event: 'editor.zones.mismatch',
            projectId: state.projectId,
            correlationId: state.correlationId,
            zoneSetRevisionId: data.pointer.zoneSetRevisionId,
            failureCategory: 'NETWORK_REVISION_MISMATCH',
          },
        },
      ],
    };
  }
  const areaId = sessionAreaId(state);
  if (areaId === null) return same(state);
  return {
    state: withZones(state, { manifest: data.manifest }),
    effects: [
      {
        kind: 'api',
        tag: 'zonePresign',
        endpoint: 'zoneSets.artifact',
        params: {
          projectId: state.projectId,
          areaId,
          zoneSetRevisionId: data.pointer.zoneSetRevisionId,
          role: 'zonesGeojson',
        },
        ...common(state),
      },
    ],
  };
}

function onZonePresign(state: EditorState, result: ApiResult<unknown>): Reduced {
  if (state.zones.kind !== 'loading') return same(state);
  if (!result.ok) return zoneReadFailed(state, result.error);
  const url = (result.data as { url: string }).url;
  return {
    state,
    effects: [{ kind: 'fetchArtifact', role: 'zonesGeojson', url, ...common(state) }],
  };
}

function onZonesArtifact(state: EditorState, outcome: ArtifactOutcome): Reduced {
  if (state.zones.kind !== 'loading') return same(state);
  if (!outcome.ok) return zoneReadFailed(state, outcome.error);
  const zoneSet = outcome.value as ZoneSet;
  if (zoneSet.zoneSetRevisionId !== state.zones.activeId) return same(state);
  const draft = zoneDraftFromZoneSet(zoneSet, zoneSet.zoneSetRevisionId);
  const next: ZoneState = {
    ...state.zones,
    kind: 'ready',
    error: null,
    zoneSet,
    networkMismatch: false,
    draft,
    baseline: draft,
    drawing: false,
    pending: [],
    selectedZoneId: null,
  };
  const base = { ...state, zones: next };
  const withDraft = ensureDemandDraft(base);
  return maybeLoadCreateRevisions(withDraft.state, withDraft.effects);
}

// --- Demand draft ------------------------------------------------------------------------------

function edgeName(state: EditorState): (id: string) => string {
  return (id) => state.area?.context.edges.get(id)?.name ?? id;
}

function revalidate(state: EditorState, draft: DemandDraft): EditorState {
  const issues = validateDemandDraft(toCreateDemandBuildRequest(draft), state.zones.zoneSet, {
    edgeName: edgeName(state),
  });
  return withDemand(state, { draft, issues });
}

/**
 * Starts the Demand_Draft once the Active_Zone_Set is loaded (21.2, 25.6). In a version it reads the
 * stored OD inputs of the version's demand revision when that revision was built on this zone set;
 * in Area_Mode it starts empty with the default profile and seed 0.
 */
function ensureDemandDraft(state: EditorState): Reduced {
  const zoneSet = state.zones.zoneSet;
  if (zoneSet === null || state.zones.activeId === null) return same(state);
  const draft = state.demand.draft;
  if (draft !== null && draft.zoneSetRevisionId === state.zones.activeId) return same(state);
  const zoneSetRevisionId = state.zones.activeId;
  const demandRevisionId = state.version?.version.demandRevisionId ?? null;
  if (
    state.mode === 'version' &&
    demandRevisionId !== null &&
    state.zones.demandZoneSet === zoneSetRevisionId
  ) {
    return {
      state: withDemand(state, { odInputs: null, odInputsZoneSet: null }),
      effects: [
        {
          kind: 'api',
          tag: 'odInputsPresign',
          endpoint: 'demandRevisions.artifact',
          params: { projectId: state.projectId, demandRevisionId, role: 'odInputs' },
          ...common(state),
        },
      ],
    };
  }
  const fresh = initialDemandDraft({
    zoneSetRevisionId,
    odInputs: null,
    odInputsZoneSet: null,
    seed: 0,
  });
  return { state: revalidate(state, fresh), effects: [] };
}

function onOdInputsPresign(state: EditorState, result: ApiResult<unknown>): Reduced {
  const zoneSetRevisionId = state.zones.activeId;
  if (zoneSetRevisionId === null) return same(state);
  if (!result.ok) return demandLoadFallback(state, result.error);
  const url = (result.data as { url: string }).url;
  return { state, effects: [{ kind: 'fetchArtifact', role: 'odInputs', url, ...common(state) }] };
}

function onOdInputsArtifact(state: EditorState, outcome: ArtifactOutcome): Reduced {
  const zoneSetRevisionId = state.zones.activeId;
  if (zoneSetRevisionId === null) return same(state);
  if (!outcome.ok) return demandLoadFallback(state, outcome.error);
  const odInputs = outcome.value as NonNullable<DemandState['odInputs']>;
  const draft = initialDemandDraft({
    zoneSetRevisionId,
    odInputs,
    odInputsZoneSet: state.zones.demandZoneSet,
    seed: 0,
  });
  return {
    state: revalidate(
      withDemand(state, { odInputs, odInputsZoneSet: state.zones.demandZoneSet }),
      draft,
    ),
    effects: [],
  };
}

/** The stored inputs could not be read: start from the defaults and say so in the demand panel. */
function demandLoadFallback(state: EditorState, error: ClientError): Reduced {
  const zoneSetRevisionId = state.zones.activeId;
  if (zoneSetRevisionId === null) return same(state);
  const fresh = initialDemandDraft({
    zoneSetRevisionId,
    odInputs: null,
    odInputsZoneSet: null,
    seed: 0,
  });
  return {
    state: withDemand(revalidate(state, fresh), { loadError: error }),
    effects: [failureLog(state, 'editor.demand.load.failed', error)],
  };
}

/**
 * "Replace default demand" (27.10): starts the Demand_Draft of the Active_Zone_Set from the traffic
 * inputs, OD_Cells, Time_Profile and seed of the default demand revision, so the user edits the
 * default as a starting point. The default revision is never edited (27.11, A-29). When the Active_Zone_Set
 * is not the zone set the default was built on, the draft starts without cells (`initialDemandDraft`).
 */
function reduceReplaceDefault(
  state: EditorState,
  event: EditorEvent,
  env: ReducerEnv,
): Reduced | null {
  if (event.type !== 'defaultDemandReplace') return null;
  const details = state.defaultDemand.details;
  const zoneSetRevisionId = state.zones.activeId;
  if (
    state.mode !== 'area' ||
    !env.availability['defaultDemand.replace'] ||
    details.kind !== 'ready' ||
    zoneSetRevisionId === null ||
    !demandEditable(state)
  ) {
    return same(state);
  }
  const draft = initialDemandDraft({
    zoneSetRevisionId,
    odInputs: details.odInputs,
    odInputsZoneSet: details.pointer.zoneSetRevisionId,
    seed: details.manifest.seed,
  });
  return {
    state: revalidate(
      withDemand(state, {
        odInputs: details.odInputs,
        odInputsZoneSet: details.pointer.zoneSetRevisionId,
        loadError: null,
      }),
      draft,
    ),
    effects: [
      {
        kind: 'log',
        entry: {
          event: 'editor.defaultDemand.replace.started',
          projectId: state.projectId,
          demandRevisionId: details.demandRevisionId,
        },
      },
    ],
  };
}
// --- Zone events -------------------------------------------------------------------------------

function zonesEditable(state: EditorState): boolean {
  return (
    ready(state) &&
    !state.projectGone &&
    (state.zones.kind === 'ready' || state.zones.kind === 'none') &&
    !state.zones.networkMismatch &&
    state.zones.save.kind !== 'inFlight'
  );
}

function setDraft(
  state: EditorState,
  draft: ZoneDraft,
  patch: Partial<ZoneState> = {},
): EditorState {
  return withZones(state, { draft, ...patch });
}

function updateZone(
  draft: ZoneDraft,
  zoneId: string,
  update: (zone: ZoneDraftZone) => ZoneDraftZone,
): ZoneDraft {
  return { ...draft, zones: draft.zones.map((z) => (z.zoneId === zoneId ? update(z) : z)) };
}

export type ZoneSaveBlock = 'noZones' | 'nameRequired' | null;

/** Why "Save zone set" is disabled, before any request (20.8, the manifest needs a zone). */
export function zoneSaveBlock(draft: ZoneDraft): ZoneSaveBlock {
  if (draft.zones.length === 0) return 'noZones';
  if (draft.zones.some((z) => z.name.trim() === '')) return 'nameRequired';
  return null;
}

function zoneBounds(
  zone: ZoneDraftZone,
): readonly [readonly [number, number], readonly [number, number]] | null {
  if (zone.vertices.length === 0) return null;
  const lons = zone.vertices.map((v) => v[0]);
  const lats = zone.vertices.map((v) => v[1]);
  return [
    [Math.min(...lons), Math.min(...lats)],
    [Math.max(...lons), Math.max(...lats)],
  ];
}

function reduceZoneEvent(state: EditorState, event: EditorEvent, env: ReducerEnv): Reduced | null {
  const a = env.availability;
  switch (event.type) {
    case 'zoneReadRetry':
      return state.zones.kind === 'failed' ? startZoneReads(state, true) : same(state);
    case 'zoneSetChosen': {
      if (!ready(state) || state.zones.save.kind === 'inFlight') return same(state);
      if (!state.zones.pointers.some((p) => p.zoneSetRevisionId === event.zoneSetRevisionId)) {
        return same(state);
      }
      const chosen = withZones(state, { userChoice: event.zoneSetRevisionId });
      const read = readZoneSet(chosen, event.zoneSetRevisionId);
      // The demand draft belongs to one zone set: it restarts for the new one.
      return { state: withDemand(read.state, { draft: null, issues: [] }), effects: read.effects };
    }
    case 'zoneHighlighted': {
      const zone = state.zones.draft.zones.find((z) => z.zoneId === event.zoneId);
      if (zone === undefined) return same(state);
      const bounds = zoneBounds(zone);
      return {
        state: withZones(state, { selectedZoneId: zone.zoneId }),
        effects: [
          ...(bounds === null ? [] : ([{ kind: 'fitBounds', bounds }] as const)),
          {
            kind: 'announce',
            key:
              zone.kind === 'INTERNAL'
                ? 'editor.zones.announce.selected.INTERNAL'
                : 'editor.zones.announce.selected.SURROUNDING',
            params: { name: zone.name },
          },
        ],
      };
    }
    case 'desireLineHighlighted':
      return {
        state: { ...state, selection: { kind: 'desireLine', id: event.lineId } },
        effects: [
          {
            kind: 'announce',
            key: 'editor.desireLines.announce.selected',
            params: { line: event.label },
          },
        ],
      };
    case 'zoneDrawToggled': {
      if (!zonesEditable(state) || !a['zones.draw']) return same(state);
      return {
        state: withZones(state, { drawing: !state.zones.drawing, pending: [] }),
        effects: [],
      };
    }
    case 'zoneVertexClicked': {
      if (!zonesEditable(state) || !a['zones.draw'] || !state.zones.drawing) return same(state);
      const [lon, lat] = event.position;
      if (
        !Number.isFinite(lon) ||
        !Number.isFinite(lat) ||
        Math.abs(lat) > 90 ||
        Math.abs(lon) > 180
      ) {
        return same(state);
      }
      return {
        state: withZones(state, { pending: [...state.zones.pending, [lon, lat]] }),
        effects: [],
      };
    }
    case 'zonePendingVertexRemoved': {
      if (!zonesEditable(state) || !a['zones.draw'] || !state.zones.drawing) return same(state);
      if (state.zones.pending.length === 0) return same(state);
      return {
        state: withZones(state, { pending: state.zones.pending.slice(0, -1) }),
        effects: [],
      };
    }
    case 'zoneDrawFinished': {
      if (!zonesEditable(state) || !a['zones.draw'] || !state.zones.drawing) return same(state);
      if (distinctVertexCount(state.zones.pending) < MIN_VERTICES) return same(state);
      const taken = new Set(state.zones.draft.zones.map((z) => z.zoneId));
      const zone: ZoneDraftZone = {
        zoneId: newZoneId(taken, () => env.random()),
        name: '',
        kind: 'INTERNAL',
        vertices: state.zones.pending.map((p): [number, number] => [p[0], p[1]]),
        gatewayEdgeIds: [],
      };
      return {
        state: setDraft(
          state,
          { ...state.zones.draft, zones: [...state.zones.draft.zones, zone] },
          {
            drawing: false,
            pending: [],
            selectedZoneId: zone.zoneId,
          },
        ),
        effects: [],
      };
    }
    case 'zoneRenamed': {
      if (!zonesEditable(state) || !a['zones.name']) return same(state);
      return {
        state: setDraft(
          state,
          updateZone(state.zones.draft, event.zoneId, (z) => ({ ...z, name: event.name })),
        ),
        effects: [],
      };
    }
    case 'zoneKindSet': {
      if (!zonesEditable(state) || !a['zones.kind']) return same(state);
      const current = state.zones.draft.zones.find((z) => z.zoneId === event.zoneId);
      if (current === undefined || current.kind === event.kind) return same(state);
      const result = setZoneKind(current, event.kind);
      return {
        state: setDraft(
          state,
          updateZone(state.zones.draft, event.zoneId, () => result.zone),
        ),
        effects: result.gatewaysCleared
          ? [
              {
                kind: 'announce',
                key: 'editor.zones.gatewaysCleared',
                params: { zoneName: current.name },
              },
            ]
          : [],
      };
    }
    case 'zoneVertexOp': {
      if (!zonesEditable(state) || !a['zones.editVertices']) return same(state);
      const current = state.zones.draft.zones.find((z) => z.zoneId === event.zoneId);
      if (current === undefined) return same(state);
      const result = applyVertexOp(current, event.op);
      if (!result.ok) {
        return {
          state,
          effects:
            result.reason === 'MIN_VERTICES'
              ? [{ kind: 'announce', key: 'editor.zones.vertex.minimum' }]
              : [],
        };
      }
      return {
        state: setDraft(
          state,
          updateZone(state.zones.draft, event.zoneId, () => result.zone),
        ),
        effects: [],
      };
    }
    case 'zoneDeleted': {
      if (!zonesEditable(state) || !a['zones.delete']) return same(state);
      if (!state.zones.draft.zones.some((z) => z.zoneId === event.zoneId)) return same(state);
      return {
        state: setDraft(
          state,
          {
            ...state.zones.draft,
            zones: state.zones.draft.zones.filter((z) => z.zoneId !== event.zoneId),
          },
          {
            selectedZoneId:
              state.zones.selectedZoneId === event.zoneId ? null : state.zones.selectedZoneId,
          },
        ),
        effects: [],
      };
    }
    case 'zoneGatewayLinked': {
      if (!zonesEditable(state) || !a['zones.linkGateway']) return same(state);
      const zone = state.zones.draft.zones.find((z) => z.zoneId === event.zoneId);
      if (zone === undefined || zone.kind !== 'SURROUNDING') return same(state);
      if (zone.gatewayEdgeIds.includes(event.edgeId)) return same(state);
      if (state.area === null || !state.area.context.edges.has(event.edgeId)) return same(state);
      return {
        state: setDraft(
          state,
          updateZone(state.zones.draft, event.zoneId, (z) => ({
            ...z,
            gatewayEdgeIds: [...z.gatewayEdgeIds, event.edgeId],
          })),
        ),
        effects: [],
      };
    }
    case 'zoneGatewayUnlinked': {
      if (!zonesEditable(state) || !a['zones.unlinkGateway']) return same(state);
      return {
        state: setDraft(
          state,
          updateZone(state.zones.draft, event.zoneId, (z) => ({
            ...z,
            gatewayEdgeIds: z.gatewayEdgeIds.filter((e) => e !== event.edgeId),
          })),
        ),
        effects: [],
      };
    }
    case 'zoneSaveRequested': {
      if (!zonesEditable(state) || !a['zones.save']) return same(state);
      if (zoneSaveBlock(state.zones.draft) !== null) return same(state);
      const areaId = sessionAreaId(state);
      if (areaId === null) return same(state);
      const attempt = newAttempt('zoneSet', () => env.newAttemptKey());
      return {
        state: withZones(state, { save: { kind: 'inFlight', attempt }, saveFieldErrors: [] }),
        effects: [
          zoneSaveEffect(state, areaId, attempt.key),
          {
            kind: 'log',
            entry: { event: 'editor.zones.save.requested', projectId: state.projectId, areaId },
          },
        ],
      };
    }
    case 'zoneSaveRetry': {
      const save = state.zones.save;
      const areaId = sessionAreaId(state);
      if (save.kind !== 'failed' || areaId === null || state.projectGone) return same(state);
      return {
        state: withZones(state, { save: { kind: 'inFlight', attempt: save.attempt } }),
        effects: [zoneSaveEffect(state, areaId, save.attempt.key)],
      };
    }
    case 'zoneSaveDismissed':
      return state.zones.save.kind === 'failed'
        ? { state: withZones(state, { save: { kind: 'idle' }, saveFieldErrors: [] }), effects: [] }
        : same(state);
    default:
      return null;
  }
}

function zoneSaveEffect(state: EditorState, areaId: string, key: string): Effect {
  return {
    kind: 'api',
    tag: 'zoneSave',
    endpoint: 'zoneSets.create',
    params: { projectId: state.projectId, areaId },
    body: toCreateZoneSetRequest(state.zones.draft),
    idempotencyKey: key,
    ...common(state),
  };
}

function onZoneSaveResult(state: EditorState, result: ApiResult<unknown>): Reduced {
  if (state.zones.save.kind !== 'inFlight') return same(state);
  const attempt = state.zones.save.attempt;
  if (!result.ok) {
    const error = result.error;
    return {
      state: withZones(state, {
        save: { kind: 'failed', attempt, error },
        saveFieldErrors: errorCode(error) === 'VALIDATION_ERROR' ? fieldErrorsOf(error) : [],
      }),
      effects: [failureLog(state, 'editor.zones.save.failed', error)],
    };
  }
  const pointer = result.data as ZoneSetPointer;
  const draft: ZoneDraft = {
    ...state.zones.draft,
    parentZoneSetRevisionId: pointer.zoneSetRevisionId,
  };
  const next = withZones(state, {
    save: { kind: 'idle' },
    saveFieldErrors: [],
    userChoice: pointer.zoneSetRevisionId,
    pointers: [
      pointer,
      ...state.zones.pointers.filter((p) => p.zoneSetRevisionId !== pointer.zoneSetRevisionId),
    ],
    draft,
    baseline: draft,
    kind: 'loading',
    activeId: pointer.zoneSetRevisionId,
    networkMismatch: false,
  });
  const read = readZoneSet(next, pointer.zoneSetRevisionId);
  return {
    state: withDemand(read.state, { draft: null, issues: [] }),
    effects: [
      {
        kind: 'announce',
        key: 'editor.zones.saved',
        params: { zoneSetRevisionId: pointer.zoneSetRevisionId },
      },
      {
        kind: 'log',
        entry: {
          event: 'editor.zones.save.succeeded',
          projectId: state.projectId,
          zoneSetRevisionId: pointer.zoneSetRevisionId,
          correlationId: result.correlationId,
        },
      },
      ...read.effects,
    ],
  };
}

// --- Demand events -----------------------------------------------------------------------------

function demandEditable(state: EditorState): boolean {
  return (
    ready(state) &&
    !state.projectGone &&
    state.demand.draft !== null &&
    state.demand.build.kind !== 'inFlight' &&
    state.demand.build.kind !== 'polling'
  );
}

function editDraft(state: EditorState, update: (draft: DemandDraft) => DemandDraft): Reduced {
  const draft = state.demand.draft;
  if (draft === null) return same(state);
  const next = update(draft);
  // Editing after a finished build makes that build a past result, not the current draft's.
  const cleared =
    state.demand.build.kind === 'ready' ||
    state.demand.build.kind === 'failed' ||
    state.demand.build.kind === 'error'
      ? withDemand(state, { build: { kind: 'idle' } })
      : state;
  return { state: revalidate(cleared, next), effects: [] };
}

function odRowId(c: OdCell): string {
  return `${c.originZoneId}\u0000${c.destinationZoneId}\u0000${c.vehicleClass}`;
}
let rowCounter = 0;
function newRowKey(draft: DemandDraft): string {
  const taken = new Set(draft.rows.map((r) => r.rowKey));
  rowCounter += 1;
  let key = `row-${String(draft.rows.length + rowCounter)}`;
  while (taken.has(key)) {
    rowCounter += 1;
    key = `row-${String(draft.rows.length + rowCounter)}`;
  }
  return key;
}

function reduceDemandEvent(
  state: EditorState,
  event: EditorEvent,
  env: ReducerEnv,
): Reduced | null {
  const a = env.availability;
  switch (event.type) {
    case 'trafficInputSet': {
      if (!demandEditable(state) || !a['trafficInput.source'] || !a['trafficInput.sink'])
        return same(state);
      const draft = state.demand.draft as DemandDraft;
      const zone = state.zones.zoneSet?.features.find((f) => f.properties.zoneId === event.zoneId);
      if (zone === undefined) return same(state);
      const out = editDraft(state, (d) => ({
        ...d,
        trafficInputs: setTrafficInputFlags(d.trafficInputs, event.edgeId, event.zoneId, {
          source: event.source,
          sink: event.sink,
        }),
      }));
      const status = trafficInputState(
        setTrafficInputFlags(draft.trafficInputs, event.edgeId, event.zoneId, event),
        event.edgeId,
      );
      return {
        state: out.state,
        effects: [
          {
            kind: 'announce',
            key: `editor.trafficInput.state.${status}` as `editor.trafficInput.state.SOURCE`,
          },
        ],
      };
    }
    case 'demandStarterApplied': {
      if (!demandEditable(state) || !a['od.addRow'] || !a['od.cells']) return same(state);
      const known = new Set((state.zones.zoneSet?.features ?? []).map((f) => f.properties.zoneId));
      return editDraft(state, (d) => {
        const taken = new Set(d.rows.map((r) => odRowId(r.cell)));
        const added: OdRow[] = [];
        for (const cell of event.cells) {
          // Only cells the user has no row for, and only between zones of the open zone set.
          if (!known.has(cell.originZoneId) || !known.has(cell.destinationZoneId)) continue;
          if (taken.has(odRowId(cell))) continue;
          taken.add(odRowId(cell));
          added.push({
            rowKey: newRowKey({ ...d, rows: [...d.rows, ...added] }),
            cell: { ...cell },
          });
        }
        return added.length === 0 ? d : { ...d, rows: [...d.rows, ...added] };
      });
    }
    case 'demandRowAdded': {
      if (!demandEditable(state) || !a['od.addRow']) return same(state);
      const zones = state.zones.zoneSet?.features ?? [];
      if (event.cell !== undefined) {
        const cell = event.cell;
        const known = new Set(zones.map((f) => f.properties.zoneId));
        if (!known.has(cell.originZoneId) || !known.has(cell.destinationZoneId)) return same(state);
        return editDraft(state, (d) => {
          const exists = d.rows.some((r) => odRowId(r.cell) === odRowId(cell));
          return exists
            ? d
            : { ...d, rows: [...d.rows, { rowKey: newRowKey(d), cell: { ...cell } }] };
        });
      }
      const first = zones[0]?.properties.zoneId;
      if (first === undefined) return same(state);
      return editDraft(state, (d) => {
        const row: OdRow = {
          rowKey: newRowKey(d),
          cell: {
            originZoneId: first,
            destinationZoneId: zones[1]?.properties.zoneId ?? first,
            vehicleClass: 'passenger',
            vehiclesPerHour: 0,
          },
        };
        return { ...d, rows: [...d.rows, row] };
      });
    }
    case 'demandRowRemoved':
      if (!demandEditable(state) || !a['od.removeRow']) return same(state);
      return editDraft(state, (d) => ({
        ...d,
        rows: d.rows.filter((r) => r.rowKey !== event.rowKey),
      }));
    case 'demandCellEdited':
      if (!demandEditable(state) || !a['od.cells']) return same(state);
      return editDraft(state, (d) => ({
        ...d,
        rows: d.rows.map((r) =>
          r.rowKey === event.rowKey ? { ...r, cell: { ...r.cell, ...event.patch } } : r,
        ),
      }));
    case 'demandTimeProfile':
      if (!demandEditable(state) || !a['od.timeProfile']) return same(state);
      return editDraft(state, (d) => ({ ...d, timeProfile: event.timeProfile }));
    case 'demandSeed':
      if (!demandEditable(state) || !a['od.seed']) return same(state);
      return editDraft(state, (d) => ({ ...d, seed: event.seed }));
    case 'demandBuildRequested': {
      if (!demandEditable(state) || !a['demand.build'] || state.demand.issues.length > 0)
        return same(state);
      const attempt = newAttempt('demandBuild', () => env.newAttemptKey());
      const draft = state.demand.draft as DemandDraft;
      return {
        state: withDemand(state, { build: { kind: 'inFlight', attempt } }),
        effects: [
          buildEffect(state, draft, attempt.key),
          {
            kind: 'log',
            entry: {
              event: 'editor.demand.build.requested',
              projectId: state.projectId,
              zoneSetRevisionId: draft.zoneSetRevisionId,
              odCellCount: draft.rows.length,
            },
          },
        ],
      };
    }
    case 'demandBuildRetry': {
      const build = state.demand.build;
      const draft = state.demand.draft;
      if (build.kind !== 'error' || draft === null || state.projectGone) return same(state);
      return {
        state: withDemand(state, { build: { kind: 'inFlight', attempt: build.attempt } }),
        effects: [buildEffect(state, draft, build.attempt.key)],
      };
    }
    case 'demandBuildDismissed':
      return state.demand.build.kind === 'error' ||
        state.demand.build.kind === 'failed' ||
        state.demand.build.kind === 'ready'
        ? { state: withDemand(state, { build: { kind: 'idle' } }), effects: [] }
        : same(state);
    case 'demandRevisionsRequested': {
      if (
        !a['demandSwitch.open'] ||
        !ready(state) ||
        state.mode !== 'version' ||
        state.projectGone
      ) {
        return same(state);
      }
      const zoneSetRevisionId = state.zones.activeId;
      if (zoneSetRevisionId === null) {
        return {
          state: withDemand(state, { revisions: { kind: 'ready', items: [] } }),
          effects: [],
        };
      }
      return {
        state: withDemand(state, { revisions: { kind: 'loading' } }),
        effects: [
          {
            kind: 'api',
            tag: 'switchRevisions',
            endpoint: 'demandRevisions.list',
            params: { projectId: state.projectId },
            query: { zoneSetRevisionId },
            ...common(state),
          },
        ],
      };
    }
    case 'demandSwitchTarget':
      return state.demand.switchState.kind === 'inFlight'
        ? same(state)
        : {
            state: withDemand(state, {
              switchTarget: event.demandRevisionId,
              switchState: { kind: 'idle' },
            }),
            effects: [],
          };
    case 'demandSwitchRequested': {
      const target = state.demand.switchTarget;
      if (
        !a['demandSwitch.submit'] ||
        !ready(state) ||
        state.mode !== 'version' ||
        state.version === null ||
        state.projectGone ||
        hasUnsavedChanges(state) ||
        state.preview !== null ||
        target === null ||
        target === state.version.version.demandRevisionId ||
        state.demand.switchState.kind === 'inFlight'
      ) {
        return same(state);
      }
      const attempt = newAttempt('demandSwitch', () => env.newAttemptKey());
      return {
        state: withDemand(state, { switchState: { kind: 'inFlight', attempt } }),
        effects: [switchEffect(state, target, attempt.key)],
      };
    }
    case 'demandSwitchRetry': {
      const sw = state.demand.switchState;
      const target = state.demand.switchTarget;
      if (sw.kind !== 'failed' || target === null || state.projectGone) return same(state);
      return {
        state: withDemand(state, { switchState: { kind: 'inFlight', attempt: sw.attempt } }),
        effects: [switchEffect(state, target, sw.attempt.key)],
      };
    }
    case 'demandSwitchDismissed':
      return state.demand.switchState.kind === 'failed'
        ? { state: withDemand(state, { switchState: { kind: 'idle' } }), effects: [] }
        : same(state);
    default:
      return null;
  }
}

function buildEffect(state: EditorState, draft: DemandDraft, key: string): Effect {
  return {
    kind: 'api',
    tag: 'demandBuildCreate',
    endpoint: 'demandBuilds.create',
    params: { projectId: state.projectId },
    body: toCreateDemandBuildRequest(draft),
    idempotencyKey: key,
    ...common(state),
  };
}

function switchEffect(state: EditorState, target: string, key: string): Effect {
  const version = state.version as NonNullable<EditorState['version']>;
  return {
    kind: 'api',
    tag: 'demandSwitch',
    endpoint: 'versions.demandSwitch',
    params: {
      projectId: state.projectId,
      scenarioId: version.scenario.scenarioId,
      versionId: version.version.versionId,
    },
    body: { expectedHeadVersionId: version.headAtLoad, demandRevisionId: target },
    idempotencyKey: key,
    ...common(state),
  };
}

function buildStatusEffect(build: DemandBuild): Effect {
  const key = `editor.demand.buildStatus.${build.status}` as `editor.demand.buildStatus.READY`;
  return {
    kind: 'announce',
    key,
    params: {
      demandRevisionId: build.demandRevisionId ?? '',
      code: build.failure?.code ?? '',
    },
  };
}

function pollBuild(state: EditorState, buildId: string): Effect {
  return {
    kind: 'api',
    tag: 'demandBuildPoll',
    endpoint: 'demandBuilds.get',
    params: { projectId: state.projectId, demandBuildId: buildId },
    ...common(state),
  };
}

function onBuildCreateResult(
  state: EditorState,
  result: ApiResult<unknown>,
  env: ReducerEnv,
): Reduced {
  if (state.demand.build.kind !== 'inFlight') return same(state);
  const attempt = state.demand.build.attempt;
  if (!result.ok) {
    return {
      state: withDemand(state, { build: { kind: 'error', attempt, error: result.error } }),
      effects: [failureLog(state, 'editor.demand.build.failed', result.error)],
    };
  }
  const build = result.data as DemandBuild;
  return applyBuild(state, build, attempt, env, true);
}

function applyBuild(
  state: EditorState,
  build: DemandBuild,
  attempt: DemandBuildAttempt,
  env: ReducerEnv,
  first: boolean,
): Reduced {
  if (build.status === 'READY') {
    return {
      state: withDemand(state, { build: { kind: 'ready', build }, revisions: { kind: 'idle' } }),
      effects: [
        { kind: 'pollStop', tag: 'demandBuildPoll' },
        buildStatusEffect(build),
        {
          kind: 'log',
          entry: {
            event: 'editor.demand.build.succeeded',
            projectId: state.projectId,
            demandBuildId: build.demandBuildId,
            ...(build.demandRevisionId === undefined
              ? {}
              : { demandRevisionId: build.demandRevisionId }),
          },
        },
      ],
    };
  }
  if (build.status === 'FAILED') {
    return {
      state: withDemand(state, { build: { kind: 'failed', build } }),
      effects: [
        { kind: 'pollStop', tag: 'demandBuildPoll' },
        buildStatusEffect(build),
        {
          kind: 'log',
          entry: {
            level: 'warn',
            event: 'editor.demand.build.failed',
            projectId: state.projectId,
            demandBuildId: build.demandBuildId,
            failureCategory: build.failure?.code ?? 'UNKNOWN',
          },
        },
      ],
    };
  }
  const previous = state.demand.build.kind === 'polling' ? state.demand.build.build.status : null;
  const effects: Effect[] = [];
  if (previous !== build.status) effects.push(buildStatusEffect(build));
  if (first) effects.push(pollBuild(state, build.demandBuildId));
  else {
    effects.push({
      kind: 'pollSchedule',
      tag: 'demandBuildPoll',
      delayMs: nextPollDelay(
        state.demand.build.kind === 'polling' ? state.demand.build.lastStartedAt : env.now(),
        env.now(),
      ),
    });
  }
  return {
    state: withDemand(state, {
      build: {
        kind: 'polling',
        attempt,
        build,
        lastStartedAt: first
          ? env.now()
          : state.demand.build.kind === 'polling'
            ? state.demand.build.lastStartedAt
            : env.now(),
      },
    }),
    effects,
  };
}

type DemandBuildAttempt = ReturnType<typeof newAttempt>;

function onBuildPollResult(
  state: EditorState,
  result: ApiResult<unknown>,
  env: ReducerEnv,
): Reduced {
  if (state.demand.build.kind !== 'polling') return same(state);
  const attempt = state.demand.build.attempt;
  if (!result.ok) {
    return {
      state: withDemand(state, { build: { kind: 'error', attempt, error: result.error } }),
      effects: [
        { kind: 'pollStop', tag: 'demandBuildPoll' },
        failureLog(state, 'editor.demand.build.failed', result.error),
      ],
    };
  }
  return applyBuild(state, result.data as DemandBuild, attempt, env, false);
}

function onSwitchResult(state: EditorState, result: ApiResult<unknown>): Reduced {
  const sw = state.demand.switchState;
  if (sw.kind !== 'inFlight' || state.version === null) return same(state);
  if (!result.ok) {
    return {
      state: withDemand(state, {
        switchState: { kind: 'failed', attempt: sw.attempt, error: result.error },
      }),
      effects: [failureLog(state, 'editor.demandSwitch.failed', result.error)],
    };
  }
  const saved = result.data as ScenarioVersion;
  const params = new URLSearchParams();
  params.set('scenarioId', state.version.scenario.scenarioId);
  params.set('versionId', saved.versionId);
  if (state.route.areaId !== undefined) params.set('areaId', state.route.areaId);
  const switched: EditorState = {
    ...state,
    version: {
      scenario: { ...state.version.scenario, headVersionId: saved.versionId },
      version: saved,
      headAtLoad: saved.versionId,
      loadedPatchSet: state.version.loadedPatchSet,
    },
    history: emptyHistory,
    demand: { ...initialDemand(), kind: 'ready' },
    save: { kind: 'idle' },
  };
  const reads = startZoneReads(switched);
  return {
    state: reads.state,
    effects: [
      {
        kind: 'announce',
        key: 'editor.demandSwitch.done',
        params: { demandRevisionId: saved.demandRevisionId, versionId: saved.versionId },
      },
      {
        kind: 'log',
        entry: {
          event: 'editor.demandSwitch.succeeded',
          projectId: state.projectId,
          scenarioId: saved.scenarioId,
          scenarioVersionId: saved.versionId,
          demandRevisionId: saved.demandRevisionId,
          correlationId: result.correlationId,
        },
      },
      { kind: 'busMapView', scenarioVersionId: saved.versionId, selectedFeature: null },
      { kind: 'navigate', search: params.toString() },
      ...reads.effects,
    ],
  };
}

function onSwitchRevisions(state: EditorState, result: ApiResult<unknown>): Reduced {
  if (state.demand.revisions.kind !== 'loading') return same(state);
  const revisions: RevisionList = result.ok
    ? { kind: 'ready', items: (result.data as { items: DemandPointerView[] }).items }
    : { kind: 'failed', error: result.error };
  return { state: withDemand(state, { revisions }), effects: [] };
}

// --- Create scenario ---------------------------------------------------------------------------

/** Loads the revisions list once the dialog is open and the Active_Zone_Set is known (25.9). */
function maybeLoadCreateRevisions(state: EditorState, carried: readonly Effect[] = []): Reduced {
  const cs = state.createScenario;
  if (cs === null || !cs.open || cs.revisions.kind !== 'loading')
    return { state, effects: carried };
  if (state.zones.kind === 'none') {
    return {
      state: { ...state, createScenario: { ...cs, revisions: { kind: 'ready', items: [] } } },
      effects: carried,
    };
  }
  const zoneSetRevisionId = state.zones.activeId;
  if (zoneSetRevisionId === null) return { state, effects: carried };
  return {
    state,
    effects: [
      ...carried,
      {
        kind: 'api',
        tag: 'createRevisions',
        endpoint: 'demandRevisions.list',
        params: { projectId: state.projectId },
        query: { zoneSetRevisionId },
        ...common(state),
      },
    ],
  };
}

function submitCreateScenario(
  state: EditorState,
  cs: CreateScenarioState,
  areaId: string,
  env: ReducerEnv,
  enabled: boolean,
): Reduced {
  if (!enabled || cs.selectedId === null) return same(state);
  const attempt = newAttempt('createScenario', () => env.newAttemptKey());
  return {
    state: { ...state, createScenario: { ...cs, submit: { kind: 'inFlight', attempt } } },
    effects: [
      createScenarioEffect(
        state,
        toCreateScenarioRequest(cs.name, areaId, cs.selectedId),
        attempt.key,
      ),
      {
        kind: 'log',
        entry: {
          event: 'editor.createScenario.requested',
          projectId: state.projectId,
          areaId,
          demandRevisionId: cs.selectedId,
        },
      },
    ],
  };
}
function reduceCreateScenarioEvent(
  state: EditorState,
  event: EditorEvent,
  env: ReducerEnv,
): Reduced | null {
  const cs = state.createScenario;
  const a = env.availability;
  switch (event.type) {
    case 'createScenarioOpened':
    case 'createScenarioQuick': {
      if (
        cs === null ||
        state.mode !== 'area' ||
        !ready(state) ||
        !a['createScenario.open'] ||
        state.projectGone
      ) {
        return same(state);
      }
      if (cs.open) return same(state);
      const opened: EditorState = {
        ...state,
        createScenario: {
          ...initialCreateScenario(),
          open: true,
          quick: event.type === 'createScenarioQuick',
          name: event.name ?? '',
          revisions: { kind: 'loading' },
        },
      };
      // A revisions read that is still waiting for the zone set is started by `decideActive`.
      return state.zones.kind === 'loading' ? same(opened) : maybeLoadCreateRevisions(opened);
    }
    case 'createScenarioClosed':
      if (cs === null || cs.submit.kind === 'inFlight') return same(state);
      return { state: { ...state, createScenario: initialCreateScenario() }, effects: [] };
    case 'createScenarioName':
      // An edit after a failed attempt is a different request: the attempt, and its Idempotency-Key,
      // are dropped so a retry cannot send a new body under the old key.
      return cs === null || !cs.open || cs.submit.kind === 'inFlight'
        ? same(state)
        : {
            state: {
              ...state,
              createScenario: {
                ...cs,
                name: event.name,
                submit: cs.submit.kind === 'failed' ? { kind: 'idle' } : cs.submit,
              },
            },
            effects: [],
          };
    case 'createScenarioSelect': {
      if (cs === null || !cs.open || cs.submit.kind === 'inFlight' || cs.revisions.kind !== 'ready')
        return same(state);
      if (!cs.revisions.items.some((r) => r.demandRevisionId === event.demandRevisionId))
        return same(state);
      return {
        state: {
          ...state,
          createScenario: {
            ...cs,
            selectedId: event.demandRevisionId,
            submit: cs.submit.kind === 'failed' ? { kind: 'idle' } : cs.submit,
          },
        },
        effects: [],
      };
    }
    case 'createScenarioSubmit': {
      const areaId = state.area?.area.areaId;
      if (
        cs === null ||
        !cs.open ||
        areaId === undefined ||
        !a['createScenario.submit'] ||
        state.projectGone
      ) {
        return same(state);
      }
      const control = createControlState({
        name: cs.name,
        revisions: cs.revisions.kind === 'ready' ? cs.revisions.items : [],
        selectedId: cs.selectedId,
        hasReadyZoneSet: state.zones.kind !== 'none' && state.zones.activeId !== null,
        inFlight: cs.submit.kind === 'inFlight',
      });
      return submitCreateScenario(state, cs, areaId, env, control.kind === 'enabled');
    }
    case 'createScenarioRetry': {
      const areaId = state.area?.area.areaId;
      if (
        cs === null ||
        cs.submit.kind !== 'failed' ||
        cs.selectedId === null ||
        areaId === undefined ||
        state.projectGone
      ) {
        return same(state);
      }
      return {
        state: {
          ...state,
          createScenario: { ...cs, submit: { kind: 'inFlight', attempt: cs.submit.attempt } },
        },
        effects: [
          createScenarioEffect(
            state,
            toCreateScenarioRequest(cs.name, areaId, cs.selectedId),
            cs.submit.attempt.key,
          ),
        ],
      };
    }
    default:
      return null;
  }
}

function createScenarioEffect(
  state: EditorState,
  body: CreateScenarioRequest,
  key: string,
): Effect {
  return {
    kind: 'api',
    tag: 'createScenario',
    endpoint: 'scenarios.create',
    params: { projectId: state.projectId },
    body,
    idempotencyKey: key,
    ...common(state),
  };
}

function onCreateScenarioResult(state: EditorState, result: ApiResult<unknown>): Reduced {
  const cs = state.createScenario;
  if (cs === null || cs.submit.kind !== 'inFlight') return same(state);
  if (!result.ok) {
    return {
      state: {
        ...state,
        createScenario: {
          ...cs,
          // A failed one-click creation falls back to the dialog, which shows the error.
          quick: false,
          submit: { kind: 'failed', attempt: cs.submit.attempt, error: result.error },
        },
      },
      effects: [failureLog(state, 'editor.createScenario.failed', result.error)],
    };
  }
  const created = result.data as {
    scenario: { scenarioId: string; name: string; areaId: string };
    version: { versionId: string; demandRevisionId: string };
  };
  const params = new URLSearchParams();
  params.set('scenarioId', created.scenario.scenarioId);
  params.set('versionId', created.version.versionId);
  return {
    state: { ...state, createScenario: initialCreateScenario() },
    effects: [
      {
        kind: 'announce',
        key: 'editor.createScenario.done',
        params: { name: created.scenario.name },
      },
      {
        kind: 'log',
        entry: {
          event: 'editor.createScenario.succeeded',
          projectId: state.projectId,
          areaId: created.scenario.areaId,
          scenarioId: created.scenario.scenarioId,
          demandRevisionId: created.version.demandRevisionId,
          correlationId: result.correlationId,
        },
      },
      { kind: 'navigate', search: params.toString() },
    ],
  };
}

function onCreateRevisions(
  state: EditorState,
  result: ApiResult<unknown>,
  env: ReducerEnv,
): Reduced {
  const cs = state.createScenario;
  if (cs === null || cs.revisions.kind !== 'loading') return same(state);
  const revisions: RevisionList = result.ok
    ? { kind: 'ready', items: (result.data as { items: DemandPointerView[] }).items }
    : { kind: 'failed', error: result.error };
  // 27.8: the default demand revision is selected before the user acts, unless its data is invalid
  // (27.5). The user can still choose another revision.
  const selectedId =
    revisions.kind === 'ready' && state.defaultDemand.details.kind !== 'invalid'
      ? preselectDemandRevision(revisions.items, state.zones.activeId)
      : null;
  const next: CreateScenarioState = {
    ...cs,
    revisions,
    selectedId: selectedId ?? cs.selectedId,
  };
  const areaId = state.area?.area.areaId;
  if (next.quick) {
    // One-click creation: submit when the default is preselected, else show the dialog.
    if (
      areaId !== undefined &&
      next.selectedId !== null &&
      next.name.trim() !== '' &&
      env.availability['createScenario.submit'] &&
      !state.projectGone
    ) {
      return submitCreateScenario(state, next, areaId, env, true);
    }
    return { state: { ...state, createScenario: { ...next, quick: false } }, effects: [] };
  }
  return { state: { ...state, createScenario: next }, effects: [] };
}

// --- Study area selector -----------------------------------------------------------------------

function defaultBox(boundary: {
  coordinates: ReadonlyArray<ReadonlyArray<readonly number[]>>;
}): BoxDraft {
  const ring = boundary.coordinates[0] ?? [];
  const lons = ring.map((p) => p[0] as number);
  const lats = ring.map((p) => p[1] as number);
  const [w, e, s, n] = [Math.min(...lons), Math.max(...lons), Math.min(...lats), Math.max(...lats)];
  // A quarter of the Fixture_Boundary on each side, centered: a start the keyboard can move.
  const cx = (w + e) / 2;
  const cy = (s + n) / 2;
  const hw = (e - w) / 8;
  const hh = (n - s) / 8;
  const r = (v: number): number => Math.round(v * 1e7) / 1e7;
  return { west: r(cx - hw), east: r(cx + hw), south: r(cy - hh), north: r(cy + hh) };
}

export function openStudyArea(state: EditorState, env: ReducerEnv): Reduced {
  if (!env.availability['studyArea.prepare']) return same(state);
  const selector: StudyAreaSelectorState = {
    fixture: { kind: 'loading' },
    draft: null,
    name: '',
    validation: null,
    create: { kind: 'idle' },
    serverCodes: [],
    area: null,
  };
  return {
    state: { ...state, studyArea: selector },
    effects: [fixtureEffect(state)],
  };
}

function fixtureEffect(state: EditorState): Effect {
  return {
    kind: 'api',
    tag: 'fixtureBoundary',
    endpoint: 'fixtureBoundary.get',
    params: {},
    ...common(state),
  };
}

function validated(
  selector: StudyAreaSelectorState,
  draft: BoxDraft | null,
): StudyAreaSelectorState {
  if (selector.fixture.kind !== 'ready' || draft === null)
    return { ...selector, draft, validation: null };
  const validation = validateStudyAreaBox(
    boxDraftToPolygon(draft),
    selector.fixture.boundary,
    selector.fixture.maxKm2,
  );
  return { ...selector, draft, validation, serverCodes: [] };
}

function withSelector(state: EditorState, selector: StudyAreaSelectorState): EditorState {
  return { ...state, studyArea: selector };
}

function areaStatusEffect(area: StudyArea): Effect {
  return {
    kind: 'announce',
    key: `editor.studyArea.status.${area.status}` as 'editor.studyArea.status.READY',
  };
}

function reduceStudyAreaEvent(
  state: EditorState,
  event: EditorEvent,
  env: ReducerEnv,
): Reduced | null {
  const sel = state.studyArea;
  const a = env.availability;
  switch (event.type) {
    case 'studyAreaFixtureRetry':
      if (sel === null || sel.fixture.kind !== 'failed') return same(state);
      return {
        state: withSelector(state, { ...sel, fixture: { kind: 'loading' } }),
        effects: [fixtureEffect(state)],
      };
    case 'studyAreaBox': {
      if (
        sel === null ||
        !a['studyArea.draw'] ||
        sel.create.kind === 'inFlight' ||
        sel.create.kind === 'polling'
      )
        return same(state);
      const draft = event.draft;
      if (![draft.west, draft.south, draft.east, draft.north].every(Number.isFinite))
        return same(state);
      return { state: withSelector(state, validated(sel, draft)), effects: [] };
    }
    case 'studyAreaName':
      if (
        sel === null ||
        !a['studyArea.name'] ||
        sel.create.kind === 'inFlight' ||
        sel.create.kind === 'polling'
      )
        return same(state);
      return { state: withSelector(state, { ...sel, name: event.name }), effects: [] };
    case 'studyAreaPrepare': {
      if (sel === null || !a['studyArea.prepare'] || state.projectGone) return same(state);
      if (sel.create.kind === 'inFlight' || sel.create.kind === 'polling') return same(state);
      if (
        sel.draft === null ||
        sel.validation === null ||
        !sel.validation.valid ||
        sel.name.trim() === ''
      )
        return same(state);
      const attempt = newAttempt('studyArea', () => env.newAttemptKey());
      return {
        // A new attempt after a FAILED one starts clean: the old failure no longer describes it.
        state: withSelector(state, {
          ...sel,
          create: { kind: 'inFlight', attempt },
          serverCodes: [],
          area: sel.area?.status === 'FAILED' ? null : sel.area,
        }),
        effects: [
          studyAreaCreateEffect(state, sel, attempt.key),
          {
            kind: 'log',
            entry: { event: 'editor.studyArea.requested', projectId: state.projectId },
          },
        ],
      };
    }
    case 'studyAreaRetry': {
      if (sel === null || sel.create.kind !== 'failed' || state.projectGone || sel.draft === null)
        return same(state);
      return {
        state: withSelector(state, {
          ...sel,
          create: { kind: 'inFlight', attempt: sel.create.attempt },
        }),
        effects: [studyAreaCreateEffect(state, sel, sel.create.attempt.key)],
      };
    }
    case 'studyAreaOpenArea': {
      const areaId = sel?.area?.areaId;
      if (areaId === undefined) return same(state);
      return { state, effects: [{ kind: 'navigate', search: `areaId=${areaId}` }] };
    }
    default:
      return null;
  }
}

function studyAreaCreateEffect(
  state: EditorState,
  sel: StudyAreaSelectorState,
  key: string,
): Effect {
  return {
    kind: 'api',
    tag: 'studyAreaCreate',
    endpoint: 'areas.create',
    params: { projectId: state.projectId },
    body: { name: sel.name.trim(), boundary: boxDraftToPolygon(sel.draft as BoxDraft) },
    idempotencyKey: key,
    ...common(state),
  };
}

function onFixtureResult(state: EditorState, result: ApiResult<unknown>): Reduced {
  const sel = state.studyArea;
  if (sel === null || sel.fixture.kind !== 'loading') return same(state);
  if (!result.ok) {
    return {
      state: withSelector(state, { ...sel, fixture: { kind: 'failed', error: result.error } }),
      effects: [failureLog(state, 'editor.studyArea.fixture.failed', result.error)],
    };
  }
  const data = result.data as {
    fixtureBoundary: { type: 'Polygon'; coordinates: number[][][] };
    maxStudyAreaKm2: number;
  };
  const fixture = {
    kind: 'ready' as const,
    boundary: data.fixtureBoundary as never,
    maxKm2: data.maxStudyAreaKm2,
  };
  const ranged = { ...sel, fixture };
  const draft = sel.draft ?? defaultBox(data.fixtureBoundary);
  return { state: withSelector(state, validated(ranged, draft)), effects: [] };
}

/** Server-side boundary codes from a 400, kept even when the local check passed (18.20). */
function boundaryCodes(error: ClientError): string[] {
  return fieldErrorsOf(error)
    .filter((f) => f.path === '/boundary' || f.path.startsWith('/boundary/'))
    .map((f) => f.code);
}

function applyArea(
  state: EditorState,
  sel: StudyAreaSelectorState,
  area: StudyArea,
  attempt: DemandBuildAttempt,
  env: ReducerEnv,
): Reduced {
  const changed = sel.area?.status !== area.status;
  const effects: Effect[] = changed ? [areaStatusEffect(area)] : [];
  if (area.status === 'READY') {
    return {
      state: withSelector(state, { ...sel, area, create: { kind: 'done' } }),
      effects: [
        { kind: 'pollStop', tag: 'studyAreaPoll' },
        ...effects,
        {
          kind: 'log',
          entry: {
            event: 'editor.studyArea.ready',
            projectId: state.projectId,
            areaId: area.areaId,
          },
        },
      ],
    };
  }
  if (area.status === 'FAILED') {
    return {
      state: withSelector(state, { ...sel, area, create: { kind: 'done' } }),
      effects: [
        { kind: 'pollStop', tag: 'studyAreaPoll' },
        ...effects,
        {
          kind: 'log',
          entry: {
            level: 'warn',
            event: 'editor.studyArea.failed',
            projectId: state.projectId,
            areaId: area.areaId,
            failureCategory: area.failure?.code ?? 'UNKNOWN',
          },
        },
      ],
    };
  }
  const lastStartedAt = sel.create.kind === 'polling' ? sel.create.lastStartedAt : env.now();
  return {
    state: withSelector(state, {
      ...sel,
      area,
      create: { kind: 'polling', attempt, areaId: area.areaId, lastStartedAt },
    }),
    effects: [
      ...effects,
      {
        kind: 'pollSchedule',
        tag: 'studyAreaPoll',
        delayMs: nextPollDelay(lastStartedAt, env.now()),
      },
    ],
  };
}

function onStudyAreaCreateResult(
  state: EditorState,
  result: ApiResult<unknown>,
  env: ReducerEnv,
): Reduced {
  const sel = state.studyArea;
  if (sel === null || sel.create.kind !== 'inFlight') return same(state);
  const attempt = sel.create.attempt;
  if (!result.ok) {
    return {
      state: withSelector(state, {
        ...sel,
        create: { kind: 'failed', attempt, error: result.error },
        serverCodes: boundaryCodes(result.error),
      }),
      effects: [failureLog(state, 'editor.studyArea.failed', result.error)],
    };
  }
  return applyArea(state, sel, result.data as StudyArea, attempt, env);
}

function onStudyAreaPollTick(state: EditorState, env: ReducerEnv): Reduced {
  const sel = state.studyArea;
  if (sel === null || sel.create.kind !== 'polling') return same(state);
  return {
    state: withSelector(state, { ...sel, create: { ...sel.create, lastStartedAt: env.now() } }),
    effects: [
      {
        kind: 'api',
        tag: 'studyAreaPoll',
        endpoint: 'areas.get',
        params: { projectId: state.projectId, areaId: sel.create.areaId },
        ...common(state),
      },
    ],
  };
}

function onStudyAreaPollResult(
  state: EditorState,
  result: ApiResult<unknown>,
  env: ReducerEnv,
): Reduced {
  const sel = state.studyArea;
  if (sel === null || sel.create.kind !== 'polling') return same(state);
  if (!result.ok) {
    return {
      state: withSelector(state, {
        ...sel,
        create: { kind: 'failed', attempt: sel.create.attempt, error: result.error },
      }),
      effects: [
        { kind: 'pollStop', tag: 'studyAreaPoll' },
        failureLog(state, 'editor.studyArea.failed', result.error),
      ],
    };
  }
  return applyArea(state, sel, result.data as StudyArea, sel.create.attempt, env);
}

// --- Routing from reduce.ts --------------------------------------------------------------------

/** Events of this module. `null` means the event is not one of ours. */
export function reduceAuxEvent(
  state: EditorState,
  event: EditorEvent,
  env: ReducerEnv,
): Reduced | null {
  return (
    reduceZoneEvent(state, event, env) ??
    reduceDemandEvent(state, event, env) ??
    reduceDefaultDemandEvent(state, event, env) ??
    reduceReplaceDefault(state, event, env) ??
    reduceCreateScenarioEvent(state, event, env) ??
    reduceStudyAreaEvent(state, event, env) ??
    (event.type === 'pollTick' ? onPollTick(state, event.tag, env) : null)
  );
}

function onPollTick(state: EditorState, tag: string, env: ReducerEnv): Reduced {
  if (tag === 'studyAreaPoll') return onStudyAreaPollTick(state, env);
  if (tag === 'defaultDemandPoll') return onDefaultDemandPollTick(state, env);
  if (tag === 'demandBuildPoll') {
    const build = state.demand.build;
    if (build.kind !== 'polling') return same(state);
    return {
      state: withDemand(state, { build: { ...build, lastStartedAt: env.now() } }),
      effects: [pollBuild(state, build.build.demandBuildId)],
    };
  }
  return same(state);
}

/**
 * The default demand turned `READY` after the load: the zone reads of that load found no zone set
 * (it did not exist yet), so they run again, once, with the current token. The default revision
 * details are started by `applyDefaultDemand`; the create-scenario revisions follow the zone reads.
 * Nothing the user changed is overwritten: only a zone state that was never filled is read.
 */
function readZonesWhenDefaultReady(before: EditorState, reduced: Reduced): Reduced {
  const next = reduced.state;
  const wasReady = before.defaultDemand.current?.status === 'READY';
  const isReady =
    next.defaultDemand.current?.status === 'READY' &&
    next.defaultDemand.current.demandRevisionId !== undefined;
  const z = next.zones;
  if (
    wasReady ||
    !isReady ||
    next.mode !== 'area' ||
    !ready(next) ||
    (z.kind !== 'none' && z.kind !== 'notLoaded') ||
    z.draft.zones.length > 0 ||
    z.drawing ||
    z.pending.length > 0 ||
    next.demand.draft !== null
  ) {
    return reduced;
  }
  const reads = startZoneReads(next, true);
  const cs = reads.state.createScenario;
  const state =
    cs !== null && cs.open && cs.revisions.kind === 'ready' && cs.revisions.items.length === 0
      ? { ...reads.state, createScenario: { ...cs, revisions: { kind: 'loading' as const } } }
      : reads.state;
  return { state, effects: [...reduced.effects, ...reads.effects] };
}
/** API results of this module, by tag. `null` means the tag is not one of ours. */
export function reduceAuxApi(
  state: EditorState,
  tag: string,
  result: ApiResult<unknown>,
  env: ReducerEnv,
): Reduced | null {
  const defaultDemand = reduceDefaultDemandApi(state, tag, result, env);
  if (defaultDemand !== null) return readZonesWhenDefaultReady(state, defaultDemand);
  switch (tag) {
    case 'zonePointers':
      return onZonePointers(state, result);
    case 'demandPointer':
      return onDemandPointer(state, result);
    case 'zoneSet':
      return onZoneSetResult(state, result);
    case 'zonePresign':
      return onZonePresign(state, result);
    case 'odInputsPresign':
      return onOdInputsPresign(state, result);
    case 'zoneSave':
      return onZoneSaveResult(state, result);
    case 'fixtureBoundary':
      return onFixtureResult(state, result);
    case 'studyAreaCreate':
      return onStudyAreaCreateResult(state, result, env);
    case 'studyAreaPoll':
      return onStudyAreaPollResult(state, result, env);
    case 'createRevisions':
      return onCreateRevisions(state, result, env);
    case 'switchRevisions':
      return onSwitchRevisions(state, result);
    case 'createScenario':
      return onCreateScenarioResult(state, result);
    case 'demandBuildCreate':
      return onBuildCreateResult(state, result, env);
    case 'demandBuildPoll':
      return onBuildPollResult(state, result, env);
    case 'demandSwitch':
      return onSwitchResult(state, result);
    default:
      return null;
  }
}

export function reduceAuxArtifact(
  state: EditorState,
  role: string,
  outcome: ArtifactOutcome,
): Reduced | null {
  const defaultDemand = reduceDefaultDemandArtifact(state, role, outcome);
  if (defaultDemand !== null) return defaultDemand;
  if (role === 'zonesGeojson') return onZonesArtifact(state, outcome);
  if (role === 'odInputs') return onOdInputsArtifact(state, outcome);
  return null;
}

/**
 * What a loaded session starts: the zone reads in both modes and the Area_Mode dialog state. The
 * Network_Overlay does not wait for them, and a failure stays in the zone panel (19.16).
 */
export function afterLoad(state: EditorState, env: ReducerEnv): Reduced {
  const base: EditorState =
    state.mode === 'area' ? { ...state, createScenario: initialCreateScenario() } : state;
  const zones = startZoneReads(base);
  // The default demand status and details do not wait for the zone reads (27.2).
  const defaults = startDefaultDemand(zones.state, env);
  return { state: defaults.state, effects: [...zones.effects, ...defaults.effects] };
}

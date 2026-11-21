// The editor reducer (design "Session state and effects"). Pure and total over EditorEvent:
// `reduce(state, event, env)` returns the next state and the effects to perform. It reads no clock,
// no randomness, no storage and no network; the injected `ReducerEnv` supplies those values.
import {
  CreateScenarioVersionRequestSchema,
  PatchSetSchema,
  type ContractOf,
  type PatchSet,
} from '@simtj/contracts';
import {
  applyEdit,
  buildNetworkContext,
  emptyHistory,
  normalizePatchSet,
  record,
  redo,
  undo,
  validatePatchSet,
  type EditRejection,
  type NetworkContext,
  type OpIdSource,
} from '@simtj/scenario-engine';
import type { ApiResult, ClientError } from '../../../shared';
import { newAttempt, type Attempt } from './attempts';
import type { ControlAvailability } from './control-permissions';
import type { Effect } from './effects';
import {
  hasUnsavedChanges,
  initialEditorState,
  type ArtifactRole,
  type EditorState,
  type LoadProgress,
  type Scenario,
  type ScenarioVersion,
  type StudyArea,
} from './editor-state';
import type { ArtifactOutcome, EditorEvent } from './events';
import { deriveRunGate } from './run-gate';
import { guardsUnsavedWork } from './unsaved-work';
import {
  STUDY_AREA_EVENT_TYPES,
  reduceStudyArea,
  reduceStudyAreaApi,
  type StudyAreaEvent,
} from '../study-area/study-area-state';
import {
  DEMAND_EVENT_TYPES,
  dropFailedBuildOnZoneChange,
  initialDemand,
  reduceDemand,
  reduceDemandApi,
  type DemandEvent,
} from '../demand/demand-state';
import {
  ZONE_EVENT_TYPES,
  initialZones,
  reduceZones,
  reduceZonesApi,
  type ZoneEvent,
} from '../zones/zone-state';

export interface ReducerEnv {
  newAttemptKey(): string;
  nextOpId(): string;
  random(): number;
  now(): number;
  newCorrelationId(): string;
  readonly availability: ControlAvailability;
}

export interface Reduced {
  readonly state: EditorState;
  readonly effects: readonly Effect[];
}

const ARTIFACT_ROLES: readonly ArtifactRole[] = [
  'roads',
  'networkIdIndex',
  'featureIndex',
  'interventions',
];

const EMPTY_PROGRESS: LoadProgress = Object.freeze({
  scenario: null,
  version: null,
  area: null,
  presigned: [],
  artifacts: {},
});

const same = (state: EditorState): Reduced => ({ state, effects: [] });

function opIds(env: ReducerEnv): OpIdSource {
  return { next: () => env.nextOpId() };
}

function errorCode(error: ClientError): string {
  return error.envelope.code;
}

function fieldErrorCodes(error: ClientError): readonly string[] {
  const envelope = error.envelope as { fieldErrors?: ReadonlyArray<{ code: string }> };
  return (envelope.fieldErrors ?? []).map((f) => f.code);
}

/** Adds the effects every transition owes: the run gate and the `beforeunload` registration. */
function finalize(
  prev: EditorState,
  next: EditorState,
  effects: readonly Effect[],
  env: ReducerEnv,
): Reduced {
  const out: Effect[] = [...effects];
  const gate = deriveRunGate({
    runCreateAllowed: env.availability.runGate,
    areaMode: next.mode !== 'version' || next.version === null,
    readOnly: next.readOnly,
    scenarioVersionId: next.version?.version.versionId ?? null,
    validationValid: next.validation?.valid ?? false,
    hasUnsavedChanges: hasUnsavedChanges(next),
    previewOpen: next.preview !== null,
  });
  let state = next;
  if (JSON.stringify(gate) !== JSON.stringify(prev.lastRunGate)) {
    out.push({ kind: 'busRunGate', gate });
    state = { ...state, lastRunGate: gate };
  }
  // In Area_Mode there is no Working_Patch_Set: the zone draft, the trip draft and the built
  // revisions are guarded instead, because nothing reads them back (25.4, unsaved-work.ts).
  const wantUnload = guardsUnsavedWork(state);
  if (wantUnload !== state.beforeUnloadRegistered) {
    out.push({ kind: 'beforeUnload', register: wantUnload });
    state = { ...state, beforeUnloadRegistered: wantUnload };
  }
  return { state, effects: out };
}

export function reduce(prev: EditorState, event: EditorEvent, env: ReducerEnv): Reduced {
  const step = reduceInner(prev, event, env);
  if (step.state === prev && step.effects.length === 0) return step;
  return finalize(prev, step.state, step.effects, env);
}

function isStudyAreaEvent(event: EditorEvent): event is StudyAreaEvent {
  return (STUDY_AREA_EVENT_TYPES as readonly string[]).includes(event.type);
}
function isZoneEvent(event: EditorEvent): event is ZoneEvent {
  return (ZONE_EVENT_TYPES as readonly string[]).includes(event.type);
}
function isDemandEvent(event: EditorEvent): event is DemandEvent {
  return (DEMAND_EVENT_TYPES as readonly string[]).includes(event.type);
}
function reduceInner(state: EditorState, event: EditorEvent, env: ReducerEnv): Reduced {
  if (isStudyAreaEvent(event)) return reduceStudyArea(state, event, env);
  if (isZoneEvent(event)) {
    const out = reduceZones(state, event, env);
    return { state: dropFailedBuildOnZoneChange(state, out.state), effects: out.effects };
  }
  if (isDemandEvent(event)) return reduceDemand(state, event, env);
  switch (event.type) {
    case 'loadRequested':
      return startLoad(state, event.route, event.projectId, env);
    case 'loadRetry':
      return startLoad(state, state.route, state.projectId, env);
    case 'apiResult':
      return onApiResult(state, event.tag, event.token, event.result, env);
    case 'artifactResult':
      return onArtifactResult(state, event.role, event.token, event.outcome, env);
    case 'availabilityChanged':
      return onAvailability(state, env);
    case 'select':
      return onSelect(state, event.selection);
    case 'selectionCleared':
      return onSelectionCleared(state, event.announce ?? 'none');
    case 'networkMismatchOnClick':
      return { state, effects: [{ kind: 'announce', key: 'editor.load.mismatch' }] };
    case 'highlight':
      return { state: { ...state, highlight: event.ids }, effects: [] };
    case 'showOnMap':
      return {
        state: { ...state, highlight: event.ids },
        effects: [{ kind: 'fitFeatures', ids: event.ids }],
      };
    case 'edit':
      return onEdit(state, event.action, env);
    case 'undo':
      return onHistoryStep(state, 'undo');
    case 'redo':
      return onHistoryStep(state, 'redo');
    case 'routeDraftChanged':
      return state.readOnly
        ? same(state)
        : { state: { ...state, routeDraft: event.draft }, effects: [] };
    case 'saveRequested':
      return onSaveRequested(state, env);
    case 'saveRetry':
      return onSaveRetry(state);
    case 'conflictSaveAsBranch':
      return onSaveAsBranch(state, env);
    case 'conflictKeepEditing':
      return state.save.kind === 'conflict'
        ? { state: { ...state, save: { kind: 'idle' } }, effects: [] }
        : same(state);
    case 'saveErrorDismissed':
      return state.save.kind === 'failed'
        ? { state: { ...state, save: { kind: 'idle' } }, effects: [] }
        : same(state);
    case 'conflictReloadConfirmed':
      return state.save.kind === 'conflict'
        ? startLoad(
            { ...state, working: null },
            // The head version: the route keeps the scenario but drops the version.
            {
              mode: 'version',
              ...(state.route.scenarioId === undefined
                ? {}
                : { scenarioId: state.route.scenarioId }),
            },
            state.projectId,
            env,
          )
        : same(state);
    case 'cameraMoved':
      return { state, effects: [{ kind: 'cameraWrite', view: event.view }] };
  }
}

// --- Load -------------------------------------------------------------------------------------

function startLoad(
  prev: EditorState,
  route: EditorState['route'],
  projectId: string,
  env: ReducerEnv,
): Reduced {
  const token = prev.loadToken + 1;
  const correlationId = env.newCorrelationId();
  const base: EditorState = {
    ...initialEditorState(projectId, route),
    loadToken: token,
    correlationId,
    canSave: env.availability.save,
    readOnly: !env.availability.save,
    lastRunGate: prev.lastRunGate,
    beforeUnloadRegistered: prev.beforeUnloadRegistered,
  };
  if (route.mode === 'picker') {
    // `?view=studyArea` opens the Study_Area_Selector: read the Zona Río rectangle under this load.
    if (route.view === 'studyArea') return reduceStudyArea(base, { type: 'studyAreaOpened' }, env);
    return { state: base, effects: [] };
  }
  const loading: EditorState = { ...base, load: { kind: 'loading', progress: EMPTY_PROGRESS } };
  const log: Effect = { kind: 'log', entry: { event: 'editor.load.started', projectId } };
  if (route.mode === 'area' && route.areaId !== undefined) {
    return {
      state: loading,
      effects: [
        log,
        {
          kind: 'api',
          tag: 'area',
          endpoint: 'areas.get',
          params: { projectId, areaId: route.areaId },
          token,
          correlationId,
        },
      ],
    };
  }
  const scenarioId = route.scenarioId ?? '';
  const effects: Effect[] = [
    log,
    {
      kind: 'api',
      tag: 'scenario',
      endpoint: 'scenarios.get',
      params: { projectId, scenarioId },
      token,
      correlationId,
    },
  ];
  if (route.versionId !== undefined) {
    effects.push({
      kind: 'api',
      tag: 'version',
      endpoint: 'versions.get',
      params: { projectId, scenarioId, versionId: route.versionId },
      token,
      correlationId,
    });
  }
  return { state: loading, effects };
}

function failLoad(state: EditorState, error: ClientError): Reduced {
  return {
    state: { ...state, load: { kind: 'error', error } },
    effects: [
      {
        kind: 'log',
        entry: {
          level: 'warn',
          event: 'editor.load.failed',
          projectId: state.projectId,
          correlationId: error.envelope.correlationId,
          failureCategory: errorCode(error),
        },
      },
    ],
  };
}

/** Requests that become possible once the progress changed. */
function nextLoadRequests(state: EditorState, progress: LoadProgress): Effect[] {
  const { scenario, version, area } = progress;
  const out: Effect[] = [];
  const common = { token: state.loadToken, correlationId: state.correlationId };
  const projectId = state.projectId;
  if (state.mode === 'version') {
    if (scenario !== null && version !== null && area !== null && progress.presigned.length === 0) {
      const networkRevisionId = version.networkRevisionId;
      const areaId = scenario.areaId;
      out.push(
        {
          kind: 'api',
          tag: 'presign.roads',
          endpoint: 'network.artifact',
          params: { projectId, areaId, networkRevisionId, role: 'roads' },
          ...common,
        },
        {
          kind: 'api',
          tag: 'presign.networkIdIndex',
          endpoint: 'network.artifact',
          params: { projectId, areaId, networkRevisionId, role: 'networkIdIndex' },
          ...common,
        },
        {
          kind: 'api',
          tag: 'presign.featureIndex',
          endpoint: 'network.featureIndex',
          params: { projectId, areaId, networkRevisionId },
          ...common,
        },
        {
          kind: 'api',
          tag: 'presign.interventions',
          endpoint: 'versions.artifact',
          params: { projectId, scenarioId: scenario.scenarioId, versionId: version.versionId },
          ...common,
        },
      );
    }
  } else if (area !== null && progress.presigned.length === 0 && area.status === 'READY') {
    const networkRevisionId = area.networkRevisionId;
    if (networkRevisionId !== undefined) {
      const params = { projectId, areaId: area.areaId, networkRevisionId };
      out.push(
        {
          kind: 'api',
          tag: 'presign.roads',
          endpoint: 'network.artifact',
          params: { ...params, role: 'roads' },
          ...common,
        },
        {
          kind: 'api',
          tag: 'presign.networkIdIndex',
          endpoint: 'network.artifact',
          params: { ...params, role: 'networkIdIndex' },
          ...common,
        },
        {
          kind: 'api',
          tag: 'presign.featureIndex',
          endpoint: 'network.featureIndex',
          params,
          ...common,
        },
      );
    }
  }
  return out;
}

const PRESIGN_TAGS: Readonly<Record<string, ArtifactRole>> = {
  'presign.roads': 'roads',
  'presign.networkIdIndex': 'networkIdIndex',
  'presign.featureIndex': 'featureIndex',
  'presign.interventions': 'interventions',
};

function withProgress(state: EditorState, progress: LoadProgress): EditorState {
  return { ...state, load: { kind: 'loading', progress } };
}

function onApiResult(
  state: EditorState,
  tag: import('./effects').ApiTag,
  token: number,
  result: ApiResult<unknown>,
  env: ReducerEnv,
): Reduced {
  if (token !== state.loadToken) return same(state);
  if (tag === 'fixtureBoundary' || tag === 'areaCreate' || tag === 'areaPoll') {
    return reduceStudyAreaApi(state, tag, result, env);
  }
  if (tag === 'zoneSetCreate') {
    const out = reduceZonesApi(state, result);
    return { state: dropFailedBuildOnZoneChange(state, out.state), effects: out.effects };
  }
  if (tag === 'demandBuildCreate' || tag === 'demandBuildPoll' || tag === 'demandRevision') {
    return reduceDemandApi(state, tag, result, env);
  }
  if (tag === 'save') return onSaveResult(state, result);
  if (tag === 'saveHead') return onSaveHeadResult(state, result);
  if (state.load.kind !== 'loading') return same(state);
  const progress = state.load.progress;
  if (!result.ok) return failLoad(state, result.error);
  const common = { token: state.loadToken, correlationId: state.correlationId };

  if (tag === 'scenario') {
    const scenario = result.data as Scenario;
    const next: LoadProgress = { ...progress, scenario };
    const effects: Effect[] = [
      {
        kind: 'api',
        tag: 'area',
        endpoint: 'areas.get',
        params: { projectId: state.projectId, areaId: scenario.areaId },
        ...common,
      },
    ];
    if (state.route.versionId === undefined) {
      effects.push({
        kind: 'api',
        tag: 'version',
        endpoint: 'versions.get',
        params: {
          projectId: state.projectId,
          scenarioId: scenario.scenarioId,
          versionId: scenario.headVersionId,
        },
        ...common,
      });
    }
    return { state: withProgress(state, next), effects };
  }
  if (tag === 'version') {
    const next: LoadProgress = { ...progress, version: result.data as ScenarioVersion };
    return advance(state, next);
  }
  if (tag === 'area') {
    const area = result.data as StudyArea;
    if (state.mode === 'area' && area.status !== 'READY') {
      return {
        state: { ...state, load: { kind: 'areaNotReady', status: area.status } },
        effects: [],
      };
    }
    return advance(state, { ...progress, area });
  }
  const role = PRESIGN_TAGS[tag];
  if (role === undefined) return same(state);
  const url = (result.data as ContractOf<'PresignedArtifact'>).url;
  return {
    state,
    effects: [{ kind: 'fetchArtifact', role, url, ...common }],
  };
}

function advance(state: EditorState, progress: LoadProgress): Reduced {
  const requests = nextLoadRequests(state, progress);
  const presigned = requests.length > 0 ? [...ARTIFACT_ROLES] : progress.presigned;
  return {
    state: withProgress(state, { ...progress, presigned }),
    effects: requests,
  };
}

function onArtifactResult(
  state: EditorState,
  role: ArtifactRole,
  token: number,
  outcome: ArtifactOutcome,
  env: ReducerEnv,
): Reduced {
  if (token !== state.loadToken || state.load.kind !== 'loading') return same(state);
  if (!outcome.ok) {
    // A fetch or parse failure of one artifact: no partial overlay (1.8, 13.3).
    if (outcome.error.envelope.code === 'VALIDATION_ERROR') {
      return {
        state: { ...state, load: { kind: 'invalid', correlationId: state.correlationId } },
        effects: [
          {
            kind: 'log',
            entry: {
              level: 'warn',
              event: 'editor.load.invalid',
              projectId: state.projectId,
              correlationId: state.correlationId,
              failureCategory: 'ARTIFACT_INVALID',
            },
          },
        ],
      };
    }
    return failLoad(state, outcome.error);
  }
  const artifacts = { ...state.load.progress.artifacts, [role]: outcome.value };
  const progress: LoadProgress = { ...state.load.progress, artifacts };
  const need = state.mode === 'version' ? 4 : 3;
  if (Object.keys(artifacts).length < need)
    return { state: withProgress(state, progress), effects: [] };
  return complete(state, progress, env);
}

function complete(state: EditorState, progress: LoadProgress, env: ReducerEnv): Reduced {
  const { roads, networkIdIndex: index, featureIndex, interventions } = progress.artifacts;
  const area = progress.area;
  if (roads === undefined || index === undefined || featureIndex === undefined || area === null) {
    return failInvalid(state);
  }
  const versionMode = state.mode === 'version';
  const version = progress.version;
  const scenario = progress.scenario;
  if (versionMode && (version === null || scenario === null || interventions === undefined)) {
    return failInvalid(state);
  }
  const expected = versionMode
    ? (version as ScenarioVersion).networkRevisionId
    : area.networkRevisionId;
  const seen = [
    roads.networkRevisionId,
    index.networkRevisionId,
    featureIndex.networkRevisionId,
    ...(interventions === undefined ? [] : [interventions.baseNetworkRevisionId]),
    ...(scenario === null ? [] : [scenario.networkRevisionId]),
  ];
  if (seen.some((id) => id !== expected)) return failMismatch(state);
  const built = buildNetworkContext(index, roads);
  if (!built.ok) {
    return built.errors.some((e) => e.code === 'NETWORK_REVISION_MISMATCH')
      ? failMismatch(state)
      : failInvalid(state);
  }
  const context = built.context;
  const areaContext = { area, roads, index, featureIndex, context };
  const readOnly = !env.availability.save;
  const effects: Effect[] = [
    {
      kind: 'log',
      entry: {
        event: 'editor.load.ready',
        projectId: state.projectId,
        areaId: area.areaId,
        correlationId: state.correlationId,
        ...(version === null ? {} : { scenarioVersionId: version.versionId }),
      },
    },
    { kind: 'cameraRestore' },
  ];
  if (readOnly) effects.push({ kind: 'announce', key: 'editor.readOnly.announce' });
  if (!versionMode || version === null || scenario === null || interventions === undefined) {
    return {
      state: {
        ...state,
        load: { kind: 'ready' },
        area: areaContext,
        readOnly: true,
        canSave: env.availability.save,
        zones: initialZones(area.areaId, area.networkRevisionId ?? ''),
        demand: initialDemand(),
      },
      effects,
    };
  }
  const validation = validatePatchSet(interventions, context);
  effects.push({
    kind: 'busMapView',
    scenarioVersionId: version.versionId,
    selectedFeature: null,
  });
  return {
    state: {
      ...state,
      load: { kind: 'ready' },
      area: areaContext,
      version: {
        scenario,
        version,
        headAtLoad: scenario.headVersionId,
        loadedPatchSet: interventions,
      },
      working: interventions,
      history: emptyHistory,
      validation,
      readOnly,
      canSave: env.availability.save,
    },
    effects,
  };
}

function failInvalid(state: EditorState): Reduced {
  return {
    state: { ...state, load: { kind: 'invalid', correlationId: state.correlationId } },
    effects: [
      {
        kind: 'log',
        entry: {
          level: 'warn',
          event: 'editor.load.invalid',
          projectId: state.projectId,
          correlationId: state.correlationId,
          failureCategory: 'NETWORK_CONTEXT_INVALID',
        },
      },
    ],
  };
}

function failMismatch(state: EditorState): Reduced {
  return {
    state: { ...state, load: { kind: 'mismatch', correlationId: state.correlationId } },
    effects: [
      {
        kind: 'log',
        entry: {
          level: 'warn',
          event: 'editor.load.mismatch',
          projectId: state.projectId,
          correlationId: state.correlationId,
          failureCategory: 'NETWORK_REVISION_MISMATCH',
        },
      },
    ],
  };
}

// --- Selection --------------------------------------------------------------------------------

function featureName(ctx: NetworkContext | undefined, kind: string, id: string): string {
  if (ctx === undefined) return id;
  if (kind === 'edge') return ctx.edges.get(id)?.name ?? id;
  return id;
}

function onSelect(state: EditorState, selection: EditorState['selection']): Reduced {
  if (selection === null || state.load.kind !== 'ready' || state.area === null) return same(state);
  const ctx = state.area.context;
  let chosen = selection;
  if (selection.kind === 'edge') {
    const info = ctx.edges.get(selection.id);
    if (info === undefined) return same(state);
    chosen = { kind: 'edge', id: info.canonicalEdgeId };
  } else if (selection.kind === 'junction') {
    if (!ctx.junctions.has(selection.id)) return same(state);
  } else if (selection.kind === 'stop') {
    if (!ctx.stops.has(selection.id)) return same(state);
  }
  const name = featureName(ctx, chosen.kind, chosen.id);
  const announceKey =
    chosen.kind === 'edge'
      ? 'editor.select.edge'
      : chosen.kind === 'junction'
        ? 'editor.select.junction'
        : 'editor.select.stop';
  return {
    state: { ...state, selection: chosen, routeDraft: state.routeDraft },
    effects: [
      { kind: 'announce', key: announceKey, params: { name } },
      {
        kind: 'busMapView',
        scenarioVersionId: state.version?.version.versionId ?? null,
        selectedFeature:
          chosen.kind === 'edge' || chosen.kind === 'junction'
            ? { kind: chosen.kind, id: chosen.id }
            : null,
      },
    ],
  };
}

function onSelectionCleared(state: EditorState, announceMode: 'none' | 'noFeature'): Reduced {
  if (state.selection === null && announceMode === 'none') return same(state);
  return {
    state: { ...state, selection: null },
    effects: [
      ...(announceMode === 'noFeature'
        ? ([{ kind: 'announce', key: 'editor.select.none' }] as const)
        : []),
      {
        kind: 'busMapView',
        scenarioVersionId: state.version?.version.versionId ?? null,
        selectedFeature: null,
      },
    ],
  };
}

// --- Editing ----------------------------------------------------------------------------------

function canEdit(state: EditorState): boolean {
  return (
    state.load.kind === 'ready' &&
    !state.readOnly &&
    state.save.kind !== 'inFlight' &&
    state.area !== null &&
    state.working !== null &&
    state.version !== null
  );
}

function issueAnnouncement(state: EditorState): Effect {
  const errors = (state.validation?.issues ?? []).filter((i) => i.severity === 'ERROR').length;
  return errors === 0
    ? { kind: 'announce', key: 'editor.announce.noErrors' }
    : { kind: 'announce', key: 'editor.announce.errors', params: { count: String(errors) } };
}

function onEdit(
  state: EditorState,
  action: import('@simtj/scenario-engine').EditAction,
  env: ReducerEnv,
): Reduced {
  if (!canEdit(state)) return same(state);
  const ctx = (state.area as NonNullable<EditorState['area']>).context;
  const working = state.working as PatchSet;
  const result = applyEdit(ctx, working, action, opIds(env));
  if (!result.ok) {
    return { state, effects: [{ kind: 'announce', key: rejectionKey(result.reason) }] };
  }
  if (!result.changed) return same(state);
  const next: EditorState = {
    ...state,
    working: result.patchSet,
    history: record(state.history, working),
    validation: validatePatchSet(result.patchSet, ctx),
    routeDraft:
      action.kind === 'upsertRoute' && state.routeDraft?.routeId === action.route.routeId
        ? null
        : state.routeDraft,
  };
  return {
    state: next,
    effects: [
      {
        kind: 'announce',
        key: 'editor.announce.edited',
        params: { count: String(result.patchSet.operations.length) },
      },
      issueAnnouncement(next),
      {
        kind: 'log',
        entry: {
          event: 'editor.edit',
          projectId: state.projectId,
          operationCount: result.patchSet.operations.length,
          issueCodes: (next.validation?.issues ?? []).map((i) => i.code),
        },
      },
    ],
  };
}

function rejectionKey(reason: EditRejection): import('./effects').MessageEffect['key'] {
  return `editor.edit.rejected.${reason}`;
}

function onHistoryStep(state: EditorState, which: 'undo' | 'redo'): Reduced {
  if (!canEdit(state)) return same(state);
  const ctx = (state.area as NonNullable<EditorState['area']>).context;
  const working = state.working as PatchSet;
  const stepped = which === 'undo' ? undo(state.history, working) : redo(state.history, working);
  if (stepped === null) return same(state);
  const next: EditorState = {
    ...state,
    working: stepped.patchSet,
    history: stepped.history,
    validation: validatePatchSet(stepped.patchSet, ctx),
  };
  return {
    state: next,
    effects: [
      {
        kind: 'announce',
        key: which === 'undo' ? 'editor.announce.undone' : 'editor.announce.redone',
      },
      issueAnnouncement(next),
    ],
  };
}

// --- Role changes -----------------------------------------------------------------------------

function onAvailability(state: EditorState, env: ReducerEnv): Reduced {
  const canSave = env.availability.save;
  if (canSave === state.canSave) return same(state);
  if (state.load.kind !== 'ready')
    return { state: { ...state, canSave, readOnly: !canSave }, effects: [] };
  // The Working_Patch_Set and Edit_History stay (15.14); only the ability to change them goes.
  const becameReadOnly = !canSave;
  return {
    state: {
      ...state,
      canSave,
      readOnly: !canSave,
      roleChangedNotice: becameReadOnly
        ? hasUnsavedChanges(state) || state.history.past.length > 0
        : false,
    },
    effects: becameReadOnly ? [{ kind: 'announce', key: 'editor.readOnly.announce' }] : [],
  };
}

// --- Save -------------------------------------------------------------------------------------

function saveRequestFor(state: EditorState, expectedHeadVersionId: string): unknown {
  if (state.version === null || state.working === null) return null;
  return {
    parentVersionId: state.version.version.versionId,
    expectedHeadVersionId,
    demandRevisionId: state.version.version.demandRevisionId,
    patchSet: normalizePatchSet(state.working),
  };
}

function saveEffect(state: EditorState, attempt: Attempt, expectedHead: string): Effect | null {
  const body = saveRequestFor(state, expectedHead);
  if (body === null || state.version === null) return null;
  return {
    kind: 'api',
    tag: 'save',
    endpoint: 'versions.create',
    params: { projectId: state.projectId, scenarioId: state.version.scenario.scenarioId },
    body,
    idempotencyKey: attempt.key,
    token: state.loadToken,
    correlationId: state.correlationId,
  };
}

function onSaveRequested(state: EditorState, env: ReducerEnv): Reduced {
  if (!canEdit(state) || state.version === null) return same(state);
  if (state.validation === null || !state.validation.valid || !hasUnsavedChanges(state))
    return same(state);
  if (state.save.kind === 'conflict') return same(state);
  const attempt = newAttempt('save', () => env.newAttemptKey());
  const effect = saveEffect(state, attempt, state.version.headAtLoad);
  if (effect === null) return same(state);
  return {
    state: { ...state, save: { kind: 'inFlight', attempt }, serverIssueCodes: [] },
    effects: [
      { kind: 'announce', key: 'editor.announce.saving' },
      effect,
      {
        kind: 'log',
        entry: {
          event: 'editor.save.requested',
          projectId: state.projectId,
          scenarioId: state.version.scenario.scenarioId,
          operationCount: state.working?.operations.length ?? 0,
        },
      },
    ],
  };
}

/** Manual "Try again": the same attempt, so the same Idempotency-Key (ED-10). */
function onSaveRetry(state: EditorState): Reduced {
  if (state.save.kind !== 'failed' || state.version === null) return same(state);
  const attempt = state.save.attempt;
  const effect = saveEffect(state, attempt, state.version.headAtLoad);
  if (effect === null) return same(state);
  return {
    state: { ...state, save: { kind: 'inFlight', attempt } },
    effects: [{ kind: 'announce', key: 'editor.announce.saving' }, effect],
  };
}

function onSaveAsBranch(state: EditorState, env: ReducerEnv): Reduced {
  if (state.save.kind !== 'conflict' || state.version === null) return same(state);
  const attempt = newAttempt('saveBranch', () => env.newAttemptKey());
  return {
    state: { ...state, save: { kind: 'inFlight', attempt } },
    effects: [
      { kind: 'announce', key: 'editor.announce.saving' },
      {
        kind: 'api',
        tag: 'saveHead',
        endpoint: 'scenarios.get',
        params: { projectId: state.projectId, scenarioId: state.version.scenario.scenarioId },
        token: state.loadToken,
        correlationId: state.correlationId,
      },
    ],
  };
}

function onSaveHeadResult(state: EditorState, result: ApiResult<unknown>): Reduced {
  if (state.save.kind !== 'inFlight' || state.version === null) return same(state);
  const attempt = state.save.attempt;
  if (!result.ok) {
    return {
      state: { ...state, save: { kind: 'failed', attempt, error: result.error } },
      effects: [],
    };
  }
  const head = (result.data as Scenario).headVersionId;
  const effect = saveEffect(state, attempt, head);
  if (effect === null) return same(state);
  return {
    state: { ...state, version: { ...state.version, headAtLoad: head } },
    effects: [effect],
  };
}

function onSaveResult(state: EditorState, result: ApiResult<unknown>): Reduced {
  if (state.save.kind !== 'inFlight' || state.version === null || state.working === null)
    return same(state);
  const attempt = state.save.attempt;
  if (result.ok) {
    const saved = result.data as ScenarioVersion;
    const patchSet = normalizePatchSet(state.working);
    return {
      state: {
        ...state,
        save: { kind: 'idle' },
        version: {
          scenario: { ...state.version.scenario, headVersionId: saved.versionId },
          version: saved,
          headAtLoad: saved.versionId,
          loadedPatchSet: patchSet,
        },
        working: patchSet,
        history: emptyHistory,
        roleChangedNotice: false,
      },
      effects: [
        { kind: 'announce', key: 'editor.announce.saved', params: { versionId: saved.versionId } },
        {
          kind: 'log',
          entry: {
            event: 'editor.save.succeeded',
            projectId: state.projectId,
            scenarioId: saved.scenarioId,
            scenarioVersionId: saved.versionId,
            correlationId: result.correlationId,
            operationCount: saved.operationCount,
          },
        },
        {
          kind: 'busMapView',
          scenarioVersionId: saved.versionId,
          selectedFeature: null,
        },
        { kind: 'navigate', search: routeSearch(state, saved.versionId) },
      ],
    };
  }
  const error = result.error;
  const code = errorCode(error);
  const logEntry = {
    level: 'warn' as const,
    event: 'editor.save.failed',
    projectId: state.projectId,
    correlationId: error.envelope.correlationId,
    failureCategory: code,
  };
  if (code === 'VERSION_CONFLICT') {
    return {
      state: { ...state, save: { kind: 'conflict', attempt, error } },
      effects: [{ kind: 'log', entry: logEntry }],
    };
  }
  const codes = fieldErrorCodes(error);
  const drift =
    code === 'VALIDATION_ERROR' && codes.length > 0 && !codes.includes('DEMAND_SWITCH_REQUIRED');
  return {
    state: {
      ...state,
      save: { kind: 'failed', attempt, error },
      projectGone: state.projectGone || code === 'NOT_FOUND',
      serverIssueCodes: drift ? codes : [],
    },
    effects: [
      {
        kind: 'log',
        entry: drift
          ? { ...logEntry, failureCategory: 'VALIDATION_DRIFT', issueCodes: codes }
          : logEntry,
      },
    ],
  };
}

function routeSearch(state: EditorState, versionId: string): string {
  const params = new URLSearchParams();
  if (state.version !== null) params.set('scenarioId', state.version.scenario.scenarioId);
  params.set('versionId', versionId);
  if (state.route.areaId !== undefined) params.set('areaId', state.route.areaId);
  return params.toString();
}

/** Exported for the request-shape property: parses a save body with the contract. */
export function isValidSaveRequest(body: unknown): boolean {
  return (
    CreateScenarioVersionRequestSchema.safeParse(body).success &&
    PatchSetSchema.safeParse((body as { patchSet?: unknown }).patchSet).success
  );
}

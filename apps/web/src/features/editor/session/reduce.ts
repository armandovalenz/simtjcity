// The editor reducer (design "Session state and effects"). Pure and total over EditorEvent:
// `reduce(state, event, env)` returns the next state and the effects to perform. It reads no clock,
// no randomness, no storage and no network; the injected `ReducerEnv` supplies those values.
import {
  CURRENT_SCHEMA_VERSION,
  CreateScenarioVersionRequestSchema,
  PatchSetSchema,
  mergeCandidateOperations,
  type ContractOf,
  type PatchSet,
  type PlanningProposal,
} from '@simtj/contracts';
import {
  applyEdit,
  buildNetworkContext,
  emptyHistory,
  normalizePatchSet,
  record,
  redo,
  resetSignalJunctionIds,
  undo,
  validatePatchSet,
  withSignalPrograms,
  type EditRejection,
  type NetworkContext,
  type OpIdSource,
} from '@simtj/scenario-engine';
import type { ApiResult, ClientError } from '../../../shared';
import { indexGeometry } from '../map/network-geometry';
import { signalProgramIds } from '../map/signal-sharing';
import { newAttempt, type Attempt } from './attempts';
import {
  approveControlState,
  buildProposalPreview,
  findCandidate,
  hasNetworkMismatch,
} from '../proposals/proposal-preview';
import { mergeSummary } from '../proposals/merge-summary';
import type { ControlAvailability } from './control-permissions';
import { nextPollDelay } from './poll';
import type { Effect } from './effects';
import {
  hasUnsavedChanges,
  initialEditorState,
  demandDraftDirty,
  zoneDraftDirty,
  type ArtifactRole,
  type EditorState,
  type LoadProgress,
  type Scenario,
  type ScenarioVersion,
  type StudyArea,
} from './editor-state';
import type { ArtifactOutcome, EditorEvent, HelperProposalCard } from './events';
import { deriveRunGate } from './run-gate';
import {
  afterLoad,
  openStudyArea,
  reduceAuxApi,
  reduceAuxArtifact,
  reduceAuxEvent,
} from './reduce-aux';
import type { ArtifactSchemaId } from './effects';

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
  'networkGeometry',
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
  // The guard follows the patch set where the session edits one, and the Zone_Draft where the
  // role may save zones (11.7, 15.8, 20.17). In Area_Mode only the Zone_Draft counts.
  const wantUnload =
    (hasUnsavedChanges(state) && !state.readOnly) ||
    (zoneDraftDirty(state) && env.availability['zones.save']) ||
    (demandDraftDirty(state) && env.availability['od.cells']);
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

function reduceInner(state: EditorState, event: EditorEvent, env: ReducerEnv): Reduced {
  const aux = reduceAuxEvent(state, event, env);
  if (aux !== null) return aux;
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
      return state.readOnly || state.preview !== null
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
    case 'planningRequested':
      return onPlanningRequested(state, event, env);
    case 'planningPollTick':
      return onPlanningPollTick(state, env);
    case 'planningDismissed':
      return state.planning.kind === 'failed' || state.planning.kind === 'ready'
        ? state.preview === null
          ? { state: { ...state, planning: { kind: 'idle' } }, effects: [] }
          : same(state)
        : same(state);
    case 'previewOpened':
      return onPreviewOpened(state, event.candidateId);
    case 'previewClosed':
      return onPreviewClosed(state);
    case 'approveRequested':
      return onApproveRequested(state, env);
    case 'approveRetry':
      return onApproveRetry(state);
    case 'helperPreviewOpened':
      return onHelperPreviewOpened(state, event.card, env);
    case 'helperPreviewClosed':
      return onHelperPreviewClosed(state, event.proposalId);
    case 'helperApproved':
      return onHelperApproved(state, event.card, event.saved, event.correlationId, env);
    case 'helperHeadReloadRequested':
      return startLoad(
        { ...state, working: null, preview: null },
        {
          mode: 'version',
          ...(state.route.scenarioId === undefined ? {} : { scenarioId: state.route.scenarioId }),
        },
        state.projectId,
        env,
      );
    case 'approveReloadConfirmed':
      return state.preview?.approve.kind === 'failed' &&
        errorCode(state.preview.approve.error) === 'VERSION_CONFLICT'
        ? startLoad(
            { ...state, working: null },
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
    case 'demandSwitchReloadConfirmed':
      return state.demand.switchState.kind === 'failed' &&
        errorCode(state.demand.switchState.error) === 'VERSION_CONFLICT'
        ? startLoad(
            { ...state, working: null },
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
    default:
      // Events of the zone, demand, study area and scenario creation branches are handled above.
      return same(state);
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
    return route.view === 'studyArea' ? openStudyArea(base, env) : { state: base, effects: [] };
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
          tag: 'presign.networkGeometry',
          endpoint: 'network.artifact',
          params: { projectId, areaId, networkRevisionId, role: 'networkGeometry' },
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
          tag: 'presign.networkGeometry',
          endpoint: 'network.artifact',
          params: { ...params, role: 'networkGeometry' },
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
  'presign.networkGeometry': 'networkGeometry',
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
  // A project under deletion answers NOT_FOUND to every route (ED-17): once a session is loaded,
  // that stops every poll, keeps every draft and offers no "Retry" (19.1).
  if (
    !result.ok &&
    state.load.kind === 'ready' &&
    errorCode(result.error) === 'NOT_FOUND' &&
    // The demand pointer read has a documented fallback (A-15) and is not a write or a poll.
    tag !== 'demandPointer'
  ) {
    const gone: ApiResult<unknown> = {
      ok: false,
      error: {
        ...result.error,
        envelope: { ...result.error.envelope, retryable: false },
      },
    };
    const step = onApiResultInner({ ...state, projectGone: true }, tag, gone, env);
    return {
      state: { ...step.state, projectGone: true },
      effects: [{ kind: 'pollStop' }, ...step.effects],
    };
  }
  return onApiResultInner(state, tag, result, env);
}

function onApiResultInner(
  state: EditorState,
  tag: import('./effects').ApiTag,
  result: ApiResult<unknown>,
  env: ReducerEnv,
): Reduced {
  const aux = reduceAuxApi(state, tag, result, env);
  if (aux !== null) return aux;
  if (tag === 'planningCreate') return onPlanningCreateResult(state, result, env);
  if (tag === 'planningPoll') return onPlanningPollResult(state, result, env);
  if (tag === 'approve') return onApproveResult(state, result);
  if (tag === 'save') return onSaveResult(state, result);
  if (tag === 'saveHead') return onSaveHeadResult(state, result);
  if (state.load.kind !== 'loading') return same(state);
  const progress = state.load.progress;
  if (!result.ok && tag === 'presign.networkGeometry' && errorCode(result.error) === 'NOT_FOUND') {
    // Older network revisions have no `network-geometry.json`: the editor draws the simplified
    // roads view and says so (26.2). Any other failure still fails the load.
    return settle(
      state,
      { ...progress, artifacts: { ...progress.artifacts, networkGeometry: null } },
      env,
    );
  }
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
  schemaRole: ArtifactSchemaId,
  token: number,
  outcome: ArtifactOutcome,
  env: ReducerEnv,
): Reduced {
  if (token !== state.loadToken) return same(state);
  const aux = reduceAuxArtifact(state, schemaRole, outcome);
  if (aux !== null) return aux;
  const role: ArtifactRole = schemaRole as ArtifactRole;
  if (state.load.kind !== 'loading') return same(state);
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
  return settle(state, progress, env);
}
/** Completes the load once every required artifact and the optional geometry answer are in. */
function settle(state: EditorState, progress: LoadProgress, env: ReducerEnv): Reduced {
  const { networkGeometry, ...required } = progress.artifacts;
  const need = state.mode === 'version' ? 4 : 3;
  if (Object.keys(required).length < need || networkGeometry === undefined) {
    return { state: withProgress(state, progress), effects: [] };
  }
  return complete(state, progress, env);
}

function complete(state: EditorState, progress: LoadProgress, env: ReducerEnv): Reduced {
  const done = completeLoad(state, progress, env);
  if (done.state.load.kind !== 'ready') return done;
  const after = afterLoad(done.state, env);
  return { state: after.state, effects: [...done.effects, ...after.effects] };
}

function completeLoad(state: EditorState, progress: LoadProgress, env: ReducerEnv): Reduced {
  const {
    roads,
    networkIdIndex: index,
    featureIndex,
    interventions,
    networkGeometry: geometry,
  } = progress.artifacts;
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
    ...(geometry === null || geometry === undefined ? [] : [geometry.networkRevisionId]),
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
  const context =
    geometry === null || geometry === undefined
      ? built.context
      : withSignalPrograms(built.context, signalProgramIds(indexGeometry(geometry)));
  const areaContext = { area, roads, index, featureIndex, context, geometry: geometry ?? null };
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
  if (readOnly && versionMode) effects.push({ kind: 'announce', key: 'editor.readOnly.announce' });
  if (!versionMode || version === null || scenario === null || interventions === undefined) {
    return {
      state: {
        ...state,
        load: { kind: 'ready' },
        area: areaContext,
        readOnly,
        canSave: env.availability.save,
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

export function canEdit(state: EditorState): boolean {
  return (
    state.load.kind === 'ready' &&
    !state.readOnly &&
    state.save.kind !== 'inFlight' &&
    state.preview === null &&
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
      ...groupResetAnnouncement(ctx, working, result.patchSet, action),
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

/** Removing a signal of a joined group resets the others' program: say so, with the count. */
function groupResetAnnouncement(
  ctx: NetworkContext,
  before: PatchSet,
  after: PatchSet,
  action: import('@simtj/scenario-engine').EditAction,
): Effect[] {
  if (action.kind !== 'removeSignal') return [];
  const count = resetSignalJunctionIds(ctx, after).size - resetSignalJunctionIds(ctx, before).size;
  return count > 0
    ? [
        {
          kind: 'announce',
          key: 'editor.announce.signalGroupReset',
          params: { count: String(count) },
        },
      ]
    : [];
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

// --- Proposals (Requirement 17) ---------------------------------------------------------------

type PlanningRequestedEvent = Extract<
  import('./events').EditorEvent,
  { type: 'planningRequested' }
>;

function planningBusy(state: EditorState): boolean {
  return state.planning.kind === 'requesting' || state.planning.kind === 'polling';
}

function onPlanningRequested(
  state: EditorState,
  event: PlanningRequestedEvent,
  env: ReducerEnv,
): Reduced {
  if (
    !env.availability['proposal.ask'] ||
    state.load.kind !== 'ready' ||
    state.mode !== 'version' ||
    state.version === null ||
    state.projectGone ||
    state.preview !== null ||
    planningBusy(state)
  ) {
    return same(state);
  }
  const attempt = newAttempt('planning', () => env.newAttemptKey());
  const note = event.note?.trim() ?? '';
  const body = {
    scenarioId: state.version.scenario.scenarioId,
    areaId: state.version.scenario.areaId,
    sourceScenarioVersionId: state.version.version.versionId,
    goal: event.goal,
    locale: event.locale,
    ...(note === '' ? {} : { note }),
  };
  return {
    state: { ...state, planning: { kind: 'requesting', attempt } },
    effects: [
      { kind: 'announce', key: 'editor.proposal.announce.requesting' },
      {
        kind: 'api',
        tag: 'planningCreate',
        endpoint: 'planning.create',
        params: { projectId: state.projectId },
        body,
        idempotencyKey: attempt.key,
        token: state.loadToken,
        correlationId: state.correlationId,
      },
      {
        kind: 'log',
        entry: {
          event: 'editor.planning.requested',
          projectId: state.projectId,
          scenarioId: state.version.scenario.scenarioId,
          scenarioVersionId: state.version.version.versionId,
        },
      },
    ],
  };
}

function planningFailed(state: EditorState, error: ClientError): Reduced {
  return {
    state: { ...state, planning: { kind: 'failed', error } },
    effects: [
      { kind: 'pollStop' },
      {
        kind: 'log',
        entry: {
          level: 'warn',
          event: 'editor.planning.failed',
          projectId: state.projectId,
          correlationId: error.envelope.correlationId,
          failureCategory: errorCode(error),
        },
      },
    ],
  };
}

function pollEffect(state: EditorState, requestId: string): Effect {
  return {
    kind: 'api',
    tag: 'planningPoll',
    endpoint: 'planning.get',
    params: { projectId: state.projectId, requestId },
    token: state.loadToken,
    correlationId: state.correlationId,
  };
}

function onPlanningCreateResult(
  state: EditorState,
  result: ApiResult<unknown>,
  env: ReducerEnv,
): Reduced {
  if (state.planning.kind !== 'requesting') return same(state);
  if (!result.ok) return planningFailed(state, result.error);
  const requestId = (result.data as { requestId: string }).requestId;
  return {
    state: { ...state, planning: { kind: 'polling', requestId, lastStartedAt: env.now() } },
    effects: [pollEffect(state, requestId)],
  };
}

function onPlanningPollTick(state: EditorState, env: ReducerEnv): Reduced {
  if (state.planning.kind !== 'polling') return same(state);
  return {
    state: { ...state, planning: { ...state.planning, lastStartedAt: env.now() } },
    effects: [pollEffect(state, state.planning.requestId)],
  };
}

function onPlanningPollResult(
  state: EditorState,
  result: ApiResult<unknown>,
  env: ReducerEnv,
): Reduced {
  if (state.planning.kind !== 'polling') return same(state);
  if (!result.ok) return planningFailed(state, result.error);
  const view = result.data as ContractOf<'PlanningRequestView'>;
  if (view.status === 'SUCCEEDED' && view.proposal !== undefined) {
    return {
      state: {
        ...state,
        planning: { kind: 'ready', requestId: state.planning.requestId, proposal: view.proposal },
      },
      effects: [
        { kind: 'pollStop' },
        { kind: 'announce', key: 'editor.proposal.announce.ready' },
        {
          kind: 'log',
          entry: {
            event: 'editor.planning.succeeded',
            projectId: state.projectId,
            correlationId: view.correlationId,
          },
        },
      ],
    };
  }
  if (view.status === 'FAILED') {
    const envelope = view.failure ?? {
      code: 'INTERNAL_ERROR',
      message: 'The planning request failed.',
      correlationId: view.correlationId,
      retryable: false,
    };
    return planningFailed(state, {
      envelope,
      status: null,
      source: 'server',
    });
  }
  return {
    state,
    effects: [
      {
        kind: 'pollSchedule',
        tag: 'planningPoll',
        delayMs: nextPollDelay(state.planning.lastStartedAt, env.now()),
      },
    ],
  };
}

function onPreviewOpened(state: EditorState, candidateId: string): Reduced {
  if (state.planning.kind !== 'ready') return same(state);
  return openPreviewFor(state, state.planning.proposal, candidateId);
}
/** One preview function for the Proposal_Review_Panel and the Helper_Proposal_Port (17.25). */
function openPreviewFor(
  state: EditorState,
  proposal: PlanningProposal,
  candidateId: string,
): Reduced {
  if (
    state.preview !== null ||
    state.load.kind !== 'ready' ||
    state.area === null ||
    state.version === null
  ) {
    return same(state);
  }
  const candidate = findCandidate(proposal, candidateId);
  if (candidate === null) return same(state);
  const loaded = state.version.loadedPatchSet;
  const patchSet = buildProposalPreview(loaded, proposal, candidateId);
  const validation = validatePatchSet(patchSet, state.area.context);
  const errors = validation.issues.filter((i) => i.severity === 'ERROR').length;
  return {
    state: {
      ...state,
      preview: {
        proposal,
        candidateId,
        patchSet,
        candidateOpIds: new Set(candidate.operations.map((op) => op.opId)),
        summary: mergeSummary(loaded.operations, candidate.operations),
        validation,
        networkMismatch: hasNetworkMismatch(loaded, proposal),
        approve: { kind: 'idle' },
      },
    },
    effects: [
      {
        kind: 'announce',
        key: 'editor.proposal.announce.previewOpened',
        params: { count: String(patchSet.operations.length), errors: String(errors) },
      },
      {
        kind: 'log',
        entry: {
          event: 'editor.preview.opened',
          projectId: state.projectId,
          operationCount: patchSet.operations.length,
          issueCodes: validation.issues.map((i) => i.code),
        },
      },
    ],
  };
}

function onPreviewClosed(state: EditorState): Reduced {
  if (state.preview === null || state.preview.approve.kind === 'inFlight') return same(state);
  return {
    state: { ...state, preview: null },
    effects: [{ kind: 'announce', key: 'editor.proposal.announce.previewClosed' }],
  };
}

function isHelperPreview(state: EditorState, proposalId?: string): boolean {
  const preview = state.preview;
  return (
    preview !== null &&
    preview.proposal.origin === 'HELPER_CHAT' &&
    (proposalId === undefined || preview.proposal.proposalId === proposalId)
  );
}
/** True when the loaded head is the version the card was made for, in the same scenario. */
function cardMatchesHead(state: EditorState, card: HelperProposalCard): boolean {
  return (
    state.mode === 'version' &&
    state.version !== null &&
    state.area !== null &&
    state.version.scenario.scenarioId === card.scenarioId &&
    state.version.headAtLoad === card.sourceScenarioVersionId &&
    state.area.context.networkRevisionId === card.networkRevisionId
  );
}
function helperProposalOf(
  state: EditorState,
  card: HelperProposalCard,
  env: ReducerEnv,
): PlanningProposal {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.PlanningProposal,
    proposalId: card.proposalId,
    projectId: state.projectId,
    sourceScenarioVersionId: card.sourceScenarioVersionId,
    baseNetworkRevisionId: card.networkRevisionId,
    candidates: [
      {
        candidateId: card.candidateId,
        operations: [...card.operations],
        rationale: card.rationale,
        assumptions: [...card.assumptions],
        validated: true,
        ...(card.risks === undefined ? {} : { risks: [...card.risks] }),
      },
    ],
    requiresUserApproval: true,
    origin: 'HELPER_CHAT',
    correlationId: state.correlationId,
    createdAt: new Date(env.now()).toISOString(),
  };
}
/**
 * Show a Helper proposal on the map through the same preview as the panel. It never touches the
 * Working_Patch_Set or Edit_History. A card made for another head, or a panel preview already open,
 * is left alone.
 */
function onHelperPreviewOpened(
  state: EditorState,
  card: HelperProposalCard,
  env: ReducerEnv,
): Reduced {
  if (!cardMatchesHead(state, card)) return same(state);
  if (isHelperPreview(state, card.proposalId)) return same(state);
  let base = state;
  if (state.preview !== null) {
    if (!isHelperPreview(state) || state.preview.approve.kind === 'inFlight') return same(state);
    base = { ...state, preview: null };
  }
  return openPreviewFor(base, helperProposalOf(base, card, env), card.candidateId);
}
function onHelperPreviewClosed(state: EditorState, proposalId: string): Reduced {
  return isHelperPreview(state, proposalId) ? onPreviewClosed(state) : same(state);
}
/**
 * The Approval_Endpoint answered 201 to a Helper accept: the same adoption as the panel's approval,
 * with the merge computed from the loaded version and the card. If the head moved meanwhile, load
 * the head instead of guessing.
 */
function onHelperApproved(
  state: EditorState,
  card: HelperProposalCard,
  saved: ScenarioVersion,
  correlationId: string,
  env: ReducerEnv,
): Reduced {
  if (!cardMatchesHead(state, card) || state.version === null) {
    return startLoad(
      { ...state, working: null, preview: null },
      {
        mode: 'version',
        ...(state.route.scenarioId === undefined ? {} : { scenarioId: state.route.scenarioId }),
      },
      state.projectId,
      env,
    );
  }
  const loaded = state.version.loadedPatchSet;
  const merged: PatchSet = {
    schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
    baseNetworkRevisionId: loaded.baseNetworkRevisionId,
    operations: mergeCandidateOperations(loaded.operations, card.operations),
  };
  return adoptApprovedVersion(state, saved, merged, correlationId);
}
function approveEffect(state: EditorState, attempt: Attempt): Effect | null {
  const preview = state.preview;
  if (preview === null || state.version === null) return null;
  return {
    kind: 'api',
    tag: 'approve',
    endpoint: 'proposals.approve',
    params: {
      projectId: state.projectId,
      proposalId: preview.proposal.proposalId,
      candidateId: preview.candidateId,
    },
    body: { expectedHeadVersionId: state.version.headAtLoad },
    idempotencyKey: attempt.key,
    token: state.loadToken,
    correlationId: state.correlationId,
  };
}

function onApproveRequested(state: EditorState, env: ReducerEnv): Reduced {
  const preview = state.preview;
  if (preview === null || state.version === null || state.projectGone) return same(state);
  if (preview.approve.kind === 'inFlight') return same(state);
  const control = approveControlState({
    allowed: env.availability['proposal.approve'],
    validation: preview.validation,
    networkMismatch: preview.networkMismatch,
  });
  if (control.kind !== 'enabled') return same(state);
  const attempt = newAttempt('approve', () => env.newAttemptKey());
  const effect = approveEffect(state, attempt);
  if (effect === null) return same(state);
  return {
    state: { ...state, preview: { ...preview, approve: { kind: 'inFlight', attempt } } },
    effects: [
      { kind: 'announce', key: 'editor.proposal.announce.approving' },
      effect,
      {
        kind: 'log',
        entry: {
          event: 'editor.approve.requested',
          projectId: state.projectId,
          operationCount: preview.patchSet.operations.length,
        },
      },
    ],
  };
}

/** Manual "Try again": the same attempt, so the same Idempotency-Key (17.17). */
function onApproveRetry(state: EditorState): Reduced {
  const preview = state.preview;
  if (preview === null || preview.approve.kind !== 'failed') return same(state);
  const attempt = preview.approve.attempt;
  const effect = approveEffect(state, attempt);
  if (effect === null) return same(state);
  return {
    state: { ...state, preview: { ...preview, approve: { kind: 'inFlight', attempt } } },
    effects: [{ kind: 'announce', key: 'editor.proposal.announce.approving' }, effect],
  };
}

function onApproveResult(state: EditorState, result: ApiResult<unknown>): Reduced {
  const preview = state.preview;
  if (
    preview === null ||
    preview.approve.kind !== 'inFlight' ||
    state.version === null ||
    state.area === null
  ) {
    return same(state);
  }
  const attempt = preview.approve.attempt;
  if (!result.ok) {
    const error = result.error;
    return {
      state: { ...state, preview: { ...preview, approve: { kind: 'failed', attempt, error } } },
      effects: [
        {
          kind: 'log',
          entry: {
            level: 'warn',
            event: 'editor.approve.failed',
            projectId: state.projectId,
            correlationId: error.envelope.correlationId,
            failureCategory: errorCode(error),
          },
        },
      ],
    };
  }
  return adoptApprovedVersion(
    state,
    result.data as ScenarioVersion,
    preview.patchSet,
    result.correlationId,
  );
}
/** The approved version becomes the displayed head, whichever surface approved it (17.19, 17.33). */
function adoptApprovedVersion(
  state: EditorState,
  saved: ScenarioVersion,
  mergedPatchSet: PatchSet,
  correlationId: string,
): Reduced {
  if (state.version === null || state.area === null) return same(state);
  const patchSet = normalizePatchSet(mergedPatchSet);
  return {
    state: {
      ...state,
      preview: null,
      planning: { kind: 'idle' },
      version: {
        scenario: { ...state.version.scenario, headVersionId: saved.versionId },
        version: saved,
        headAtLoad: saved.versionId,
        loadedPatchSet: patchSet,
      },
      working: patchSet,
      history: emptyHistory,
      validation: validatePatchSet(patchSet, state.area.context),
      save: { kind: 'idle' },
      roleChangedNotice: false,
    },
    effects: [
      { kind: 'announce', key: 'editor.announce.approved', params: { versionId: saved.versionId } },
      {
        kind: 'log',
        entry: {
          event: 'editor.approve.succeeded',
          projectId: state.projectId,
          scenarioId: saved.scenarioId,
          scenarioVersionId: saved.versionId,
          correlationId,
          operationCount: saved.operationCount,
        },
      },
      { kind: 'busMapView', scenarioVersionId: saved.versionId, selectedFeature: null },
      { kind: 'navigate', search: routeSearch(state, saved.versionId) },
    ],
  };
}

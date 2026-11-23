// Reducer branches for the default synthetic demand of an Area_Mode study area (Requirement 27,
// D-15). Pure, like `reduce-aux.ts`: no clock, no randomness, no network. This module changes only
// `state.defaultDemand`; "Replace default demand" starts the Demand_Draft and lives in
// `reduce-aux.ts` beside the other draft logic.
import type { ApiResult, ClientError } from '../../../shared';
import { newAttempt } from './attempts';
import type { Effect } from './effects';
import {
  initialDefaultDemand,
  type DefaultDemand,
  type DefaultDemandDetails,
  type DefaultDemandState,
  type DemandOdInputs,
  type DemandPointerView,
  type DemandRevisionManifest,
  type EditorState,
  type StudyArea,
} from './editor-state';
import type { ArtifactOutcome, EditorEvent } from './events';
import type { Reduced, ReducerEnv } from './reduce';
/** The study area is re-read every 3 seconds while the default demand builds (27.3). */
export const DEFAULT_DEMAND_POLL_MS = 3000;
/** Polling stops after 10 minutes (27.3). */
export const DEFAULT_DEMAND_POLL_MAX_MS = 600_000;
const same = (state: EditorState): Reduced => ({ state, effects: [] });
function common(state: EditorState): { token: number; correlationId: string } {
  return { token: state.loadToken, correlationId: state.correlationId };
}
function withDefault(state: EditorState, patch: Partial<DefaultDemandState>): EditorState {
  return { ...state, defaultDemand: { ...state.defaultDemand, ...patch } };
}
const areaIdOf = (state: EditorState): string | null => state.area?.area.areaId ?? null;
const isBuilding = (d: DefaultDemand | null): boolean =>
  d !== null && (d.status === 'PENDING' || d.status === 'BUILDING');
/** Log entry with only the closed set of keys of 27.15: ids, status, error code, duration. */
function ddLog(
  state: EditorState,
  event: string,
  extra: {
    level?: 'warn';
    status?: string;
    demandRevisionId?: string;
    failureCategory?: string;
    correlationId?: string;
  } = {},
): Effect {
  const areaId = areaIdOf(state);
  return {
    kind: 'log',
    entry: {
      ...(extra.level === undefined ? {} : { level: extra.level }),
      event,
      projectId: state.projectId,
      ...(areaId === null ? {} : { areaId }),
      ...(extra.status === undefined ? {} : { defaultDemandStatus: extra.status }),
      ...(extra.demandRevisionId === undefined ? {} : { demandRevisionId: extra.demandRevisionId }),
      ...(extra.failureCategory === undefined ? {} : { failureCategory: extra.failureCategory }),
      ...(extra.correlationId === undefined ? {} : { correlationId: extra.correlationId }),
    },
  };
}
function errorLog(state: EditorState, event: string, error: ClientError): Effect {
  return ddLog(state, event, {
    level: 'warn',
    failureCategory: error.envelope.code,
    correlationId: error.envelope.correlationId,
  });
}
function announceFor(status: DefaultDemand['status']): Effect {
  const key =
    status === 'READY'
      ? 'editor.defaultDemand.ready'
      : status === 'FAILED'
        ? 'editor.defaultDemand.failed'
        : 'editor.defaultDemand.building';
  return { kind: 'announce', key };
}
// --- Details reads (27.4, 27.5) -----------------------------------------------------------------
function startDetails(state: EditorState, demandRevisionId: string): Reduced {
  const areaId = areaIdOf(state);
  if (areaId === null) return same(state);
  const params = { projectId: state.projectId, demandRevisionId };
  const details: DefaultDemandDetails = {
    kind: 'loading',
    demandRevisionId,
    pointer: null,
    manifest: null,
    odInputs: null,
  };
  return {
    state: withDefault(state, { details }),
    effects: [
      {
        kind: 'api',
        tag: 'defaultDemandPointer',
        endpoint: 'demandRevisions.get',
        params: { projectId: state.projectId, demandRevisionId },
        ...common(state),
      },
      {
        kind: 'api',
        tag: 'defaultManifestPresign',
        endpoint: 'demandRevisions.artifact',
        params: { ...params, role: 'manifest' },
        ...common(state),
      },
      {
        kind: 'api',
        tag: 'defaultOdPresign',
        endpoint: 'demandRevisions.artifact',
        params: { ...params, role: 'odInputs' },
        ...common(state),
      },
    ],
  };
}
function detailsInvalid(state: EditorState, why: string): Reduced {
  const rev = state.defaultDemand.current?.demandRevisionId;
  return {
    state: withDefault(state, { details: { kind: 'invalid' } }),
    effects: [
      ddLog(state, 'editor.defaultDemand.invalid', {
        level: 'warn',
        failureCategory: why,
        ...(rev === undefined ? {} : { demandRevisionId: rev }),
      }),
    ],
  };
}
function detailsFailed(state: EditorState, error: ClientError): Reduced {
  return {
    state: withDefault(state, { details: { kind: 'failed', error } }),
    effects: [errorLog(state, 'editor.defaultDemand.details.failed', error)],
  };
}
/** Moves `loading` to `ready` once the pointer, manifest and inputs are all in. */
function settleDetails(
  state: EditorState,
  next: Extract<DefaultDemandDetails, { kind: 'loading' }>,
): Reduced {
  const { pointer, manifest, odInputs } = next;
  if (pointer === null || manifest === null || odInputs === null) {
    return same(withDefault(state, { details: next }));
  }
  if (pointer.origin !== 'DEFAULT' || manifest.origin !== 'DEFAULT') {
    return detailsInvalid(state, 'NOT_DEFAULT_ORIGIN');
  }
  if (manifest.demandRevisionId !== next.demandRevisionId) {
    return detailsInvalid(state, 'REVISION_MISMATCH');
  }
  return {
    state: withDefault(state, {
      details: {
        kind: 'ready',
        demandRevisionId: next.demandRevisionId,
        pointer,
        manifest,
        odInputs,
      },
    }),
    effects: [
      ddLog(state, 'editor.defaultDemand.details.ready', {
        status: 'READY',
        demandRevisionId: next.demandRevisionId,
      }),
    ],
  };
}
function loadingOf(state: EditorState): Extract<DefaultDemandDetails, { kind: 'loading' }> | null {
  const d = state.defaultDemand.details;
  return d.kind === 'loading' ? d : null;
}
function onPointer(state: EditorState, result: ApiResult<unknown>): Reduced {
  const loading = loadingOf(state);
  if (loading === null) return same(state);
  if (!result.ok) return detailsFailed(state, result.error);
  return settleDetails(state, { ...loading, pointer: result.data as DemandPointerView });
}
function onPresign(
  state: EditorState,
  result: ApiResult<unknown>,
  role: 'demandManifest' | 'defaultOdInputs',
): Reduced {
  if (loadingOf(state) === null) return same(state);
  if (!result.ok) return detailsFailed(state, result.error);
  const url = (result.data as { url: string }).url;
  return { state, effects: [{ kind: 'fetchArtifact', role, url, ...common(state) }] };
}
/** `null` when the role is not one of this module's. */
export function reduceDefaultDemandArtifact(
  state: EditorState,
  role: string,
  outcome: ArtifactOutcome,
): Reduced | null {
  if (role !== 'demandManifest' && role !== 'defaultOdInputs') return null;
  const loading = loadingOf(state);
  if (loading === null) return same(state);
  if (!outcome.ok) {
    // A document that fails its Contract is "invalid data"; a failed fetch is a read error.
    return outcome.error.envelope.code === 'VALIDATION_ERROR'
      ? detailsInvalid(state, 'ARTIFACT_INVALID')
      : detailsFailed(state, outcome.error);
  }
  return settleDetails(
    state,
    role === 'demandManifest'
      ? { ...loading, manifest: outcome.value as DemandRevisionManifest }
      : { ...loading, odInputs: outcome.value as DemandOdInputs },
  );
}
// --- Status (27.2, 27.3) ------------------------------------------------------------------------
/**
 * Records a status read and decides what follows: announce a change once (27.3), keep or stop the
 * bounded poll, and read the default revision when the status is `READY`.
 */
function applyDefaultDemand(
  state: EditorState,
  next: DefaultDemand | null,
  correlationId: string,
  env: ReducerEnv,
  announceChange: boolean,
): Reduced {
  const dd = state.defaultDemand;
  const effects: Effect[] = [];
  if (announceChange && next !== null && dd.current?.status !== next.status) {
    effects.push(announceFor(next.status));
  }
  let working = withDefault(state, { current: next, correlationId });
  if (isBuilding(next)) {
    const now = env.now();
    const startedAt = dd.poll.kind === 'polling' ? dd.poll.startedAt : now;
    const lastStartedAt = dd.poll.kind === 'polling' ? dd.poll.lastStartedAt : now;
    if (now - startedAt >= DEFAULT_DEMAND_POLL_MAX_MS) {
      working = withDefault(working, { poll: { kind: 'exhausted' }, details: { kind: 'idle' } });
      effects.push({ kind: 'pollStop', tag: 'defaultDemandPoll' });
    } else {
      working = withDefault(working, {
        poll: { kind: 'polling', startedAt, lastStartedAt },
        details: { kind: 'idle' },
      });
      effects.push({
        kind: 'pollSchedule',
        tag: 'defaultDemandPoll',
        delayMs: Math.max(0, DEFAULT_DEMAND_POLL_MS - (now - lastStartedAt)),
      });
    }
    return { state: working, effects };
  }
  working = withDefault(working, { poll: { kind: 'idle' } });
  effects.push({ kind: 'pollStop', tag: 'defaultDemandPoll' });
  if (next !== null && next.status === 'READY' && next.demandRevisionId !== undefined) {
    const d = working.defaultDemand.details;
    const known =
      (d.kind === 'loading' || d.kind === 'ready') && d.demandRevisionId === next.demandRevisionId;
    if (!known) {
      const started = startDetails(working, next.demandRevisionId);
      return { state: started.state, effects: [...effects, ...started.effects] };
    }
  } else {
    working = withDefault(working, { details: { kind: 'idle' } });
  }
  if (next !== null && next.status === 'FAILED') {
    effects.push(
      ddLog(state, 'editor.defaultDemand.failed', {
        level: 'warn',
        status: 'FAILED',
        ...(next.failure === undefined ? {} : { failureCategory: next.failure.code }),
        correlationId,
      }),
    );
  }
  return { state: working, effects };
}
/** After a load in Area_Mode: show the status the study area came with and start what it needs. */
export function startDefaultDemand(state: EditorState, env: ReducerEnv): Reduced {
  if (state.mode !== 'area' || state.area === null) return same(state);
  const fresh = { ...state, defaultDemand: initialDefaultDemand() };
  return applyDefaultDemand(
    fresh,
    state.area.area.defaultDemand ?? null,
    state.correlationId,
    env,
    false,
  );
}
export function onDefaultDemandPollTick(state: EditorState, env: ReducerEnv): Reduced {
  const poll = state.defaultDemand.poll;
  const areaId = areaIdOf(state);
  if (poll.kind !== 'polling' || areaId === null) return same(state);
  const now = env.now();
  if (now - poll.startedAt >= DEFAULT_DEMAND_POLL_MAX_MS) {
    return same(withDefault(state, { poll: { kind: 'exhausted' } }));
  }
  return {
    state: withDefault(state, { poll: { ...poll, lastStartedAt: now } }),
    effects: [
      {
        kind: 'api',
        tag: 'defaultDemandPoll',
        endpoint: 'areas.get',
        params: { projectId: state.projectId, areaId },
        ...common(state),
      },
    ],
  };
}
function onPollResult(state: EditorState, result: ApiResult<unknown>, env: ReducerEnv): Reduced {
  if (state.defaultDemand.poll.kind !== 'polling') return same(state);
  if (!result.ok) {
    return {
      state: withDefault(state, { poll: { kind: 'failed', error: result.error } }),
      effects: [
        { kind: 'pollStop', tag: 'defaultDemandPoll' },
        errorLog(state, 'editor.defaultDemand.poll.failed', result.error),
      ],
    };
  }
  const area = result.data as StudyArea;
  return applyDefaultDemand(state, area.defaultDemand ?? null, result.correlationId, env, true);
}
function onRetryResult(state: EditorState, result: ApiResult<unknown>, env: ReducerEnv): Reduced {
  if (state.defaultDemand.retry.kind !== 'inFlight') return same(state);
  if (!result.ok) {
    return {
      state: withDefault(state, {
        retry: { kind: 'failed', attempt: state.defaultDemand.retry.attempt, error: result.error },
      }),
      effects: [errorLog(state, 'editor.defaultDemand.retry.failed', result.error)],
    };
  }
  const next = applyDefaultDemand(
    withDefault(state, { retry: { kind: 'idle' } }),
    result.data as DefaultDemand,
    result.correlationId,
    env,
    true,
  );
  return {
    state: next.state,
    effects: [
      ddLog(state, 'editor.defaultDemand.retry.accepted', {
        status: (result.data as DefaultDemand).status,
      }),
      ...next.effects,
    ],
  };
}
export function reduceDefaultDemandEvent(
  state: EditorState,
  event: EditorEvent,
  env: ReducerEnv,
): Reduced | null {
  if (event.type !== 'defaultDemandRetry') return null;
  const areaId = areaIdOf(state);
  const dd = state.defaultDemand;
  const cur = dd.current;
  const retryable = cur === null || (cur.status === 'FAILED' && cur.failure?.retryable === true);
  if (
    state.mode !== 'area' ||
    state.load.kind !== 'ready' ||
    areaId === null ||
    !env.availability['defaultDemand.retry'] ||
    state.projectGone ||
    dd.retry.kind === 'inFlight' ||
    !retryable
  ) {
    return same(state);
  }
  // One Idempotency-Key per attempt; the Api_Client reuses it when it retries that attempt (27.6).
  const attempt = newAttempt('defaultDemand', () => env.newAttemptKey());
  return {
    state: withDefault(state, { retry: { kind: 'inFlight', attempt } }),
    effects: [
      {
        kind: 'api',
        tag: 'defaultDemandRetry',
        endpoint: 'areas.defaultDemand',
        params: { projectId: state.projectId, areaId },
        idempotencyKey: attempt.key,
        ...common(state),
      },
      ddLog(state, 'editor.defaultDemand.retry.requested'),
    ],
  };
}
/** `null` when the tag is not one of this module's. */
export function reduceDefaultDemandApi(
  state: EditorState,
  tag: string,
  result: ApiResult<unknown>,
  env: ReducerEnv,
): Reduced | null {
  switch (tag) {
    case 'defaultDemandPoll':
      return onPollResult(state, result, env);
    case 'defaultDemandRetry':
      return onRetryResult(state, result, env);
    case 'defaultDemandPointer':
      return onPointer(state, result);
    case 'defaultManifestPresign':
      return onPresign(state, result, 'demandManifest');
    case 'defaultOdPresign':
      return onPresign(state, result, 'defaultOdInputs');
    default:
      return null;
  }
}

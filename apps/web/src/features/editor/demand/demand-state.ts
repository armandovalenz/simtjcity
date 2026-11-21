// Demand slice (2d-editor task 18.18, Requirements 21 and 22; scenario-setup-ux steps 3 to 6).
// State, events and one reducer over `EditorState`. Pure: time, ids and permissions come from
// `ReducerEnv`. Demand events change only `state.demand` (22.26, 22.27); the zones the draft is
// checked against are only read.
//
// Build: `demandBuilds.create` under one Idempotency-Key per attempt, then `demandBuilds.get` every
// 2 s until `READY` or `FAILED`. A `READY` build is confirmed with `demandRevisions.get` before it
// counts as built (exit code zero is not success); `READY` without `demandRevisionId` is a failure.
// A status read that cannot succeed (403, 404 `NOT_FOUND`, validation), or `MAX_FAILED_POLL_READS`
// failed reads in a row, ends the build as failed with that error, so editing unlocks and a new
// build can start. Any edit while `failed` resets it to `idle`, so a retry never sends an old key
// with a new body (the zones slice does the same). Counts of routed and unroutable trips are in the
// demand manifest, which no registered read endpoint returns, so the slice carries only the trips
// the draft asked for.
import type { ContractOf, OdCell, TimeProfile } from '@simtj/contracts';
import type { ApiResult, ClientError } from '../../../shared';
import { newAttempt, type Attempt } from '../session/attempts';
import type { Effect } from '../session/effects';
import type { EditorState } from '../session/editor-state';
import { POLL_INTERVAL_MS, nextPollDelay, pollReadOutcome } from '../session/poll';
import type { ReducerEnv } from '../session/reduce';
import { hasUnsavedZoneChanges } from '../zones/zone-state';
import {
  draftFingerprint,
  initialDemandDraft,
  pruneDraft,
  toCreateDemandBuildRequest,
  type SessionDemandDraft,
} from './logic/demand-draft';
import { setTrafficInputFlags } from './logic/traffic-inputs';
import { windowHours } from './logic/time-profile';
import {
  validateDemandDraft,
  type DemandIssue,
  type ZoneFacts,
} from './logic/validate-demand-draft';

export type DemandBuildRecord = ContractOf<'DemandBuild'>;

export interface BuiltRevision {
  readonly demandRevisionId: string;
  readonly createdAt: string;
  readonly zoneSetRevisionId: string;
  /** Trips the draft asked for, not the routed count (see the header). */
  readonly requestedTrips: number;
}

export type BuildState =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'inFlight';
      readonly attempt: Attempt;
      readonly status: 'SENDING' | 'PENDING' | 'BUILDING' | 'CHECKING';
      readonly demandBuildId: string | null;
      readonly pollStartedAt: number;
      readonly zoneSetRevisionId: string;
      readonly fingerprint: string;
      readonly requestedTrips: number;
      /** Failed status reads in a row (bounded by `MAX_FAILED_POLL_READS`). */
      readonly failedReads: number;
      /** The last failed status read, shown while the poll tries again; null after a good read. */
      readonly readError: ClientError | null;
    }
  | {
      readonly kind: 'failed';
      readonly error: ClientError;
      /** Set only when the create call failed and a retry may reuse its key. */
      readonly attempt: Attempt | null;
      /**
       * Set only when a status read stopped the poll: the build exists on the server and "Try
       * again" reads it again (no new request, no key).
       */
      readonly resume: BuildResume | null;
    }
  | {
      readonly kind: 'succeeded';
      readonly demandBuildId: string;
      readonly revision: BuiltRevision;
      readonly fingerprint: string;
    };

/** What a build whose status read failed needs to be read again. */
export interface BuildResume {
  readonly attempt: Attempt;
  readonly demandBuildId: string;
  readonly zoneSetRevisionId: string;
  readonly fingerprint: string;
  readonly requestedTrips: number;
}

export interface DemandReady {
  readonly kind: 'ready';
  readonly draft: SessionDemandDraft;
  /** `odKey`s of cells the user typed, as opposed to starter values. */
  readonly edited: readonly string[];
  readonly build: BuildState;
  readonly revisions: readonly BuiltRevision[];
  readonly selectedRevisionId: string | null;
  readonly scenarioName: string;
}

export type DemandState = { readonly kind: 'notLoaded' } | DemandReady;

export const NOT_LOADED_DEMAND: DemandState = Object.freeze({ kind: 'notLoaded' as const });

export function initialDemand(): DemandReady {
  return {
    kind: 'ready',
    draft: initialDemandDraft({ odInputs: null, seed: 0 }),
    edited: [],
    build: { kind: 'idle' },
    revisions: [],
    selectedRevisionId: null,
    scenarioName: '',
  };
}

export type DemandEvent =
  | {
      readonly type: 'demandTrafficInput';
      readonly edgeId: string;
      readonly zoneId: string;
      readonly source: boolean;
      readonly sink: boolean;
    }
  | {
      readonly type: 'demandCells';
      readonly odMatrix: readonly OdCell[];
      readonly edited: readonly string[];
    }
  | { readonly type: 'demandTimeProfile'; readonly timeProfile: TimeProfile }
  | { readonly type: 'demandSeed'; readonly seed: number }
  | { readonly type: 'demandBuild' }
  | { readonly type: 'demandBuildRetry' }
  | { readonly type: 'demandBuildPollDue' }
  | { readonly type: 'demandScenarioName'; readonly name: string }
  | { readonly type: 'demandRevisionChosen'; readonly demandRevisionId: string };

export const DEMAND_EVENT_TYPES: readonly DemandEvent['type'][] = [
  'demandTrafficInput',
  'demandCells',
  'demandTimeProfile',
  'demandSeed',
  'demandBuild',
  'demandBuildRetry',
  'demandBuildPollDue',
  'demandScenarioName',
  'demandRevisionChosen',
];

export interface DemandReduced {
  readonly state: EditorState;
  readonly effects: readonly Effect[];
}

const keep = (state: EditorState): DemandReduced => ({ state, effects: [] });

/** The zones a draft is checked against, from the places the user is editing. */
export function zoneFactsOf(state: EditorState): readonly ZoneFacts[] {
  if (state.zones.kind !== 'ready') return [];
  return state.zones.draft.zones.map((z) => ({
    zoneId: z.zoneId,
    kind: z.kind,
    gatewayEdgeIds: z.gatewayEdgeIds,
  }));
}

/** The draft as the views and the build see it: without what no longer has a place or a road. */
export function effectiveDraft(state: EditorState): SessionDemandDraft | null {
  if (state.demand.kind !== 'ready') return null;
  return pruneDraft(state.demand.draft, zoneFactsOf(state));
}

/** Issues over the effective draft (22.9). A zone set revision placeholder stands in until saved. */
export function demandIssues(state: EditorState): readonly DemandIssue[] {
  const draft = effectiveDraft(state);
  if (draft === null || state.zones.kind !== 'ready') return [];
  const revision = state.zones.activeZoneSetRevisionId ?? PLACEHOLDER_ZONE_SET_ID;
  return validateDemandDraft(toCreateDemandBuildRequest(draft, revision), zoneFactsOf(state));
}

/** Passes the contract's ID pattern; used only to validate before the first save. */
export const PLACEHOLDER_ZONE_SET_ID = 'zones-unsaved';

export function requestedTrips(draft: SessionDemandDraft): number {
  const hours = windowHours(draft.timeProfile);
  return Math.round(draft.odMatrix.reduce((n, c) => n + c.vehiclesPerHour * hours, 0));
}

/** Why "Build" cannot start, or null (22.20). */
export type BuildBlock = 'noPlaces' | 'unsavedPlaces' | 'hasErrors' | 'noTrips' | 'inFlight';

export function buildBlock(state: EditorState): BuildBlock | null {
  const d = state.demand;
  const z = state.zones;
  if (d.kind !== 'ready' || z.kind !== 'ready') return 'noPlaces';
  if (d.build.kind === 'inFlight') return 'inFlight';
  if (z.activeZoneSetRevisionId === null || z.draft.zones.length === 0) return 'noPlaces';
  if (hasUnsavedZoneChanges(z)) return 'unsavedPlaces';
  if (demandIssues(state).length > 0) return 'hasErrors';
  const draft = effectiveDraft(state);
  if (draft === null || !draft.odMatrix.some((c) => c.vehiclesPerHour > 0)) return 'noTrips';
  return null;
}

function setDemand(state: EditorState, demand: DemandReady): EditorState {
  return { ...state, demand };
}

function sendCreate(
  state: EditorState,
  zoneSetRevisionId: string,
  draft: SessionDemandDraft,
  attempt: Attempt,
): Effect {
  return {
    kind: 'api',
    tag: 'demandBuildCreate',
    endpoint: 'demandBuilds.create',
    params: { projectId: state.projectId },
    body: toCreateDemandBuildRequest(draft, zoneSetRevisionId),
    idempotencyKey: attempt.key,
    token: state.loadToken,
    correlationId: state.correlationId,
  };
}

export function reduceDemand(
  state: EditorState,
  event: DemandEvent,
  env: ReducerEnv,
): DemandReduced {
  const d = state.demand;
  if (d.kind !== 'ready') return keep(state);
  const a = env.availability;
  switch (event.type) {
    case 'demandScenarioName':
      return keep(setDemand(state, { ...d, scenarioName: event.name }));
    case 'demandRevisionChosen':
      return keep(setDemand(state, { ...d, selectedRevisionId: event.demandRevisionId }));
    case 'demandBuildPollDue': {
      if (d.build.kind !== 'inFlight' || d.build.demandBuildId === null) return keep(state);
      return {
        state: setDemand(state, { ...d, build: { ...d.build, pollStartedAt: env.now() } }),
        effects: [pollRead(state, d.build.demandBuildId)],
      };
    }
    case 'demandBuild': {
      if (!a['demand.build'] || buildBlock(state) !== null) return keep(state);
      const draft = effectiveDraft(state) as SessionDemandDraft;
      const revision = (state.zones as { activeZoneSetRevisionId: string }).activeZoneSetRevisionId;
      const attempt = newAttempt('demandBuild', () => env.newAttemptKey());
      return {
        state: setDemand(state, {
          ...d,
          draft,
          build: {
            kind: 'inFlight',
            attempt,
            status: 'SENDING',
            demandBuildId: null,
            pollStartedAt: env.now(),
            zoneSetRevisionId: revision,
            fingerprint: draftFingerprint(draft, revision),
            requestedTrips: requestedTrips(draft),
            failedReads: 0,
            readError: null,
          },
        }),
        effects: [
          sendCreate(state, revision, draft, attempt),
          {
            kind: 'log',
            entry: {
              event: 'editor.demand.build.started',
              projectId: state.projectId,
              zoneSetRevisionId: revision,
              odCellCount: draft.odMatrix.length,
            },
          },
        ],
      };
    }
    case 'demandBuildRetry': {
      if (!a['demand.build'] || d.build.kind !== 'failed') return keep(state);
      if (!d.build.error.envelope.retryable) return keep(state);
      const resume = d.build.resume;
      if (resume !== null) {
        // The build exists; only reading its status failed. Read it again, no new request.
        return {
          state: setDemand(state, {
            ...d,
            build: {
              kind: 'inFlight',
              attempt: resume.attempt,
              status: 'PENDING',
              demandBuildId: resume.demandBuildId,
              pollStartedAt: env.now(),
              zoneSetRevisionId: resume.zoneSetRevisionId,
              fingerprint: resume.fingerprint,
              requestedTrips: resume.requestedTrips,
              failedReads: 0,
              readError: null,
            },
          }),
          effects: [pollRead(state, resume.demandBuildId)],
        };
      }
      const attempt = d.build.attempt;
      if (attempt === null) return keep(state);
      // Any edit since the failure reset `failed` to `idle` (see below), so the body rebuilt here
      // is the body the failed attempt sent, and the reused Idempotency-Key matches it (ED-10).
      const draft = effectiveDraft(state);
      const revision = state.zones.kind === 'ready' ? state.zones.activeZoneSetRevisionId : null;
      if (draft === null || revision === null) return keep(state);
      return {
        state: setDemand(state, {
          ...d,
          build: {
            kind: 'inFlight',
            attempt,
            status: 'SENDING',
            demandBuildId: null,
            pollStartedAt: env.now(),
            zoneSetRevisionId: revision,
            fingerprint: draftFingerprint(draft, revision),
            requestedTrips: requestedTrips(draft),
            failedReads: 0,
            readError: null,
          },
        }),
        effects: [sendCreate(state, revision, draft, attempt)],
      };
    }
    default:
      break;
  }
  // Edits: ignored while a build is in flight (scenario-setup-ux R7.3).
  if (d.build.kind === 'inFlight') return keep(state);
  // An edit changes the request body, so a failed attempt can no longer be retried with its key:
  // `failed` becomes `idle` (as the zones slice does) and the next build gets a new key.
  const edit = (draft: SessionDemandDraft, extra: Partial<DemandReady> = {}): DemandReduced =>
    keep(
      setDemand(state, {
        ...d,
        draft,
        build: d.build.kind === 'failed' ? { kind: 'idle' } : d.build,
        ...extra,
      }),
    );
  switch (event.type) {
    case 'demandTrafficInput': {
      if (!a['trafficInput.source'] || !a['trafficInput.sink']) return keep(state);
      const trafficInputs = setTrafficInputFlags(
        d.draft.trafficInputs,
        event.edgeId,
        event.zoneId,
        { source: event.source, sink: event.sink },
      );
      return edit({ ...d.draft, trafficInputs });
    }
    case 'demandCells':
      if (!a['od.cells']) return keep(state);
      return edit({ ...d.draft, odMatrix: event.odMatrix }, { edited: event.edited });
    case 'demandTimeProfile':
      if (!a['od.timeProfile']) return keep(state);
      return edit({ ...d.draft, timeProfile: event.timeProfile });
    case 'demandSeed':
      if (!a['od.seed']) return keep(state);
      return edit({ ...d.draft, seed: event.seed });
    default:
      return keep(state);
  }
}

/**
 * Zone set changes (an edited place, a new saved revision) change the build body too: they drop a
 * failed build attempt the same way a demand edit does. Called by the reducer after zone events.
 */
export function dropFailedBuildOnZoneChange(prev: EditorState, next: EditorState): EditorState {
  const d = next.demand;
  if (d.kind !== 'ready' || d.build.kind !== 'failed') return next;
  const a = prev.zones;
  const b = next.zones;
  if (a === b || a.kind !== 'ready' || b.kind !== 'ready') return next;
  if (a.draft === b.draft && a.activeZoneSetRevisionId === b.activeZoneSetRevisionId) return next;
  return setDemand(next, { ...d, build: { kind: 'idle' } });
}

function pollRead(state: EditorState, demandBuildId: string): Effect {
  return {
    kind: 'api',
    tag: 'demandBuildPoll',
    endpoint: 'demandBuilds.get',
    params: { projectId: state.projectId, demandBuildId },
    token: state.loadToken,
    correlationId: state.correlationId,
  };
}

function failureError(build: DemandBuildRecord): ClientError {
  const f = build.failure;
  return {
    envelope: {
      code: f?.code ?? 'INTERNAL_ERROR',
      message: f?.message ?? 'The demand build failed.',
      correlationId: build.correlationId,
      retryable: f?.retryable ?? false,
    },
    status: null,
    source: 'server',
  };
}

function pollEffect(startedAt: number, now: number): Effect {
  return {
    kind: 'pollSchedule',
    tag: 'demandBuildPoll',
    delayMs: Math.min(POLL_INTERVAL_MS, nextPollDelay(startedAt, now)),
  };
}

/** A `READY` record without `demandRevisionId` breaks the build contract: a failure, not success. */
function readyWithoutRevision(record: DemandBuildRecord, fallback: string): ClientError {
  return {
    envelope: {
      code: 'INTERNAL_ERROR',
      message: 'The demand build is READY without a demand revision.',
      correlationId: record.correlationId === '' ? fallback : record.correlationId,
      retryable: false,
    },
    status: null,
    source: 'client',
  };
}

function resumeOf(build: Extract<BuildState, { kind: 'inFlight' }>): BuildResume | null {
  if (build.demandBuildId === null) return null;
  return {
    attempt: build.attempt,
    demandBuildId: build.demandBuildId,
    zoneSetRevisionId: build.zoneSetRevisionId,
    fingerprint: build.fingerprint,
    requestedTrips: build.requestedTrips,
  };
}

function failedBuild(
  state: EditorState,
  d: DemandReady,
  error: ClientError,
  attempt: Attempt | null,
  resume: BuildResume | null = null,
): DemandReduced {
  return {
    state: setDemand(state, { ...d, build: { kind: 'failed', error, attempt, resume } }),
    effects: [
      { kind: 'pollStop', tag: 'demandBuildPoll' },
      {
        kind: 'log',
        entry: {
          level: 'warn',
          event: 'editor.demand.build.failed',
          projectId: state.projectId,
          correlationId: error.envelope.correlationId,
          failureCategory: error.envelope.code,
        },
      },
    ],
  };
}

/** `demandBuilds.create`, `demandBuilds.get` and `demandRevisions.get` results. */
export function reduceDemandApi(
  state: EditorState,
  tag: 'demandBuildCreate' | 'demandBuildPoll' | 'demandRevision',
  result: ApiResult<unknown>,
  env: ReducerEnv,
): DemandReduced {
  const d = state.demand;
  if (d.kind !== 'ready' || d.build.kind !== 'inFlight') return keep(state);
  const build = d.build;
  if (tag === 'demandRevision') {
    if (!result.ok) return failedBuild(state, d, result.error, null, resumeOf(build));
    const pointer = result.data as ContractOf<'DemandPointerView'>;
    const revision: BuiltRevision = {
      demandRevisionId: pointer.demandRevisionId,
      createdAt: pointer.createdAt,
      zoneSetRevisionId: pointer.zoneSetRevisionId,
      requestedTrips: build.requestedTrips,
    };
    const revisions = d.revisions.some((r) => r.demandRevisionId === revision.demandRevisionId)
      ? d.revisions
      : [...d.revisions, revision];
    return {
      state: setDemand(state, {
        ...d,
        revisions,
        selectedRevisionId: revision.demandRevisionId,
        build: {
          kind: 'succeeded',
          demandBuildId: build.demandBuildId ?? '',
          revision,
          fingerprint: build.fingerprint,
        },
      }),
      effects: [
        { kind: 'pollStop', tag: 'demandBuildPoll' },
        // Announced here only: the Setup_Panel does not repeat "Build: done" (SESSION_ANNOUNCED).
        { kind: 'announce', key: 'editor.setup.build.announce.ready' },
        {
          kind: 'log',
          entry: {
            event: 'editor.demand.build.ready',
            projectId: state.projectId,
            demandRevisionId: revision.demandRevisionId,
            zoneSetRevisionId: revision.zoneSetRevisionId,
          },
        },
      ],
    };
  }
  if (!result.ok) {
    if (tag === 'demandBuildCreate') return failedBuild(state, d, result.error, build.attempt);
    const failedReads = build.failedReads + 1;
    if (pollReadOutcome(result.error, failedReads) === 'stop' || build.demandBuildId === null) {
      // 403, 404 `NOT_FOUND`, validation, or too many failed reads in a row: the poll ends, the
      // error is shown with its correlation ID, editing unlocks and a new build can start.
      return failedBuild(state, d, result.error, null, resumeOf(build));
    }
    // A retryable failed read: keep the build, show that the status could not be read, read again.
    return {
      state: setDemand(state, { ...d, build: { ...build, failedReads, readError: result.error } }),
      effects: [pollEffect(build.pollStartedAt, env.now())],
    };
  }
  const record = result.data as DemandBuildRecord;
  if (record.status === 'FAILED') return failedBuild(state, d, failureError(record), null);
  if (record.status === 'READY' && record.demandRevisionId === undefined) {
    // READY without a revision is not a finished build: never wait on it, never call it built.
    return failedBuild(state, d, readyWithoutRevision(record, state.correlationId), null);
  }
  if (record.status === 'READY' && record.demandRevisionId !== undefined) {
    return {
      state: setDemand(state, {
        ...d,
        build: {
          ...build,
          status: 'CHECKING',
          demandBuildId: record.demandBuildId,
          failedReads: 0,
          readError: null,
        },
      }),
      effects: [
        { kind: 'pollStop', tag: 'demandBuildPoll' },
        {
          kind: 'api',
          tag: 'demandRevision',
          endpoint: 'demandRevisions.get',
          params: { projectId: state.projectId, demandRevisionId: record.demandRevisionId },
          token: state.loadToken,
          correlationId: state.correlationId,
        },
      ],
    };
  }
  const status = record.status === 'BUILDING' ? 'BUILDING' : 'PENDING';
  const effects: Effect[] = [pollEffect(build.pollStartedAt, env.now())];
  if (status !== build.status) {
    effects.push({ kind: 'announce', key: 'editor.setup.build.announce.working' });
  }
  return {
    state: setDemand(state, {
      ...d,
      build: {
        ...build,
        status,
        demandBuildId: record.demandBuildId,
        failedReads: 0,
        readError: null,
      },
    }),
    effects,
  };
}

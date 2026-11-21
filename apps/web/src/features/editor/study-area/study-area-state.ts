// Study area selector slice (2d-editor Requirement 18, task 16.6, as the first step of the
// scenario-setup-ux Setup_Flow). State, events and one reducer function over `EditorState`.
// The reducer is pure: time, ids and permissions come from `ReducerEnv`.
//
// What it does: reads the fixture boundary once (`fixtureBoundary.get`), runs the box interaction
// reducer, validates every box with the same check "Prepare area" uses, sends `areas.create` with
// `{ name, boundary }` under one idempotency key per attempt, then reads the study area every 2 s
// until `READY` or `FAILED`. A read that cannot succeed (403, 404, validation), or
// `MAX_FAILED_POLL_READS` failed reads in a row, stops the poll and shows the error. FAILED and a
// stopped poll end the attempt: the box and name unlock, and any change to them drops the old key.
// It adds no field to the request (scenario-setup-ux R13.19).
import type { ContractOf } from '@simtj/contracts';
import type { ApiResult, ClientError, MessageKey } from '../../../shared';
import { newAttempt, type Attempt } from '../session/attempts';
import type { Effect } from '../session/effects';
import type { EditorState } from '../session/editor-state';
import { POLL_INTERVAL_MS, nextPollDelay, pollReadOutcome } from '../session/poll';
import type { ReducerEnv } from '../session/reduce';
import {
  boundsFrom,
  boxDraftToPolygon,
  boxValidity,
  type BoxBounds,
  type BoxValidity,
} from './box-draft';
import { EMPTY_BOX_STATE, reduceBox, type BoxEvent, type BoxState } from './box-interaction';
import type { BoxTool } from './cursor-for';
export type StudyAreaRecord = ContractOf<'StudyArea'>;
export type BoundsLoad =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly bounds: BoxBounds }
  | { readonly kind: 'error'; readonly error: ClientError };
/** Server `/boundary` field error codes the selector can show (18.20). */
export type BoundaryFieldCode =
  'OUTSIDE_FIXTURE_BOUNDARY' | 'AREA_TOO_LARGE' | 'NOT_A_BOX' | 'SELF_INTERSECTING';
const BOUNDARY_CODES: readonly BoundaryFieldCode[] = [
  'OUTSIDE_FIXTURE_BOUNDARY',
  'AREA_TOO_LARGE',
  'NOT_A_BOX',
  'SELF_INTERSECTING',
];
export type PrepareState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'inFlight'; readonly attempt: Attempt }
  | {
      readonly kind: 'failed';
      readonly attempt: Attempt;
      readonly error: ClientError;
      readonly boundaryCode: BoundaryFieldCode | null;
    }
  /** The server accepted the box; `area.status` drives the text. */
  | {
      readonly kind: 'tracking';
      readonly area: StudyAreaRecord;
      readonly pollStartedAt: number;
      /** The last failed status read, shown to the user; null after a read succeeds. */
      readonly pollError: ClientError | null;
      /** Failed status reads in a row (bounded by `MAX_FAILED_POLL_READS`). */
      readonly failedReads: number;
      /** True once the poll stopped on a read error: the status is unknown, editing is open. */
      readonly pollStopped: boolean;
    };
export interface StudyAreaSelectorState {
  readonly box: BoxState;
  readonly bounds: BoundsLoad;
  readonly name: string;
  readonly tool: BoxTool;
  readonly prepare: PrepareState;
}
export const INITIAL_SELECTOR: StudyAreaSelectorState = Object.freeze<StudyAreaSelectorState>({
  box: EMPTY_BOX_STATE,
  bounds: { kind: 'idle' },
  name: '',
  tool: 'draw',
  prepare: { kind: 'idle' },
});
export type StudyAreaEvent =
  | { readonly type: 'studyAreaOpened' }
  | { readonly type: 'studyAreaBox'; readonly event: BoxEvent }
  | { readonly type: 'studyAreaName'; readonly name: string }
  | { readonly type: 'studyAreaTool'; readonly tool: BoxTool }
  | { readonly type: 'studyAreaPrepare' }
  | { readonly type: 'studyAreaRetry' }
  | { readonly type: 'studyAreaPollDue' }
  /** "Try again" after the poll stopped on a retryable read error: read the status again. */
  | { readonly type: 'studyAreaPollRetry' }
  | { readonly type: 'studyAreaOpenRequested' };
export const STUDY_AREA_EVENT_TYPES: readonly StudyAreaEvent['type'][] = [
  'studyAreaOpened',
  'studyAreaBox',
  'studyAreaName',
  'studyAreaTool',
  'studyAreaPrepare',
  'studyAreaRetry',
  'studyAreaPollDue',
  'studyAreaPollRetry',
  'studyAreaOpenRequested',
];
export interface StudyAreaReduced {
  readonly state: EditorState;
  readonly effects: readonly Effect[];
}
const keep = (state: EditorState): StudyAreaReduced => ({ state, effects: [] });
function selectorOf(state: EditorState): StudyAreaSelectorState {
  return state.studyArea ?? INITIAL_SELECTOR;
}
function withSelector(state: EditorState, selector: StudyAreaSelectorState): EditorState {
  return { ...state, studyArea: selector };
}
/** The validity of the current box, or null while there is no box or no bounds. */
export function selectorValidity(s: StudyAreaSelectorState): BoxValidity | null {
  if (s.box.box === null || s.bounds.kind !== 'ready') return null;
  return boxValidity(s.box.box, s.bounds.bounds);
}
/** Why "Prepare area" is disabled, or null when it is enabled. Order follows 2d-editor 18.14. */
export type PrepareBlock = 'noBounds' | 'noBox' | 'invalid' | 'nameRequired' | 'inFlight';
/**
 * True while an attempt is running: the request is out, or the server is still preparing (or the
 * area is READY and waits to be opened). A FAILED area, or a poll that stopped on a read error,
 * ends the attempt: the box and name unlock and "Prepare area" starts a new one with a new key.
 */
export function prepareBusy(p: PrepareState): boolean {
  if (p.kind === 'inFlight') return true;
  if (p.kind !== 'tracking') return false;
  return !p.pollStopped && p.area.status !== 'FAILED';
}
/** An ended attempt whose result is still on screen: a request error, FAILED, or a stopped poll. */
function attemptEnded(p: PrepareState): boolean {
  return p.kind === 'failed' || (p.kind === 'tracking' && !prepareBusy(p));
}
export function prepareBlock(s: StudyAreaSelectorState): PrepareBlock | null {
  if (prepareBusy(s.prepare)) return 'inFlight';
  if (s.bounds.kind !== 'ready') return 'noBounds';
  if (s.box.box === null) return 'noBox';
  if (!(selectorValidity(s)?.valid ?? false)) return 'invalid';
  if (s.name.trim() === '') return 'nameRequired';
  return null;
}
function boundaryCodeOf(error: ClientError): BoundaryFieldCode | null {
  const envelope = error.envelope as {
    code: string;
    fieldErrors?: ReadonlyArray<{ path?: string; code?: string }>;
  };
  if (envelope.code !== 'VALIDATION_ERROR') return null;
  for (const f of envelope.fieldErrors ?? []) {
    if (f.path !== '/boundary') continue;
    const hit = BOUNDARY_CODES.find((c) => c === f.code);
    if (hit !== undefined) return hit;
  }
  return null;
}
export const STATUS_KEY = {
  PENDING: 'editor.studyArea.status.PENDING',
  PREPARING: 'editor.studyArea.status.PREPARING',
  VALIDATING: 'editor.studyArea.status.VALIDATING',
  READY: 'editor.studyArea.status.READY',
  FAILED: 'editor.studyArea.status.FAILED',
} as const satisfies Record<StudyAreaRecord['status'], MessageKey>;
function sendCreate(
  state: EditorState,
  selector: StudyAreaSelectorState,
  attempt: Attempt,
): Effect | null {
  if (selector.box.box === null) return null;
  return {
    kind: 'api',
    tag: 'areaCreate',
    endpoint: 'areas.create',
    params: { projectId: state.projectId },
    body: { name: selector.name.trim(), boundary: boxDraftToPolygon(selector.box.box) },
    idempotencyKey: attempt.key,
    token: state.loadToken,
    correlationId: state.correlationId,
  };
}
export function reduceStudyArea(
  state: EditorState,
  event: StudyAreaEvent,
  env: ReducerEnv,
): StudyAreaReduced {
  const s = selectorOf(state);
  const can = env.availability['studyArea.prepare'];
  switch (event.type) {
    case 'studyAreaOpened': {
      if (!can) return keep(state.studyArea === null ? withSelector(state, s) : state);
      if (s.bounds.kind === 'loading' || s.bounds.kind === 'ready') {
        return keep(withSelector(state, s));
      }
      return {
        state: withSelector(state, { ...s, bounds: { kind: 'loading' } }),
        effects: [
          {
            kind: 'api',
            tag: 'fixtureBoundary',
            endpoint: 'fixtureBoundary.get',
            params: {},
            token: state.loadToken,
            correlationId: state.correlationId,
          },
        ],
      };
    }
    case 'studyAreaBox': {
      if (!can || s.bounds.kind !== 'ready' || prepareBusy(s.prepare)) return keep(state);
      const box = reduceBox(s.box, event.event, s.bounds.bounds);
      if (box === s.box) return keep(state);
      // A changed request starts a new attempt: the ended one (and its key) is dropped, so "Try
      // again" can never resend the old key with a different body.
      const prepare: PrepareState = attemptEnded(s.prepare) ? { kind: 'idle' } : s.prepare;
      return keep(withSelector(state, { ...s, box, prepare }));
    }
    case 'studyAreaName': {
      if (!can || prepareBusy(s.prepare)) return keep(state);
      if (event.name === s.name) return keep(state);
      const prepare: PrepareState = attemptEnded(s.prepare) ? { kind: 'idle' } : s.prepare;
      return keep(withSelector(state, { ...s, name: event.name, prepare }));
    }
    case 'studyAreaTool': {
      if (!can) return keep(state);
      return keep(withSelector(state, { ...s, tool: event.tool }));
    }
    case 'studyAreaPrepare': {
      if (!can || prepareBlock(s) !== null) return keep(state);
      const attempt = newAttempt('studyArea', () => env.newAttemptKey());
      const effect = sendCreate(state, s, attempt);
      if (effect === null) return keep(state);
      return {
        state: withSelector(state, { ...s, prepare: { kind: 'inFlight', attempt } }),
        effects: [
          effect,
          {
            kind: 'log',
            entry: { event: 'editor.studyArea.prepare.started', projectId: state.projectId },
          },
        ],
      };
    }
    case 'studyAreaRetry': {
      if (!can || s.prepare.kind !== 'failed' || !s.prepare.error.envelope.retryable) {
        return keep(state);
      }
      // The same attempt, so the same Idempotency-Key (ED-10).
      const effect = sendCreate(state, s, s.prepare.attempt);
      if (effect === null) return keep(state);
      return {
        state: withSelector(state, {
          ...s,
          prepare: { kind: 'inFlight', attempt: s.prepare.attempt },
        }),
        effects: [effect],
      };
    }
    case 'studyAreaOpenRequested': {
      // Offered once the study area is READY: open it in Area_Mode (2d-editor 18.22).
      if (s.prepare.kind !== 'tracking' || s.prepare.area.status !== 'READY') return keep(state);
      return {
        state,
        effects: [{ kind: 'navigate', search: `areaId=${s.prepare.area.areaId}` }],
      };
    }
    case 'studyAreaPollRetry': {
      const p = s.prepare;
      if (p.kind !== 'tracking' || !p.pollStopped || p.pollError === null) return keep(state);
      if (!p.pollError.envelope.retryable) return keep(state);
      return {
        state: withSelector(state, {
          ...s,
          prepare: { ...p, pollStopped: false, failedReads: 0, pollStartedAt: env.now() },
        }),
        effects: [areaRead(state, p.area.areaId)],
      };
    }
    case 'studyAreaPollDue': {
      if (s.prepare.kind !== 'tracking' || s.prepare.pollStopped) return keep(state);
      if (s.prepare.area.status === 'READY' || s.prepare.area.status === 'FAILED') {
        return keep(state);
      }
      const area = s.prepare.area;
      return {
        state: withSelector(state, {
          ...s,
          prepare: { ...s.prepare, pollStartedAt: env.now() },
        }),
        effects: [areaRead(state, area.areaId)],
      };
    }
  }
}
function areaRead(state: EditorState, areaId: string): Effect {
  return {
    kind: 'api',
    tag: 'areaPoll',
    endpoint: 'areas.get',
    params: { projectId: state.projectId, areaId },
    token: state.loadToken,
    correlationId: state.correlationId,
  };
}
function trackingEffects(
  state: EditorState,
  area: StudyAreaRecord,
  startedAt: number,
  now: number,
  statusChanged: boolean,
): Effect[] {
  const out: Effect[] = [];
  if (statusChanged) {
    out.push({ kind: 'announce', key: STATUS_KEY[area.status] });
    out.push({
      kind: 'log',
      entry: {
        event: 'editor.studyArea.status',
        projectId: state.projectId,
        areaId: area.areaId,
        ...(area.status === 'FAILED' ? { failureCategory: area.failure?.code ?? 'UNKNOWN' } : {}),
      },
    });
  }
  if (area.status === 'READY' || area.status === 'FAILED') {
    out.push({ kind: 'pollStop', tag: 'areaPoll' });
  } else {
    out.push({
      kind: 'pollSchedule',
      tag: 'areaPoll',
      delayMs: Math.min(POLL_INTERVAL_MS, nextPollDelay(startedAt, now)),
    });
  }
  return out;
}
/** Handles the three API results of the slice. Returns null when the tag is not ours. */
export function reduceStudyAreaApi(
  state: EditorState,
  tag: 'fixtureBoundary' | 'areaCreate' | 'areaPoll',
  result: ApiResult<unknown>,
  env: ReducerEnv,
): StudyAreaReduced {
  const s = selectorOf(state);
  if (tag === 'fixtureBoundary') {
    if (!result.ok) {
      return keep(withSelector(state, { ...s, bounds: { kind: 'error', error: result.error } }));
    }
    const data = result.data as ContractOf<'FixtureBoundaryResponse'>;
    return keep(withSelector(state, { ...s, bounds: { kind: 'ready', bounds: boundsFrom(data) } }));
  }
  if (tag === 'areaCreate') {
    if (s.prepare.kind !== 'inFlight') return keep(state);
    if (!result.ok) {
      const failed: PrepareState = {
        kind: 'failed',
        attempt: s.prepare.attempt,
        error: result.error,
        boundaryCode: boundaryCodeOf(result.error),
      };
      return {
        state: withSelector(state, { ...s, prepare: failed }),
        effects: [
          {
            kind: 'log',
            entry: {
              level: 'warn',
              event: 'editor.studyArea.prepare.failed',
              projectId: state.projectId,
              correlationId: result.error.envelope.correlationId,
              failureCategory: result.error.envelope.code,
            },
          },
        ],
      };
    }
    const area = result.data as StudyAreaRecord;
    const now = env.now();
    return {
      state: withSelector(state, {
        ...s,
        prepare: {
          kind: 'tracking',
          area,
          pollStartedAt: now,
          pollError: null,
          failedReads: 0,
          pollStopped: false,
        },
      }),
      effects: trackingEffects(state, area, now, now, true),
    };
  }
  // areaPoll
  if (s.prepare.kind !== 'tracking' || !prepareBusy(s.prepare)) return keep(state);
  const tracking = s.prepare;
  if (!result.ok) {
    const failedReads = tracking.failedReads + 1;
    if (pollReadOutcome(result.error, failedReads) === 'stop') {
      // A read that cannot succeed (403, 404, validation), or too many failed reads in a row: stop
      // polling, show the error, and unlock the box so the user can try again (2d-editor ED-17).
      return {
        state: withSelector(state, {
          ...s,
          prepare: { ...tracking, pollError: result.error, failedReads, pollStopped: true },
        }),
        effects: [
          { kind: 'pollStop', tag: 'areaPoll' },
          {
            kind: 'log',
            entry: {
              level: 'warn',
              event: 'editor.studyArea.poll.stopped',
              projectId: state.projectId,
              areaId: tracking.area.areaId,
              correlationId: result.error.envelope.correlationId,
              failureCategory: result.error.envelope.code,
            },
          },
        ],
      };
    }
    // A retryable failed read: keep the last status, say so, and read again.
    return {
      state: withSelector(state, {
        ...s,
        prepare: { ...tracking, pollError: result.error, failedReads },
      }),
      effects: [
        {
          kind: 'pollSchedule',
          tag: 'areaPoll',
          delayMs: Math.min(POLL_INTERVAL_MS, nextPollDelay(tracking.pollStartedAt, env.now())),
        },
      ],
    };
  }
  const area = result.data as StudyAreaRecord;
  const changed = area.status !== tracking.area.status;
  return {
    state: withSelector(state, {
      ...s,
      prepare: { ...tracking, area, pollError: null, failedReads: 0 },
    }),
    effects: trackingEffects(state, area, tracking.pollStartedAt, env.now(), changed),
  };
}

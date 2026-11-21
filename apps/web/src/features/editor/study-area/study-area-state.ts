// Study area selector slice (2d-editor Requirement 18, task 16.6, as the first step of the
// scenario-setup-ux Setup_Flow). State, events and one reducer function over `EditorState`.
// The reducer is pure: time, ids and permissions come from `ReducerEnv`.
//
// What it does: reads the fixture boundary once (`fixtureBoundary.get`), runs the box interaction
// reducer, validates every box with the same check "Prepare area" uses, sends `areas.create` with
// `{ name, boundary }` under one idempotency key per attempt, then reads the study area every 2 s
// until `READY` or `FAILED`. It adds no field to the request (scenario-setup-ux R13.19).
import type { ContractOf } from '@simtj/contracts';
import type { ApiResult, ClientError, MessageKey } from '../../../shared';
import { newAttempt, type Attempt } from '../session/attempts';
import type { Effect } from '../session/effects';
import type { EditorState } from '../session/editor-state';
import { POLL_INTERVAL_MS, nextPollDelay } from '../session/poll';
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
      readonly pollError: ClientError | null;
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
  | { readonly type: 'studyAreaOpenRequested' };
export const STUDY_AREA_EVENT_TYPES: readonly StudyAreaEvent['type'][] = [
  'studyAreaOpened',
  'studyAreaBox',
  'studyAreaName',
  'studyAreaTool',
  'studyAreaPrepare',
  'studyAreaRetry',
  'studyAreaPollDue',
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
export function prepareBlock(s: StudyAreaSelectorState): PrepareBlock | null {
  if (s.prepare.kind === 'inFlight' || s.prepare.kind === 'tracking') return 'inFlight';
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
      if (!can || s.bounds.kind !== 'ready' || s.prepare.kind === 'inFlight') return keep(state);
      if (s.prepare.kind === 'tracking') return keep(state);
      const box = reduceBox(s.box, event.event, s.bounds.bounds);
      if (box === s.box) return keep(state);
      // A new box starts a new attempt: a failed request of the old box is not shown for it.
      const prepare: PrepareState = s.prepare.kind === 'failed' ? { kind: 'idle' } : s.prepare;
      return keep(withSelector(state, { ...s, box, prepare }));
    }
    case 'studyAreaName': {
      if (!can || s.prepare.kind === 'inFlight' || s.prepare.kind === 'tracking')
        return keep(state);
      return keep(withSelector(state, { ...s, name: event.name }));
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
    case 'studyAreaPollDue': {
      if (s.prepare.kind !== 'tracking') return keep(state);
      const area = s.prepare.area;
      return {
        state: withSelector(state, {
          ...s,
          prepare: { ...s.prepare, pollStartedAt: env.now() },
        }),
        effects: [
          {
            kind: 'api',
            tag: 'areaPoll',
            endpoint: 'areas.get',
            params: { projectId: state.projectId, areaId: area.areaId },
            token: state.loadToken,
            correlationId: state.correlationId,
          },
        ],
      };
    }
  }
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
  if (area.status === 'READY' || area.status === 'FAILED') out.push({ kind: 'pollStop' });
  else {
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
        prepare: { kind: 'tracking', area, pollStartedAt: now, pollError: null },
      }),
      effects: trackingEffects(state, area, now, now, true),
    };
  }
  // areaPoll
  if (s.prepare.kind !== 'tracking') return keep(state);
  const tracking = s.prepare;
  if (!result.ok) {
    // A failed read does not end the preparation: keep the last status and read again.
    return {
      state: withSelector(state, {
        ...s,
        prepare: { ...tracking, pollError: result.error },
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
      prepare: { ...tracking, area, pollError: null },
    }),
    effects: trackingEffects(state, area, tracking.pollStartedAt, env.now(), changed),
  };
}

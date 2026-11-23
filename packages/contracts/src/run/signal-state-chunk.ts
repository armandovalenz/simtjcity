// `SignalStateChunk` (3d-sumo-scene Requirement 5, DC-44): the SUMO traffic-light states of
// one simulation-time window, as a change list per signalized junction. The Runner writes
// it from SUMO's own `tls-states` output; the 3D scene replays it. It never carries SUMO
// local x/y, only link-state characters indexed by link.
//
// A Signal_Change_List holds the state at `startSeconds` (`initial`) and every later change
// (`changes`). The state of a traffic light at time `t` is the `state` of the last change
// with `change.t <= t`, or `initial` when there is none.
//
// Refinements (each has a twin in `simtj_contracts/refinements.py`), reported at these paths:
// - `endSeconds` is greater than `startSeconds` (INVARIANT_VIOLATED at `/endSeconds`);
// - per signal: `initial.length` equals `linkCount` (INVARIANT_VIOLATED at `/signals/{i}/initial`);
//   each change `state.length` equals `linkCount` (INVARIANT_VIOLATED at `.../changes/{c}/state`);
//   `t` is inside (`startSeconds`, `endSeconds`] (OUT_OF_RANGE at `.../changes/{c}/t`) and strictly
//   increasing (INVARIANT_VIOLATED at the same path); a state differs from the one before it
//   (INVARIANT_VIOLATED at `.../changes/{c}/state`);
// - `tlsId` is unique in the chunk (DUPLICATE at `/signals/{i}/tlsId`, the later occurrence).
// A character outside `CONNECTION_STATES` fails the state pattern (INVALID_FORMAT; the field-code
// vocabulary has no INVALID_VALUE, see DECISIONS.md DC-44).
// A refinement that reads a value stays silent when the base bound already reported it (R-01).
import { z } from 'zod';
import { MAX_SIM_TIME_SECONDS, MAX_TLS_LINK_COUNT } from '../constants/bounds.js';
import { boundedArray, boundedInt, boundedNumber, boundedString } from '../primitives/bounded.js';
import { ID_SCHEMAS, SumoIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { CONNECTION_STATES } from '../network/network-geometry.js';

/** The state characters a signal state string may hold: SUMO link states. */
export const SIGNAL_STATE_CHARS = CONNECTION_STATES;
/** `^[Mm=swZ\-OoGgruYy]+$`, built from `CONNECTION_STATES` so the two never drift. Portable regex. */
export const SIGNAL_STATE_PATTERN = new RegExp(
  `^[${SIGNAL_STATE_CHARS.map((c) => (c === '-' ? '\\-' : c)).join('')}]+$`,
);
/** One link-state string: one character per link, 1 to `MAX_TLS_LINK_COUNT` characters. */
export const SignalStateStringSchema = boundedString('MAX_TLS_LINK_COUNT', {
  min: 1,
  pattern: SIGNAL_STATE_PATTERN,
});
export type SignalStateString = z.infer<typeof SignalStateStringSchema>;

/** One change: the state that holds from simulation time `t` (seconds) until the next change. */
export const SignalChangeSchema = z
  .strictObject({
    t: boundedNumber(0, 'MAX_SIM_TIME_SECONDS'),
    state: SignalStateStringSchema,
  })
  .meta({ title: 'SignalChange' });
export type SignalChange = z.infer<typeof SignalChangeSchema>;

/** The Signal_Change_List of one traffic light. */
export const SignalChangeListSchema = z
  .strictObject({
    tlsId: SumoIdSchema,
    linkCount: boundedInt(1, 'MAX_TLS_LINK_COUNT'),
    initial: SignalStateStringSchema,
    changes: boundedArray(SignalChangeSchema, 'MAX_SIGNAL_CHANGES_PER_CHUNK'),
  })
  .meta({ title: 'SignalChangeList' });
export type SignalChangeList = z.infer<typeof SignalChangeListSchema>;

const SignalStateChunkBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('SignalStateChunk'),
  runId: ID_SCHEMAS.run,
  networkRevisionId: ID_SCHEMAS.net,
  chunkIndex: boundedInt(1, 'MAX_SIGNAL_STATE_KEYS'),
  startSeconds: boundedNumber(0, 'MAX_SIM_TIME_SECONDS'),
  endSeconds: boundedNumber(0, 'MAX_SIM_TIME_SECONDS'),
  signals: boundedArray(SignalChangeListSchema, 'MAX_SIGNALS_PER_CHUNK'),
});

function timeInRange(n: number): boolean {
  return Number.isFinite(n) && n >= 0 && n <= MAX_SIM_TIME_SECONDS;
}
function linkCountInRange(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= MAX_TLS_LINK_COUNT;
}

/**
 * Requirement 5.2 and 5.3. Checks run in field order; a value already out of its own bound
 * is left to the base schema (R-01), so one defect gives one issue.
 */
export const SignalStateChunkSchema = SignalStateChunkBaseSchema.superRefine((value, ctx) => {
  const { startSeconds: start, endSeconds: end } = value;
  const windowBoundsOk = timeInRange(start) && timeInRange(end);
  const windowOrdered = windowBoundsOk && start < end;
  if (windowBoundsOk && !windowOrdered) {
    addRefinementIssue(
      ctx,
      ['endSeconds'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'The chunk end time must be after its start time.',
    );
  }
  const seenTlsIds = new Set<string>();
  value.signals.forEach((signal, s) => {
    if (seenTlsIds.has(signal.tlsId)) {
      addRefinementIssue(
        ctx,
        ['signals', s, 'tlsId'],
        { fieldCode: 'DUPLICATE' },
        'Each traffic light must appear once in a chunk.',
      );
    } else {
      seenTlsIds.add(signal.tlsId);
    }
    if (!linkCountInRange(signal.linkCount)) return; // the base bound reported it
    if (signal.initial.length !== signal.linkCount) {
      addRefinementIssue(
        ctx,
        ['signals', s, 'initial'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The initial state must have one character per link.',
      );
    }
    let previousT: number | null = null;
    let previousState = signal.initial;
    for (let c = 0; c < signal.changes.length; c += 1) {
      const change = signal.changes[c];
      if (change === undefined) continue;
      if (change.state.length !== signal.linkCount) {
        addRefinementIssue(
          ctx,
          ['signals', s, 'changes', c, 'state'],
          { fieldCode: 'INVARIANT_VIOLATED' },
          'A change state must have one character per link.',
        );
      } else if (change.state === previousState) {
        addRefinementIssue(
          ctx,
          ['signals', s, 'changes', c, 'state'],
          { fieldCode: 'INVARIANT_VIOLATED' },
          'A change must differ from the state before it.',
        );
      }
      previousState = change.state;
      if (!windowOrdered || !timeInRange(change.t)) continue;
      if (change.t <= start || change.t > end) {
        addRefinementIssue(
          ctx,
          ['signals', s, 'changes', c, 't'],
          { fieldCode: 'OUT_OF_RANGE' },
          'A change time must be after the chunk start and at most its end.',
        );
      } else if (previousT !== null && change.t <= previousT) {
        addRefinementIssue(
          ctx,
          ['signals', s, 'changes', c, 't'],
          { fieldCode: 'INVARIANT_VIOLATED' },
          'Change times must be strictly increasing.',
        );
      }
      previousT = change.t;
    }
  });
});
export type SignalStateChunk = z.infer<typeof SignalStateChunkSchema>;

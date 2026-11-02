// Run lifecycle (Requirements 10.2, 10.5; glossary "Run lifecycle"; design
// "Run, results, events, trajectories"). The status set and the allowed
// transition table are fixed here so every consumer — the simulation workflow,
// the realtime `run.stage` event (RF-09) and the Run document — agrees on the
// one lifecycle. The forward chain is
// `CREATED → VALIDATING → QUEUED → PREPARING → RUNNING → FINALIZING → SUCCEEDED`,
// and every non-terminal status may also go to `FAILED` or `CANCELLED`. The
// three terminal states have no outgoing transition.

/** The nine run lifecycle states, in forward order (10.2). */
export const RUN_STATUSES = [
  'CREATED',
  'VALIDATING',
  'QUEUED',
  'PREPARING',
  'RUNNING',
  'FINALIZING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
] as const;

export type RunStatus = (typeof RUN_STATUSES)[number];

/** The terminal states: once reached, a run makes no further transition. */
export const TERMINAL_RUN_STATUSES = ['SUCCEEDED', 'FAILED', 'CANCELLED'] as const;

export type TerminalRunStatus = (typeof TERMINAL_RUN_STATUSES)[number];

/** The forward happy path, in order (10.2). */
const FORWARD_CHAIN: readonly RunStatus[] = [
  'CREATED',
  'VALIDATING',
  'QUEUED',
  'PREPARING',
  'RUNNING',
  'FINALIZING',
  'SUCCEEDED',
];

/** Non-terminal states, in forward order: every state that can still transition. */
const NON_TERMINAL_STATUSES: readonly RunStatus[] = [
  'CREATED',
  'VALIDATING',
  'QUEUED',
  'PREPARING',
  'RUNNING',
  'FINALIZING',
];

/**
 * The allowed `(from, to)` transitions (10.2): each forward-chain step, then
 * `X → FAILED` and `X → CANCELLED` for every non-terminal X. The order is the
 * forward chain first, then the `FAILED` edges in forward order, then the
 * `CANCELLED` edges, so the exported list is stable and the 10.4 equality test
 * can state it literally.
 */
export const RUN_TRANSITIONS: ReadonlyArray<readonly [RunStatus, RunStatus]> = Object.freeze([
  ...FORWARD_CHAIN.slice(0, -1).map(
    (from, index) => Object.freeze([from, FORWARD_CHAIN[index + 1]]) as readonly [RunStatus, RunStatus],
  ),
  ...NON_TERMINAL_STATUSES.map(
    (from) => Object.freeze([from, 'FAILED']) as readonly [RunStatus, RunStatus],
  ),
  ...NON_TERMINAL_STATUSES.map(
    (from) => Object.freeze([from, 'CANCELLED']) as readonly [RunStatus, RunStatus],
  ),
]);

/** Lookup set of allowed transitions, keyed `from\u0000to`. */
const TRANSITION_SET: ReadonlySet<string> = new Set(
  RUN_TRANSITIONS.map(([from, to]) => `${from}\u0000${to}`),
);

/**
 * True when `from → to` is an allowed run transition (10.2). A pair not in
 * `RUN_TRANSITIONS` — including any self-transition and any edge out of a
 * terminal state — returns false.
 */
export function isAllowedTransition(from: RunStatus, to: RunStatus): boolean {
  return TRANSITION_SET.has(`${from}\u0000${to}`);
}

/** The seven run failure categories (10.5). */
export const FAILURE_CATEGORIES = [
  'VALIDATION_FAILED',
  'INPUT_MISSING',
  'SUMO_ERROR',
  'TIMEOUT',
  'MANIFEST_INVALID',
  'INFRASTRUCTURE_ERROR',
  'CANCELLED',
] as const;

export type FailureCategory = (typeof FAILURE_CATEGORIES)[number];

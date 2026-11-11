// AI request vocabulary (ai-evaluation-agent X-02, ai-planning-agent data-model
// additions; DC-33). The statuses of an evaluation or planning request, the
// reasons a run cannot be evaluated, the one suggested action, the expected
// direction of a planning candidate and the goal-to-metric map both product
// agents and the editor goal select share. Each has one definition here so the
// request views, the report and the product agents agree on every value.
//
// Imports only types, to avoid a load cycle with `bounds.ts`.
import type { D02Metric } from './metrics.js';
import type { PlanningGoal } from './planning.js';

/**
 * The status of an evaluation request (glossary; ai-evaluation-agent design):
 * `INSUFFICIENT_DATA` is the terminal state of a request whose runs cannot be
 * compared yet, distinct from `FAILED`. It is not the run lifecycle.
 */
export const EVALUATION_REQUEST_STATUSES = Object.freeze([
  'QUEUED',
  'RUNNING',
  'SUCCEEDED',
  'INSUFFICIENT_DATA',
  'FAILED',
] as const);
export type EvaluationRequestStatus = (typeof EVALUATION_REQUEST_STATUSES)[number];

/** The status of a planning request: no `INSUFFICIENT_DATA`; not the run lifecycle. */
export const PLANNING_REQUEST_STATUSES = Object.freeze([
  'QUEUED',
  'RUNNING',
  'SUCCEEDED',
  'FAILED',
] as const);
export type PlanningRequestStatus = (typeof PLANNING_REQUEST_STATUSES)[number];

/** Why one run blocks an evaluation (`InsufficientRun.reason`, requirements 6.2 to 6.7). */
export const INSUFFICIENT_RUN_REASONS = Object.freeze([
  'RUN_NOT_SUCCEEDED',
  'MANIFEST_MISSING',
  'MANIFEST_INVALID',
  'METRIC_MISSING',
] as const);
export type InsufficientRunReason = (typeof INSUFFICIENT_RUN_REASONS)[number];

/** The one action an `INSUFFICIENT_DATA` view suggests (requirement 6.6). */
export const EVALUATION_SUGGESTED_ACTIONS = Object.freeze(['RERUN'] as const);

/**
 * The direction a planning candidate expects its goal metric to move. It states a
 * direction only: an unsimulated proposal carries no number (ai-agents.md).
 */
export const EXPECTED_DIRECTIONS = Object.freeze(['DECREASE', 'INCREASE', 'UNCERTAIN'] as const);
export type ExpectedDirectionName = (typeof EXPECTED_DIRECTIONS)[number];

/**
 * The D-02 metric each Planning_Goal aims at, one key per goal in `PLANNING_GOALS`
 * order and no other key. Shared by the planning agent, the evaluation agent (a
 * recommendation must name the goal's metric) and the editor goal select.
 */
export const GOAL_METRIC: Readonly<Record<PlanningGoal, D02Metric>> = Object.freeze({
  reduce_travel_time: 'meanTravelTimeSeconds',
  reduce_waiting_time: 'meanWaitingTimeSeconds',
  reduce_total_delay: 'totalDelaySeconds',
  increase_throughput: 'throughputVehicles',
  reduce_stops: 'meanStopCount',
});

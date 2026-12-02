// Planning vocabulary (Requirement 14; product.md D-02). The proposal goals and
// the request locales each have one definition here, so the `PlanningProposal`
// and `CreatePlanningRequest` schemas and the planning product agent agree on
// what each value means.
//
// The five goals are one per D-02 metric (14.2): a planning request names the
// outcome the user wants, and the proposal records which outcome the AI aimed
// for. Identical order in TS and Python.

/**
 * Planning_Goals (14.2): one goal per D-02 metric. `reduce_*` goals aim to lower
 * a metric; `increase_throughput` aims to raise throughput. A `PlanningProposal`
 * `goal` and a `CreatePlanningRequest` `goal` are one of these.
 */
export const PLANNING_GOALS = Object.freeze([
  'reduce_travel_time',
  'reduce_waiting_time',
  'reduce_total_delay',
  'increase_throughput',
  'reduce_stops',
] as const);

export type PlanningGoal = (typeof PLANNING_GOALS)[number];

/**
 * Planning_Locales (14.7): the two locales a planning request may ask for, with
 * no default. `es-MX` and `en-US` are the languages the planning product agent
 * produces its rationale and assumptions in.
 */
export const PLANNING_LOCALES = Object.freeze(['es-MX', 'en-US'] as const);

export type PlanningLocale = (typeof PLANNING_LOCALES)[number];

/**
 * Proposal_Origins (DC-55): how a `PlanningProposal` came to exist. `PLANNING_REQUEST` is
 * the asynchronous planning flow (a `goal` is required); `HELPER_CHAT` is a proposal the
 * AI Helper made inside one chat turn (no `goal`, exactly one validated candidate). An
 * absent `origin` means `PLANNING_REQUEST`, so a proposal stored before DC-55 still parses.
 */
export const PROPOSAL_ORIGINS = Object.freeze(['PLANNING_REQUEST', 'HELPER_CHAT'] as const);
export type ProposalOrigin = (typeof PROPOSAL_ORIGINS)[number];
/** What a user decided about a Helper proposal candidate (DC-55). */
export const PROPOSAL_DECISIONS = Object.freeze(['ACCEPTED', 'REJECTED'] as const);
export type ProposalDecision = (typeof PROPOSAL_DECISIONS)[number];

/**
 * What a recommendation target points at (spin-agent-delegation, requirement 23). The UI
 * and the localized text say road segment and intersection (glossary); the wire ids stay
 * `edgeId`, `junctionId` and `tlsId` of the network revision underneath.
 */
export const RECOMMENDATION_TARGET_KINDS = Object.freeze([
  'ROAD_SEGMENT',
  'INTERSECTION',
  'TRAFFIC_SIGNAL',
] as const);
export type RecommendationTargetKind = (typeof RECOMMENDATION_TARGET_KINDS)[number];

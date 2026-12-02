// AI Helper vocabulary (DC-49). The AI Helper is a chat extension of the existing
// planning product agent, not a third agent. Slice 1 is read-only: it explains SUMO
// terms and the current 2D map setup, and asks the editor to highlight transit routes.
// Each value set has one definition here so the chat schemas, the planning product
// agent and the editor agree on it. Identical order in TS and Python.

/** The disclosure every Helper reply carries: the text was written by an AI. */
export const HELPER_DISCLOSURE = 'AI' as const;

/**
 * The editor tool active when the user sent the message. A closed set; widening it is
 * a MINOR change.
 */
export const HELPER_ACTIVE_TOOLS = Object.freeze([
  'SELECT',
  'DIRECTION',
  'SIGNAL',
  'TRANSIT',
] as const);
export type HelperActiveTool = (typeof HELPER_ACTIVE_TOOLS)[number];

/**
 * The UI actions a reply may ask the editor to run. Slice 1 has one; an unknown type
 * is rejected, so a client never runs an action it does not understand. Later slices
 * add members in a MINOR change.
 */
export const HELPER_UI_ACTION_TYPES = Object.freeze([
  'highlightTransitRoutes',
  'reviewScenarioProposal',
  'showDelegation',
] as const);
export type HelperUiActionType = (typeof HELPER_UI_ACTION_TYPES)[number];
/**
 * The UI action types the product agent may return to the Helper_API (DC-55). Agent to
 * API only: the public set minus `reviewScenarioProposal`, plus `proposeScenarioEdit`.
 * The Helper_API replaces a `proposeScenarioEdit` entry with a `reviewScenarioProposal`
 * entry built from the stored artifact, so a browser never receives the internal member.
 */
export const HELPER_AGENT_UI_ACTION_TYPES = Object.freeze([
  'highlightTransitRoutes',
  'proposeScenarioEdit',
  'delegateToPlanning',
  'delegateToEvaluation',
] as const);
export type HelperAgentUiActionType = (typeof HELPER_AGENT_UI_ACTION_TYPES)[number];
/**
 * The agents Spín can hand a subtask to (spin-agent-delegation). `planning` starts a
 * planning request and `evaluation` an evaluation request, both through the existing
 * request routes. The same two values name the `sourceAgent` of a stored recommendation.
 */
export const HELPER_DELEGATION_TARGETS = Object.freeze(['planning', 'evaluation'] as const);
export type HelperDelegationTarget = (typeof HELPER_DELEGATION_TARGETS)[number];
/**
 * Why the Helper_API did not start a delegation. Keys of fixed localized messages, not
 * error codes: the chat reply is HTTP 200. `DELEGATION_STAGE_INVALID` is the server-side
 * stage check, `DELEGATION_UNRESOLVED_TARGET` a recommendation whose place reference does
 * not resolve in its network revision.
 */
export const HELPER_DELEGATION_FAILURES = Object.freeze([
  'DELEGATION_NOT_ALLOWED',
  'DELEGATION_INVALID',
  'DELEGATION_STAGE_INVALID',
  'DELEGATION_UNRESOLVED_TARGET',
  'DELEGATION_RATE_LIMITED',
  'DELEGATION_UNAVAILABLE',
] as const);
export type HelperDelegationFailure = (typeof HELPER_DELEGATION_FAILURES)[number];
/**
 * Why the Helper_API returned a reply without a proposal card (DC-55). These are the
 * keys of the fixed localized messages, not error codes: the chat reply is HTTP 200.
 * `PROPOSAL_RATE_LIMITED` is the daily AI limit (decided 2026-11-28).
 */
export const HELPER_PROPOSAL_FAILURES = Object.freeze([
  'PROPOSAL_NOT_ALLOWED',
  'PROPOSAL_STALE',
  'PROPOSAL_INVALID',
  'PROPOSAL_UNAVAILABLE',
  'PROPOSAL_RATE_LIMITED',
] as const);
export type HelperProposalFailure = (typeof HELPER_PROPOSAL_FAILURES)[number];
/** What a Computed_Change number measures: a signal phase, a signal cycle or a headway. */
export const HELPER_COMPUTED_CHANGE_FIELDS = Object.freeze([
  'phaseDurationSeconds',
  'cycleSeconds',
  'headwayMinutes',
] as const);
export type HelperComputedChangeField = (typeof HELPER_COMPUTED_CHANGE_FIELDS)[number];

/**
 * Where a cited fact came from. Long-term memory is deliberately not a source: memory
 * is context for the conversation, never evidence for a number or a map fact.
 */
export const HELPER_CITATION_SOURCES = Object.freeze([
  'NETWORK_REVISION',
  'PATCH_SET',
  'TRANSIT_CATALOG',
  'SCENARIO',
  'SCENARIO_VERSION',
  'DEMAND_REVISION',
  'ZONE_SET',
  'RUN',
  'RESULT_MANIFEST',
] as const);
export type HelperCitationSource = (typeof HELPER_CITATION_SOURCES)[number];

/** What a cited reference points at, in glossary terms. */
export const HELPER_CITATION_TYPES = Object.freeze([
  'edge',
  'junction',
  'trafficSignal',
  'transitRoute',
  'scenario',
  'scenarioVersion',
  'demandRevision',
  'zoneSet',
  'run',
  'metric',
] as const);
/** Where a `trafficSignal` citation may be read from (DC-53): the network or a patch set. */
export const HELPER_SIGNAL_CITATION_SOURCES = Object.freeze([
  'NETWORK_REVISION',
  'PATCH_SET',
] as const);
export type HelperSignalCitationSource = (typeof HELPER_SIGNAL_CITATION_SOURCES)[number];
export type HelperCitationType = (typeof HELPER_CITATION_TYPES)[number];

/**
 * The kinds of long-term memory record the Helper keeps per caller and project.
 * `DELEGATION_RECOMMENDATION` is a short-lived index entry that points at a durable
 * `Recommendation` record; the record is the authority.
 */
export const HELPER_MEMORY_KINDS = Object.freeze([
  'summary',
  'semantic',
  'preference',
  'DELEGATION_RECOMMENDATION',
] as const);
export type HelperMemoryKind = (typeof HELPER_MEMORY_KINDS)[number];

/** What a memory clear request removes: every record of the caller, or the named ones. */
export const HELPER_MEMORY_CLEAR_SCOPES = Object.freeze(['ALL', 'SELECTED'] as const);
export type HelperMemoryClearScope = (typeof HELPER_MEMORY_CLEAR_SCOPES)[number];

/**
 * What the user is watching on the playback page (DC-52). `REPLAY` is a finished run read
 * from its artifacts; `LIVE` is a run still streaming telemetry. A closed set.
 */
export const HELPER_PLAYBACK_MODES = Object.freeze(['REPLAY', 'LIVE'] as const);
export type HelperPlaybackMode = (typeof HELPER_PLAYBACK_MODES)[number];
/** The playback view: the 2D map or the 3D scene. */
export const HELPER_PLAYBACK_VIEWS = Object.freeze(['2D', '3D'] as const);
export type HelperPlaybackView = (typeof HELPER_PLAYBACK_VIEWS)[number];
/**
 * The user-switchable playback layers, named as the playback feature names them: the
 * congestion overlay, the three scene switches (`lanes`, `arrows`, `signals`) and the
 * pedestrian layer. A closed set.
 */
export const HELPER_PLAYBACK_LAYERS = Object.freeze([
  'congestion',
  'lanes',
  'arrows',
  'signals',
  'pedestrians',
] as const);
export type HelperPlaybackLayer = (typeof HELPER_PLAYBACK_LAYERS)[number];

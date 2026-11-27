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
export const HELPER_UI_ACTION_TYPES = Object.freeze(['highlightTransitRoutes'] as const);
export type HelperUiActionType = (typeof HELPER_UI_ACTION_TYPES)[number];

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
  'transitRoute',
  'scenario',
  'scenarioVersion',
  'demandRevision',
  'zoneSet',
  'run',
  'metric',
] as const);
export type HelperCitationType = (typeof HELPER_CITATION_TYPES)[number];

/** The kinds of long-term memory record the Helper keeps per caller and project. */
export const HELPER_MEMORY_KINDS = Object.freeze(['summary', 'semantic', 'preference'] as const);
export type HelperMemoryKind = (typeof HELPER_MEMORY_KINDS)[number];

/** What a memory clear request removes: every record of the caller, or the named ones. */
export const HELPER_MEMORY_CLEAR_SCOPES = Object.freeze(['ALL', 'SELECTED'] as const);
export type HelperMemoryClearScope = (typeof HELPER_MEMORY_CLEAR_SCOPES)[number];

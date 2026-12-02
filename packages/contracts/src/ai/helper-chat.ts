// AI Helper contracts (DC-49): the chat extension of the existing planning product
// agent. It is not a third agent and it adds no service.
//
// Slice 1 is read-only. The Helper explains SUMO terms and the current 2D map setup,
// and asks the editor to highlight public transit routes. It changes nothing: a reply
// carries no patch set, no operation and no scenario version. Later slices (signal
// synchronization proposals, demand zone criteria updates) add `uiActions` members and
// request fields in MINOR changes; they still go through the planning approval gates.
//
// - `POST /projects/{projectId}/ai/helper/chat`: `HelperChatRequest` -> `HelperChatResponse`.
// - `GET  /projects/{projectId}/ai/helper/memory`: `HelperMemoryListRequest` ->
//   `HelperMemoryListResponse`.
// - `POST /projects/{projectId}/ai/helper/memory/clear`: `HelperMemoryClearRequest` ->
//   `HelperMemoryClearResponse`.
//
// None of them carries `schemaVersion` (DC-9): all are request or response views.
// `correlationId` is assigned by the server, so a request that sets it is rejected as an
// undeclared property, as for the other AI requests. A request that changes state (a chat
// turn can write memory, a clear deletes it) carries an `idempotencyKey`.
//
// Truthfulness:
// - `disclosure` is the literal `'AI'` on every chat reply and memory listing.
// - A citation cites network or patch-set data, or the transit catalog. Memory is not a
//   citation source, and a memory record has no numeric field: memory is context for the
//   conversation and never a source of metrics.
// - `uiActions` is a discriminated union. An unknown `type` is rejected, so a client never
//   runs an action it does not understand.
// - No Contract here has a field for a user name, email or other personal data. The memory
//   `text` is free text the Helper wrote, bounded; the caller is derived from the
//   authenticated identity, never from the body.
//
// Refinements:
// - `HelperChatRequest`: a selected edge or junction names a network revision, so
//   `networkRevisionId` is present whenever `selectedEdgeIds` or `selectedJunctionIds` is
//   not empty (an edge ID is meaningless without its revision). `INVARIANT_VIOLATED` at
//   `/networkRevisionId`.
// - `HelperChatRequest`: a selected signal (DC-53) and the map `focus` also name a network
//   revision: `networkRevisionId` is present whenever `selectedSignalIds` is not empty or
//   `context.focus` is present. `INVARIANT_VIOLATED` at `/networkRevisionId`.
// - `HelperChatRequest` (DC-58): a selected zone or Desire_Line names a zone set, so
//   `zoneSetRevisionId` is present whenever `selectedZoneIds` or `selectedDesireLines` is not
//   empty (a zone ID is meaningless without its zone set). `INVARIANT_VIOLATED` at
//   `/zoneSetRevisionId`.
// - `HelperDesireLine` (DC-58): `originZoneId` and `destinationZoneId` differ.
//   `INVARIANT_VIOLATED` at `/context/selectedDesireLines/{i}`.
// - `HelperMapFocus.bounds`: west < east, south < north and a span of at most
//   MAX_HELPER_FOCUS_SPAN_DEGREES on each axis. `INVARIANT_VIOLATED` at
//   `/context/focus/bounds`.
// - `HelperChatRequest`: a scenario version ID is scoped to its scenario, so `scenarioId`
//   is present whenever `scenarioVersionId` is (DC-51). `INVARIANT_VIOLATED` at
//   `/scenarioId`.
// - `HelperChatRequest`: a run belongs to a scenario, so `scenarioId` is present whenever
//   `runId` is (DC-52). `INVARIANT_VIOLATED` at `/scenarioId`.
// - `HelperChatRequest`: the playback context describes one run, so `runId` is present
//   whenever `context.playback` is (DC-52). `INVARIANT_VIOLATED` at `/runId`.
// - `HelperMemoryClearRequest`: `recordIds` is present exactly when `scope` is `SELECTED`.
//   `INVARIANT_VIOLATED` at `/recordIds`.
// - `HelperChatResponse` (DC-55): at most one `reviewScenarioProposal` action per reply.
//   `HelperAgentChatResponse`: at most one `proposeScenarioEdit` action per reply
//   (17.5). `INVARIANT_VIOLATED` at `/uiActions/{i}` of the second one.
//
// AI Helper scenario edits (DC-55, Requirement 17 of ai-planning-agent). The product agent
// returns a draft (`proposeScenarioEdit`) to the Helper_API in a `HelperAgentChatResponse`;
// the Helper_API validates and stores it as a `PlanningProposal` with `origin`
// `HELPER_CHAT`, then replaces the draft with a `reviewScenarioProposal` action that the
// browser receives in a `HelperChatResponse`. The public schema rejects the internal
// action type, and the agent schema rejects the public one, so neither side can forge the
// other's member. A review action carries the literal flags `requiresUserApproval: true`,
// `validated: true` and `simulated: false`, and no metric: the only numbers are the
// operation parameters and the `computedChange` of the proposal.
import { z } from 'zod';
import { CursorSchema } from '../access/member-view.js';
import { MAX_HELPER_FOCUS_SPAN_DEGREES, MAX_HELPER_MEMORY_ID_LENGTH } from '../constants/bounds.js';
import { D02_METRICS } from '../constants/metrics.js';
import {
  HELPER_ACTIVE_TOOLS,
  HELPER_CITATION_SOURCES,
  HELPER_COMPUTED_CHANGE_FIELDS,
  HELPER_DISCLOSURE,
  HELPER_MEMORY_CLEAR_SCOPES,
  HELPER_MEMORY_KINDS,
  HELPER_PLAYBACK_LAYERS,
  HELPER_PLAYBACK_MODES,
  HELPER_PLAYBACK_VIEWS,
  HELPER_SIGNAL_CITATION_SOURCES,
} from '../constants/helper-chat.js';
import {
  boundedArray,
  boundedInt,
  boundedNumber,
  boundedSafeInt,
  boundedString,
} from '../primitives/bounded.js';
import {
  CandidateIdSchema,
  ID_SCHEMAS,
  IDEMPOTENCY_KEY_PATTERN,
  IdempotencyKeySchema,
  SumoIdSchema,
  UuidSchema,
  VersionIdSchema,
} from '../primitives/ids.js';
import { PositionSchema } from '../primitives/geo.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { OperationSchema } from '../scenario/operations.js';
import { AiUsageSchema } from './ai-requests.js';
import {
  ExpectedDirectionSchema,
  PlanningCandidateSchema,
  PlanningLocaleSchema,
} from './planning.js';

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

/** `sessionId`: client-generated, 16 to 128 characters of `[A-Za-z0-9_-]`. */
export const HELPER_SESSION_ID_PATTERN = IDEMPOTENCY_KEY_PATTERN;
export const HelperSessionIdSchema = boundedString('MAX_HELPER_SESSION_ID_LENGTH', {
  min: 'MIN_HELPER_SESSION_ID_LENGTH',
  pattern: HELPER_SESSION_ID_PATTERN,
});
export type HelperSessionId = z.infer<typeof HelperSessionIdSchema>;

export const HelperActiveToolSchema = z.enum(HELPER_ACTIVE_TOOLS);
export const HelperMemoryKindSchema = z.enum(HELPER_MEMORY_KINDS);
export const HelperMemoryClearScopeSchema = z.enum(HELPER_MEMORY_CLEAR_SCOPES);
export const HelperCitationSourceSchema = z.enum(HELPER_CITATION_SOURCES);

/** The opaque ID of one memory record: 1 to 128 characters of `[A-Za-z0-9_-]`. */
export const HELPER_MEMORY_ID_PATTERN = new RegExp(
  `^[A-Za-z0-9_-]{1,${String(MAX_HELPER_MEMORY_ID_LENGTH)}}$`,
);
export const HelperMemoryIdSchema = boundedString('MAX_HELPER_MEMORY_ID_LENGTH', {
  min: 1,
  pattern: HELPER_MEMORY_ID_PATTERN,
});

// ---------------------------------------------------------------------------
// Chat request
// ---------------------------------------------------------------------------

/**
 * What the user is watching on the playback page (DC-52): the mode, the 2D or 3D view,
 * the position and length of the run in simulation seconds, the speed, whether it is
 * paused, the layers switched on and the followed vehicle, if any. Closed sets and bounded
 * numbers only: no free text. Strict. The run it describes is the request's `runId`.
 */
export const HelperPlaybackContextSchema = z.strictObject({
  mode: z.enum(HELPER_PLAYBACK_MODES),
  view: z.enum(HELPER_PLAYBACK_VIEWS),
  simTimeSeconds: boundedNumber(0, 'MAX_RUN_DURATION_SECONDS'),
  durationSeconds: boundedInt('MIN_RUN_DURATION_SECONDS', 'MAX_RUN_DURATION_SECONDS'),
  playbackRate: boundedNumber('MIN_HELPER_PLAYBACK_RATE', 'MAX_HELPER_PLAYBACK_RATE'),
  paused: z.boolean(),
  layers: boundedArray(z.enum(HELPER_PLAYBACK_LAYERS), 'MAX_HELPER_PLAYBACK_LAYERS'),
  followedVehicleId: SumoIdSchema.optional(),
});
export type HelperPlaybackContext = z.infer<typeof HelperPlaybackContextSchema>;
/**
 * The visible map bounds `[west, south, east, north]` in WGS84 (DC-53): four finite
 * numbers in longitude and latitude range, `west < east`, `south < north`, and a span of
 * at most MAX_HELPER_FOCUS_SPAN_DEGREES on each axis. A failure is one
 * `INVARIANT_VIOLATED` issue at the tuple.
 */
export const HelperFocusBoundsSchema = z
  .tuple([
    boundedNumber('MIN_LONGITUDE', 'MAX_LONGITUDE'),
    boundedNumber('MIN_LATITUDE', 'MAX_LATITUDE'),
    boundedNumber('MIN_LONGITUDE', 'MAX_LONGITUDE'),
    boundedNumber('MIN_LATITUDE', 'MAX_LATITUDE'),
  ])
  .superRefine(([west, south, east, north], ctx) => {
    if (!(
      west < east &&
      south < north &&
      east - west <= MAX_HELPER_FOCUS_SPAN_DEGREES &&
      north - south <= MAX_HELPER_FOCUS_SPAN_DEGREES
    )) {
      addRefinementIssue(
        ctx,
        [],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The focus bounds must be ordered west to east and south to north, within the maximum span.',
      );
    }
  });
export type HelperFocusBounds = z.infer<typeof HelperFocusBoundsSchema>;
/**
 * Where the user is looking on the map, 2D or 3D (DC-53): the camera `center` as WGS84
 * `[longitude, latitude]`, `zoom` (0 to MAX_HELPER_FOCUS_ZOOM), and optional `bearing`
 * (0 to MAX_HELPER_FOCUS_BEARING degrees), `pitch` (0 to MAX_HELPER_FOCUS_PITCH degrees)
 * and visible `bounds`. Numbers only, no free text. Strict. It names a network revision,
 * so the request carries `networkRevisionId` whenever it carries a focus.
 */
export const HelperMapFocusSchema = z.strictObject({
  center: PositionSchema,
  zoom: boundedNumber(0, 'MAX_HELPER_FOCUS_ZOOM'),
  bearing: boundedNumber(0, 'MAX_HELPER_FOCUS_BEARING').optional(),
  pitch: boundedNumber(0, 'MAX_HELPER_FOCUS_PITCH').optional(),
  bounds: HelperFocusBoundsSchema.optional(),
});
export type HelperMapFocus = z.infer<typeof HelperMapFocusSchema>;
/**
 * One selected Desire_Line (DC-58): the ordered pair of zones of the active zone set it runs
 * between, `originZoneId` to `destinationZoneId`, with the OD_Cell field names. Zone IDs are
 * SUMO-native (`SumoIdSchema`). A Desire_Line joins two different zones (same-zone volume is
 * never drawn, 2d-editor 23.9), so equal IDs are one `INVARIANT_VIOLATED` at the pair. It
 * carries no volume and no vehicle class: the Helper reads those from the demand. Strict.
 */
export const HelperDesireLineSchema = z
  .strictObject({
    originZoneId: SumoIdSchema,
    destinationZoneId: SumoIdSchema,
  })
  .superRefine((value, ctx) => {
    if (value.originZoneId === value.destinationZoneId) {
      addRefinementIssue(
        ctx,
        [],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A trip line joins two different zones.',
      );
    }
  });
export type HelperDesireLine = z.infer<typeof HelperDesireLineSchema>;
/**
 * What the user has selected in the 2D editor or the replay, and where the map is looking,
 * when the message is sent. Edge, junction, traffic signal and transit route IDs are SUMO
 * IDs of the stated network revision; each list has at most MAX_HELPER_ID_LIST entries.
 * `selectedSignalIds` (DC-53) holds SUMO traffic-light (`tlLogic`) IDs and is optional, so a
 * client that predates it still parses. `selectedZoneIds` and `selectedDesireLines` (DC-58)
 * name zones of the request's `zoneSetRevisionId`, internal or surrounding; both are optional
 * with no default, and an absent list means what it meant before DC-58. Strict.
 */
export const HelperChatContextSchema = z.strictObject({
  selectedEdgeIds: boundedArray(SumoIdSchema, 'MAX_HELPER_ID_LIST'),
  selectedJunctionIds: boundedArray(SumoIdSchema, 'MAX_HELPER_ID_LIST'),
  selectedSignalIds: boundedArray(SumoIdSchema, 'MAX_HELPER_ID_LIST').optional(),
  selectedTransitRouteIds: boundedArray(SumoIdSchema, 'MAX_HELPER_ID_LIST'),
  selectedZoneIds: boundedArray(SumoIdSchema, 'MAX_HELPER_ID_LIST').optional(),
  selectedDesireLines: boundedArray(HelperDesireLineSchema, 'MAX_HELPER_ID_LIST').optional(),
  activeTool: HelperActiveToolSchema.optional(),
  playback: HelperPlaybackContextSchema.optional(),
  focus: HelperMapFocusSchema.optional(),
});
export type HelperChatContext = z.infer<typeof HelperChatContextSchema>;

/**
 * `HelperChatRequest`: one user turn. `projectId` is the only required scope; the
 * study area, scenario version and network revision say which map setup the user is
 * looking at, when there is one. `zoneSetRevisionId` (DC-58) is the editor's active zone set,
 * the one the selected zones and Desire_Lines belong to. `message` is 1 to
 * MAX_HELPER_MESSAGE_LENGTH characters. `locale` is required and has no default. `idempotencyKey` makes a retried
 * turn a no-op for memory writes. The caller comes from the authenticated identity, and
 * `correlationId` from the server, so the strict object rejects both.
 */
export const HelperChatRequestSchema = z
  .strictObject({
    projectId: ID_SCHEMAS.prj,
    areaId: ID_SCHEMAS.area.optional(),
    scenarioId: ID_SCHEMAS.scn.optional(),
    scenarioVersionId: VersionIdSchema.optional(),
    runId: ID_SCHEMAS.run.optional(),
    networkRevisionId: ID_SCHEMAS.net.optional(),
    zoneSetRevisionId: ID_SCHEMAS.zones.optional(),
    sessionId: HelperSessionIdSchema,
    idempotencyKey: IdempotencyKeySchema,
    message: boundedString('MAX_HELPER_MESSAGE_LENGTH', { min: 1 }),
    locale: PlanningLocaleSchema,
    context: HelperChatContextSchema,
  })
  .superRefine((value, ctx) => {
    const selectsNetworkFeature =
      value.context.selectedEdgeIds.length > 0 ||
      value.context.selectedJunctionIds.length > 0 ||
      (value.context.selectedSignalIds?.length ?? 0) > 0 ||
      value.context.focus !== undefined;
    if (selectsNetworkFeature && value.networkRevisionId === undefined) {
      addRefinementIssue(
        ctx,
        ['networkRevisionId'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A selected edge, junction or signal, or a map focus, needs the network revision it belongs to.',
      );
    }
    const selectsZoneFeature =
      (value.context.selectedZoneIds?.length ?? 0) > 0 ||
      (value.context.selectedDesireLines?.length ?? 0) > 0;
    if (selectsZoneFeature && value.zoneSetRevisionId === undefined) {
      addRefinementIssue(
        ctx,
        ['zoneSetRevisionId'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A selected zone or trip line needs the zone set it belongs to.',
      );
    }
    if (
      (value.scenarioVersionId !== undefined || value.runId !== undefined) &&
      value.scenarioId === undefined
    ) {
      addRefinementIssue(
        ctx,
        ['scenarioId'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A scenario version or a run needs the scenario it belongs to.',
      );
    }
    if (value.context.playback !== undefined && value.runId === undefined) {
      addRefinementIssue(
        ctx,
        ['runId'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The playback context needs the run being watched.',
      );
    }
  });
export type HelperChatRequest = z.infer<typeof HelperChatRequestSchema>;

// ---------------------------------------------------------------------------
// Chat response
// ---------------------------------------------------------------------------

const citationBase = {
  networkRevisionId: ID_SCHEMAS.net,
  source: HelperCitationSourceSchema,
};

/**
 * One reference to the data a reply used, in the network revision it was read from.
 * Discriminated on `type`: an `edge` carries `edgeId`, a `junction` `junctionId`, a
 * `trafficSignal` `signalId` (DC-53; `source` `NETWORK_REVISION` or `PATCH_SET` only), a
 * `transitRoute` `routeId`, a `scenario` `scenarioId`, a `scenarioVersion` `scenarioId` +
 * `scenarioVersionId`, a `demandRevision` `demandRevisionId`, a `zoneSet`
 * `zoneSetRevisionId`, a `run` `runId` and a `metric` a D-02 `metric` + `runId` (DC-51). `source` says where the fact was read: the network revision,
 * a patch set, or the transit catalog. Memory is not a source.
 */
export const HelperCitationSchema = z.discriminatedUnion('type', [
  z
    .strictObject({
      type: z.literal('edge'),
      edgeId: SumoIdSchema,
      ...citationBase,
    })
    .meta({ title: 'HelperEdgeCitation' }),
  z
    .strictObject({
      type: z.literal('junction'),
      junctionId: SumoIdSchema,
      ...citationBase,
    })
    .meta({ title: 'HelperJunctionCitation' }),
  z
    .strictObject({
      type: z.literal('trafficSignal'),
      signalId: SumoIdSchema,
      networkRevisionId: ID_SCHEMAS.net,
      source: z.enum(HELPER_SIGNAL_CITATION_SOURCES),
    })
    .meta({ title: 'HelperTrafficSignalCitation' }),
  z
    .strictObject({
      type: z.literal('transitRoute'),
      routeId: SumoIdSchema,
      ...citationBase,
    })
    .meta({ title: 'HelperTransitRouteCitation' }),
  z
    .strictObject({ type: z.literal('scenario'), scenarioId: ID_SCHEMAS.scn, ...citationBase })
    .meta({ title: 'HelperScenarioCitation' }),
  z
    .strictObject({
      type: z.literal('scenarioVersion'),
      scenarioId: ID_SCHEMAS.scn,
      scenarioVersionId: VersionIdSchema,
      ...citationBase,
    })
    .meta({ title: 'HelperScenarioVersionCitation' }),
  z
    .strictObject({
      type: z.literal('demandRevision'),
      demandRevisionId: ID_SCHEMAS.demand,
      ...citationBase,
    })
    .meta({ title: 'HelperDemandRevisionCitation' }),
  z
    .strictObject({
      type: z.literal('zoneSet'),
      zoneSetRevisionId: ID_SCHEMAS.zones,
      ...citationBase,
    })
    .meta({ title: 'HelperZoneSetCitation' }),
  z
    .strictObject({ type: z.literal('run'), runId: ID_SCHEMAS.run, ...citationBase })
    .meta({ title: 'HelperRunCitation' }),
  // A metric is only ever read from a run's result manifest (product truthfulness rules 2
  // and 5): `source` is the single literal `RESULT_MANIFEST`, so a metric cannot be cited
  // from memory, a patch set or any other source.
  z
    .strictObject({
      type: z.literal('metric'),
      metric: z.enum(D02_METRICS),
      runId: ID_SCHEMAS.run,
      networkRevisionId: ID_SCHEMAS.net,
      source: z.literal('RESULT_MANIFEST'),
    })
    .meta({ title: 'HelperMetricCitation' }),
]);
export type HelperCitation = z.infer<typeof HelperCitationSchema>;

const HelperHighlightTransitRoutesActionSchema = z
  .strictObject({
    type: z.literal('highlightTransitRoutes'),
    routeIds: boundedArray(SumoIdSchema, 'MAX_HELPER_ID_LIST', 1),
  })
  .meta({ title: 'HelperHighlightTransitRoutesAction' });

/**
 * One number the proposal tool computed from network data (DC-55, 17.21): the signal
 * phase duration or cycle, or the transit headway, that an operation sets. `before` is
 * the value in the network or the source version (`null` when there is none), `after` the
 * value the operation sets and `delta` the difference (`null` when `before` is `null`).
 * The model quotes these numbers and never calculates them. Finite numbers, strict.
 */
export const HelperComputedChangeSchema = z
  .strictObject({
    opId: ID_SCHEMAS.op,
    field: z.enum(HELPER_COMPUTED_CHANGE_FIELDS),
    before: z.number().nullable(),
    after: z.number(),
    delta: z.number().nullable(),
  })
  .meta({ title: 'HelperComputedChange' });
export type HelperComputedChange = z.infer<typeof HelperComputedChangeSchema>;

const helperProposalText = {
  rationale: PlanningCandidateSchema.shape.rationale,
  assumptions: PlanningCandidateSchema.shape.assumptions,
  risks: PlanningCandidateSchema.shape.risks,
};
const helperProposalOperations = boundedArray(OperationSchema, 'MAX_HELPER_PROPOSAL_OPERATIONS', 1);
const helperComputedChanges = boundedArray(
  HelperComputedChangeSchema,
  'MAX_HELPER_PROPOSAL_OPERATIONS',
);

/**
 * The public proposal action (DC-55): what a browser receives for a stored Helper
 * proposal. It names the proposal and candidate, the scenario version the proposal was
 * made for (`sourceScenarioVersionId`) and its network revision, 1 to
 * MAX_HELPER_PROPOSAL_OPERATIONS operations of the existing `OperationSchema` union, the
 * rationale, assumptions and optional risks, and an optional `computedChange`. The flags
 * are literals the card reads from the response and never infers (17.18):
 * `requiresUserApproval: true`, `validated: true`, `simulated: false`. It has no metric
 * field, so a proposal never carries a predicted result.
 */
export const HelperReviewScenarioProposalActionSchema = z
  .strictObject({
    type: z.literal('reviewScenarioProposal'),
    proposalId: ID_SCHEMAS.prop,
    candidateId: CandidateIdSchema,
    scenarioId: ID_SCHEMAS.scn,
    sourceScenarioVersionId: VersionIdSchema,
    networkRevisionId: ID_SCHEMAS.net,
    operations: helperProposalOperations,
    ...helperProposalText,
    computedChange: helperComputedChanges.optional(),
    requiresUserApproval: z.literal(true),
    validated: z.literal(true),
    simulated: z.literal(false),
  })
  .meta({ title: 'HelperReviewScenarioProposalAction' });
export type HelperReviewScenarioProposalAction = z.infer<
  typeof HelperReviewScenarioProposalActionSchema
>;

/**
 * The internal draft the product agent returns to the Helper_API (DC-55): operations,
 * text, an optional `computedChange` and an optional direction only (DC-33). It has no
 * proposal, scenario or network-revision ID, because the API takes those from the
 * request it already validated, never from model output. It is not part of the public
 * `HelperUiActionSchema`.
 */
export const HelperProposeScenarioEditActionSchema = z
  .strictObject({
    type: z.literal('proposeScenarioEdit'),
    operations: helperProposalOperations,
    ...helperProposalText,
    computedChange: helperComputedChanges.optional(),
    expectedDirection: ExpectedDirectionSchema.optional(),
  })
  .meta({ title: 'HelperProposeScenarioEditAction' });
export type HelperProposeScenarioEditAction = z.infer<typeof HelperProposeScenarioEditActionSchema>;

/**
 * A UI action the editor runs after the reply: `highlightTransitRoutes` with 1 to
 * MAX_HELPER_ID_LIST route IDs (it only changes what the editor draws), or
 * `reviewScenarioProposal` (DC-55), a stored proposal for the user to review. An unknown
 * `type`, including the agent-internal `proposeScenarioEdit`, is rejected.
 */
export const HelperUiActionSchema = z.discriminatedUnion('type', [
  HelperHighlightTransitRoutesActionSchema,
  HelperReviewScenarioProposalActionSchema,
]);
export type HelperUiAction = z.infer<typeof HelperUiActionSchema>;

/**
 * A UI action in the agent-to-API reply (DC-55): `highlightTransitRoutes` or the draft
 * `proposeScenarioEdit`. It rejects `reviewScenarioProposal`, which only the Helper_API
 * builds, so a model cannot forge a stored proposal.
 */
export const HelperAgentUiActionSchema = z.discriminatedUnion('type', [
  HelperHighlightTransitRoutesActionSchema,
  HelperProposeScenarioEditActionSchema,
]);
export type HelperAgentUiAction = z.infer<typeof HelperAgentUiActionSchema>;

const helperChatResponseShape = {
  sessionId: HelperSessionIdSchema,
  reply: boundedString('MAX_NARRATIVE_LENGTH', { min: 1 }),
  citations: boundedArray(HelperCitationSchema, 'MAX_HELPER_CITATIONS'),
  disclosure: z.literal(HELPER_DISCLOSURE),
  correlationId: UuidSchema,
  usage: AiUsageSchema.optional(),
};

/** At most one action of `type` in `uiActions`; the second is an `INVARIANT_VIOLATED`. */
function checkAtMostOne(
  actions: readonly { readonly type: string }[],
  type: string,
  ctx: z.RefinementCtx,
): void {
  let seen = false;
  actions.forEach((action, i) => {
    if (action.type !== type) return;
    if (seen) {
      addRefinementIssue(
        ctx,
        ['uiActions', i],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A reply carries at most one proposal action.',
      );
    }
    seen = true;
  });
}

/**
 * `HelperChatResponse`: the reply text (1 to MAX_NARRATIVE_LENGTH characters), what it
 * cites, the UI actions to run and the AI disclosure. `sessionId` echoes the request.
 * `usage` is optional metadata, as on the other AI views. At most one
 * `reviewScenarioProposal` action per reply (DC-55).
 */
export const HelperChatResponseSchema = z
  .strictObject({
    ...helperChatResponseShape,
    uiActions: boundedArray(HelperUiActionSchema, 'MAX_HELPER_UI_ACTIONS'),
  })
  .superRefine((value, ctx) => {
    checkAtMostOne(value.uiActions, 'reviewScenarioProposal', ctx);
  });
export type HelperChatResponse = z.infer<typeof HelperChatResponseSchema>;

/**
 * `HelperAgentChatResponse` (DC-55): what the product agent returns to the Helper_API. The
 * same fields as `HelperChatResponse` with agent `uiActions`. It is never sent to a
 * browser. At most one `proposeScenarioEdit` action per reply (17.5).
 */
export const HelperAgentChatResponseSchema = z
  .strictObject({
    ...helperChatResponseShape,
    uiActions: boundedArray(HelperAgentUiActionSchema, 'MAX_HELPER_UI_ACTIONS'),
  })
  .superRefine((value, ctx) => {
    checkAtMostOne(value.uiActions, 'proposeScenarioEdit', ctx);
  });
export type HelperAgentChatResponse = z.infer<typeof HelperAgentChatResponseSchema>;

// ---------------------------------------------------------------------------
// Memory
// ---------------------------------------------------------------------------

/**
 * One long-term memory record of the caller in a project: an opaque ID, its kind, the
 * text and when it was written. Text only. There is no numeric field and no metric, so
 * memory cannot carry a number a reply could cite. Strict.
 */
export const HelperMemoryRecordSchema = z.strictObject({
  memoryId: HelperMemoryIdSchema,
  kind: HelperMemoryKindSchema,
  text: boundedString('MAX_HELPER_MEMORY_TEXT_LENGTH', { min: 1 }),
  createdAt: UtcTimestampSchema,
});
export type HelperMemoryRecord = z.infer<typeof HelperMemoryRecordSchema>;

/**
 * `HelperMemoryListRequest`: list the caller's records in `projectId`, newest first,
 * optionally one `kind`, a page of 1 to MAX_HELPER_MEMORY_PAGE. Records of other users
 * are never listed: the caller is the authenticated identity.
 */
export const HelperMemoryListRequestSchema = z.strictObject({
  projectId: ID_SCHEMAS.prj,
  kind: HelperMemoryKindSchema.optional(),
  limit: boundedInt(1, 'MAX_HELPER_MEMORY_PAGE').optional(),
  cursor: CursorSchema.optional(),
});
export type HelperMemoryListRequest = z.infer<typeof HelperMemoryListRequestSchema>;

/**
 * `HelperMemoryListResponse`: one page of records. `contextOnly` is the literal `true`:
 * memory is context for the conversation and never a source of numeric metrics.
 * `nextCursor` is null on the last page.
 */
export const HelperMemoryListResponseSchema = z.strictObject({
  projectId: ID_SCHEMAS.prj,
  records: boundedArray(HelperMemoryRecordSchema, 'MAX_HELPER_MEMORY_PAGE'),
  nextCursor: CursorSchema.nullable(),
  contextOnly: z.literal(true),
  disclosure: z.literal(HELPER_DISCLOSURE),
  correlationId: UuidSchema,
});
export type HelperMemoryListResponse = z.infer<typeof HelperMemoryListResponseSchema>;

/**
 * `HelperMemoryClearRequest`: delete the caller's records in `projectId`. `scope` is
 * explicit: `ALL` removes every record, `SELECTED` removes the 1 to MAX_HELPER_MEMORY_PAGE
 * `recordIds` named. `recordIds` is present exactly when `scope` is `SELECTED`, so an
 * empty or missing list never means "everything". The deletion is a write, so it carries
 * an `idempotencyKey`.
 */
export const HelperMemoryClearRequestSchema = z
  .strictObject({
    projectId: ID_SCHEMAS.prj,
    scope: HelperMemoryClearScopeSchema,
    recordIds: boundedArray(HelperMemoryIdSchema, 'MAX_HELPER_MEMORY_PAGE', 1).optional(),
    idempotencyKey: IdempotencyKeySchema,
  })
  .superRefine((value, ctx) => {
    if ((value.recordIds !== undefined) !== (value.scope === 'SELECTED')) {
      addRefinementIssue(
        ctx,
        ['recordIds'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'Record IDs are present exactly when the scope is SELECTED.',
      );
    }
  });
export type HelperMemoryClearRequest = z.infer<typeof HelperMemoryClearRequestSchema>;

/** `HelperMemoryClearResponse`: how many records were removed. */
export const HelperMemoryClearResponseSchema = z.strictObject({
  projectId: ID_SCHEMAS.prj,
  deletedCount: boundedSafeInt(0),
  correlationId: UuidSchema,
});
export type HelperMemoryClearResponse = z.infer<typeof HelperMemoryClearResponseSchema>;

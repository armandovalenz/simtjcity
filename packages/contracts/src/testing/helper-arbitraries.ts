// fast-check arbitraries for the AI Helper contracts (DC-49). Kept apart from
// `arbitraries.ts` and `ai-arbitraries.ts`, so the shared files are untouched. Every
// generated document parses against its schema: selections that name an edge or junction
// carry a network revision, a clear request's `recordIds` follow its `scope`, and text is
// bounded well below the Contract_Constants so a property never builds a payload the
// contract rejects for size alone.
import * as fc from 'fast-check';
import {
  HELPER_ACTIVE_TOOLS,
  HELPER_CITATION_SOURCES,
  HELPER_COMPUTED_CHANGE_FIELDS,
  HELPER_MEMORY_KINDS,
  HELPER_PLAYBACK_LAYERS,
  HELPER_PLAYBACK_MODES,
  HELPER_PLAYBACK_VIEWS,
  HELPER_SIGNAL_CITATION_SOURCES,
} from '../constants/helper-chat.js';
import {
  MAX_HELPER_FOCUS_BEARING,
  MAX_HELPER_FOCUS_PITCH,
  MAX_HELPER_FOCUS_SPAN_DEGREES,
  MAX_HELPER_FOCUS_ZOOM,
  MAX_HELPER_PLAYBACK_RATE,
  MAX_LATITUDE,
  MAX_LONGITUDE,
  MAX_RUN_DURATION_SECONDS,
  MIN_HELPER_PLAYBACK_RATE,
  MIN_LATITUDE,
  MIN_LONGITUDE,
  MIN_RUN_DURATION_SECONDS,
} from '../constants/bounds.js';
import { D02_METRICS } from '../constants/metrics.js';
import {
  areaIdArbitrary,
  demandRevisionIdArbitrary,
  networkRevisionIdArbitrary,
  projectIdArbitrary,
  runIdArbitrary,
  scenarioIdArbitrary,
  zoneSetRevisionIdArbitrary,
  candidateIdArbitrary,
  opIdArbitrary,
  operationArbitrary,
  proposalIdArbitrary,
  sumoIdArbitrary,
  utcTimestampArbitrary,
  uuidArbitrary,
  versionIdArbitrary,
  planningLocaleArbitrary,
} from './arbitraries.js';
import { aiUsageArbitrary } from './ai-arbitraries.js';
import {
  helperDelegateToEvaluationActionArbitrary,
  helperDelegateToPlanningActionArbitrary,
  helperDelegationArbitrary,
  helperShowDelegationActionArbitrary,
} from './recommendation-arbitraries.js';

const MAX_LIST = 4;

const keyCharacters = fc.constantFrom(
  ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-'.split(''),
);

/** A client-generated `sessionId` or `idempotencyKey`: 16 to 40 characters of `[A-Za-z0-9_-]`. */
export const helperSessionIdArbitrary: fc.Arbitrary<string> = fc
  .array(keyCharacters, { minLength: 16, maxLength: 40 })
  .map((chars) => chars.join(''));

export const helperIdempotencyKeyArbitrary: fc.Arbitrary<string> = helperSessionIdArbitrary;

/** A memory record ID: 1 to 24 characters of `[A-Za-z0-9_-]`. */
export const helperMemoryIdArbitrary: fc.Arbitrary<string> = fc
  .array(keyCharacters, { minLength: 1, maxLength: 24 })
  .map((chars) => chars.join(''));

/** Short printable text of 1 to 60 characters, starting with a letter. */
const textArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', 'd', 'e', ' ', '1', '2', '.', ','), {
    minLength: 0,
    maxLength: 59,
  })
  .map((chars) => `x${chars.join('')}`);

const cursorArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', '0', '1', '2', '-', '_'), { maxLength: 32 })
  .map((chars) => chars.join(''));

const idListArbitrary = (minLength: number): fc.Arbitrary<string[]> =>
  fc.array(sumoIdArbitrary, { minLength, maxLength: MAX_LIST });

/** `context.playback`: any mode, view, position, speed and layer set. */
export const helperPlaybackContextArbitrary = fc.record(
  {
    mode: fc.constantFrom(...HELPER_PLAYBACK_MODES),
    view: fc.constantFrom(...HELPER_PLAYBACK_VIEWS),
    simTimeSeconds: fc.double({ min: 0, max: MAX_RUN_DURATION_SECONDS, noNaN: true }),
    durationSeconds: fc.integer({
      min: MIN_RUN_DURATION_SECONDS,
      max: MAX_RUN_DURATION_SECONDS,
    }),
    playbackRate: fc.double({
      min: MIN_HELPER_PLAYBACK_RATE,
      max: MAX_HELPER_PLAYBACK_RATE,
      noNaN: true,
    }),
    paused: fc.boolean(),
    layers: fc.uniqueArray(fc.constantFrom(...HELPER_PLAYBACK_LAYERS), {
      maxLength: HELPER_PLAYBACK_LAYERS.length,
    }),
    followedVehicleId: sumoIdArbitrary,
  },
  {
    requiredKeys: [
      'mode',
      'view',
      'simTimeSeconds',
      'durationSeconds',
      'playbackRate',
      'paused',
      'layers',
    ],
  },
);
/** A double without negative zero, which JSON cannot carry. */
const finiteDouble = (constraints: {
  min: number;
  max: number;
  noNaN: true;
}): fc.Arbitrary<number> =>
  fc.double(constraints).map((value) => (Object.is(value, -0) ? 0 : value));
/** `context.focus`: a camera over WGS84 with optional orientation and ordered, bounded bounds. */
export const helperMapFocusArbitrary = fc.record(
  {
    center: fc.tuple(
      finiteDouble({ min: MIN_LONGITUDE, max: MAX_LONGITUDE, noNaN: true }),
      finiteDouble({ min: MIN_LATITUDE, max: MAX_LATITUDE, noNaN: true }),
    ),
    zoom: finiteDouble({ min: 0, max: MAX_HELPER_FOCUS_ZOOM, noNaN: true }),
    bearing: finiteDouble({ min: 0, max: MAX_HELPER_FOCUS_BEARING, noNaN: true }),
    pitch: finiteDouble({ min: 0, max: MAX_HELPER_FOCUS_PITCH, noNaN: true }),
    bounds: fc
      .tuple(
        finiteDouble({ min: -179, max: 179, noNaN: true }),
        finiteDouble({ min: -89, max: 89, noNaN: true }),
        finiteDouble({ min: 0.001, max: MAX_HELPER_FOCUS_SPAN_DEGREES - 0.01, noNaN: true }),
        finiteDouble({ min: 0.001, max: MAX_HELPER_FOCUS_SPAN_DEGREES - 0.01, noNaN: true }),
      )
      .map(([west, south, width, height]): [number, number, number, number] => [
        west,
        south,
        west + width,
        south + height,
      ]),
  },
  { requiredKeys: ['center', 'zoom'] },
);
/** One selected Desire_Line (DC-58): two different zone IDs, origin first. */
export const helperDesireLineArbitrary = fc
  .tuple(sumoIdArbitrary, sumoIdArbitrary)
  .filter(([origin, destination]) => origin !== destination)
  .map(([originZoneId, destinationZoneId]) => ({ originZoneId, destinationZoneId }));
/**
 * `context`: any selection, with or without an active tool or playback state. The optional
 * lists (`selectedSignalIds`, `selectedZoneIds`, `selectedDesireLines`) are absent at random,
 * so the pre-DC-58 shape stays covered.
 */
export const helperChatContextArbitrary = fc.record(
  {
    selectedEdgeIds: idListArbitrary(0),
    selectedJunctionIds: idListArbitrary(0),
    selectedSignalIds: idListArbitrary(0),
    selectedTransitRouteIds: idListArbitrary(0),
    selectedZoneIds: idListArbitrary(0),
    selectedDesireLines: fc.array(helperDesireLineArbitrary, { maxLength: MAX_LIST }),
    activeTool: fc.constantFrom(...HELPER_ACTIVE_TOOLS),
    playback: helperPlaybackContextArbitrary,
    focus: helperMapFocusArbitrary,
  },
  { requiredKeys: ['selectedEdgeIds', 'selectedJunctionIds', 'selectedTransitRouteIds'] },
);

/**
 * A valid `HelperChatRequest`: the optional scope fields are present or absent at random,
 * `networkRevisionId` is always present when an edge or junction is selected, and
 * `zoneSetRevisionId` whenever a zone or Desire_Line is (DC-58).
 */
export const helperChatRequestArbitrary = fc
  .tuple(
    projectIdArbitrary,
    fc.option(areaIdArbitrary, { nil: undefined }),
    fc.option(versionIdArbitrary, { nil: undefined }),
    scenarioIdArbitrary,
    fc.boolean(),
    runIdArbitrary,
    fc.boolean(),
    fc.option(networkRevisionIdArbitrary, { nil: undefined }),
    networkRevisionIdArbitrary,
    fc.tuple(fc.option(zoneSetRevisionIdArbitrary, { nil: undefined }), zoneSetRevisionIdArbitrary),
    helperSessionIdArbitrary,
    helperIdempotencyKeyArbitrary,
    textArbitrary,
    planningLocaleArbitrary,
    helperChatContextArbitrary,
  )
  .map(
    ([
      projectId,
      areaId,
      scenarioVersionId,
      generatedScenarioId,
      includeScenarioId,
      generatedRunId,
      includeRunId,
      maybeRevision,
      fallbackRevision,
      [maybeZoneSet, fallbackZoneSet],
      sessionId,
      idempotencyKey,
      message,
      locale,
      context,
    ]) => {
      const needsRevision =
        context.selectedEdgeIds.length > 0 ||
        context.selectedJunctionIds.length > 0 ||
        (context.selectedSignalIds?.length ?? 0) > 0 ||
        context.focus !== undefined;
      const networkRevisionId = needsRevision ? (maybeRevision ?? fallbackRevision) : maybeRevision;
      const needsZoneSet =
        (context.selectedZoneIds?.length ?? 0) > 0 ||
        (context.selectedDesireLines?.length ?? 0) > 0;
      const zoneSetRevisionId = needsZoneSet ? (maybeZoneSet ?? fallbackZoneSet) : maybeZoneSet;
      // `runId` is always present when the playback context is (DC-52).
      const hasRun = includeRunId || context.playback !== undefined;
      return {
        projectId,
        ...(areaId === undefined ? {} : { areaId }),
        // `scenarioId` is always present when a scenario version or a run is (DC-51, DC-52).
        ...(scenarioVersionId === undefined && !includeScenarioId && !hasRun
          ? {}
          : { scenarioId: generatedScenarioId }),
        ...(scenarioVersionId === undefined ? {} : { scenarioVersionId }),
        ...(hasRun ? { runId: generatedRunId } : {}),
        ...(networkRevisionId === undefined ? {} : { networkRevisionId }),
        ...(zoneSetRevisionId === undefined ? {} : { zoneSetRevisionId }),
        sessionId,
        idempotencyKey,
        message,
        locale,
        context,
      };
    },
  );

/** A citation of a network, scenario, demand, zone set, run or metric reference. */
export const helperCitationArbitrary = fc.oneof(
  fc.record({
    type: fc.constant('edge' as const),
    edgeId: sumoIdArbitrary,
    networkRevisionId: networkRevisionIdArbitrary,
    source: fc.constantFrom(...HELPER_CITATION_SOURCES),
  }),
  fc.record({
    type: fc.constant('junction' as const),
    junctionId: sumoIdArbitrary,
    networkRevisionId: networkRevisionIdArbitrary,
    source: fc.constantFrom(...HELPER_CITATION_SOURCES),
  }),
  fc.record({
    type: fc.constant('trafficSignal' as const),
    signalId: sumoIdArbitrary,
    networkRevisionId: networkRevisionIdArbitrary,
    source: fc.constantFrom(...HELPER_SIGNAL_CITATION_SOURCES),
  }),
  fc.record({
    type: fc.constant('transitRoute' as const),
    routeId: sumoIdArbitrary,
    networkRevisionId: networkRevisionIdArbitrary,
    source: fc.constantFrom(...HELPER_CITATION_SOURCES),
  }),
  fc.record({
    type: fc.constant('scenario' as const),
    scenarioId: scenarioIdArbitrary,
    networkRevisionId: networkRevisionIdArbitrary,
    source: fc.constantFrom(...HELPER_CITATION_SOURCES),
  }),
  fc.record({
    type: fc.constant('scenarioVersion' as const),
    scenarioId: scenarioIdArbitrary,
    scenarioVersionId: versionIdArbitrary,
    networkRevisionId: networkRevisionIdArbitrary,
    source: fc.constantFrom(...HELPER_CITATION_SOURCES),
  }),
  fc.record({
    type: fc.constant('demandRevision' as const),
    demandRevisionId: demandRevisionIdArbitrary,
    networkRevisionId: networkRevisionIdArbitrary,
    source: fc.constantFrom(...HELPER_CITATION_SOURCES),
  }),
  fc.record({
    type: fc.constant('zoneSet' as const),
    zoneSetRevisionId: zoneSetRevisionIdArbitrary,
    networkRevisionId: networkRevisionIdArbitrary,
    source: fc.constantFrom(...HELPER_CITATION_SOURCES),
  }),
  fc.record({
    type: fc.constant('run' as const),
    runId: runIdArbitrary,
    networkRevisionId: networkRevisionIdArbitrary,
    source: fc.constantFrom(...HELPER_CITATION_SOURCES),
  }),
  // A metric is only ever cited from a result manifest.
  fc.record({
    type: fc.constant('metric' as const),
    metric: fc.constantFrom(...D02_METRICS),
    runId: runIdArbitrary,
    networkRevisionId: networkRevisionIdArbitrary,
    source: fc.constant('RESULT_MANIFEST' as const),
  }),
);

/** The one slice 1 UI action. */
export const helperUiActionArbitrary = fc.record({
  type: fc.constant('highlightTransitRoutes' as const),
  routeIds: idListArbitrary(1),
});

/** One computed number of a proposal (DC-55): finite integers, `delta` null with `before`. */
export const helperComputedChangeArbitrary = fc
  .tuple(
    opIdArbitrary,
    fc.constantFrom(...HELPER_COMPUTED_CHANGE_FIELDS),
    fc.option(fc.integer({ min: 0, max: 300 }), { nil: null }),
    fc.integer({ min: 0, max: 300 }),
  )
  .map(([opId, field, before, after]) => ({
    opId,
    field,
    before,
    after,
    delta: before === null ? null : after - before,
  }));

/** 1 to 3 operations of the union for a Helper proposal, within the 1 to 20 bound. */
const helperOperationsArbitrary = fc.array(operationArbitrary, { minLength: 1, maxLength: 3 });
const helperProposalTextArbitrary = fc.record(
  {
    rationale: textArbitrary,
    assumptions: fc.array(textArbitrary, { maxLength: 2 }),
    risks: fc.array(textArbitrary, { maxLength: 2 }),
    computedChange: fc.array(helperComputedChangeArbitrary, { maxLength: 3 }),
  },
  { requiredKeys: ['rationale', 'assumptions'] },
);

/** The public `reviewScenarioProposal` action with its literal flags (DC-55). */
export const helperReviewScenarioProposalActionArbitrary = fc
  .tuple(
    proposalIdArbitrary,
    candidateIdArbitrary,
    scenarioIdArbitrary,
    versionIdArbitrary,
    networkRevisionIdArbitrary,
    helperOperationsArbitrary,
    helperProposalTextArbitrary,
  )
  .map(
    ([
      proposalId,
      candidateId,
      scenarioId,
      sourceScenarioVersionId,
      networkRevisionId,
      operations,
      text,
    ]) => ({
      type: 'reviewScenarioProposal' as const,
      proposalId,
      candidateId,
      scenarioId,
      sourceScenarioVersionId,
      networkRevisionId,
      operations,
      ...text,
      requiresUserApproval: true as const,
      validated: true as const,
      simulated: false as const,
    }),
  );

/** The internal `proposeScenarioEdit` draft (DC-55). */
export const helperProposeScenarioEditActionArbitrary = fc
  .tuple(helperOperationsArbitrary, helperProposalTextArbitrary)
  .map(([operations, text]) => ({
    type: 'proposeScenarioEdit' as const,
    operations,
    ...text,
  }));

const responseEnvelopeArbitrary = fc.tuple(
  helperSessionIdArbitrary,
  textArbitrary,
  fc.array(helperCitationArbitrary, { maxLength: MAX_LIST }),
  uuidArbitrary,
  fc.option(aiUsageArbitrary, { nil: undefined }),
);

export const helperChatResponseArbitrary = fc
  .tuple(
    responseEnvelopeArbitrary,
    fc.array(helperUiActionArbitrary, { maxLength: 2 }),
    fc.option(helperReviewScenarioProposalActionArbitrary, { nil: undefined }),
    fc.option(fc.tuple(helperShowDelegationActionArbitrary, helperDelegationArbitrary), {
      nil: undefined,
    }),
  )
  .map(([[sessionId, reply, citations, correlationId, usage], highlights, review, delegated]) => ({
    sessionId,
    reply,
    citations,
    uiActions: [
      ...highlights,
      ...(review === undefined ? [] : [review]),
      ...(delegated === undefined ? [] : [delegated[0]]),
    ],
    disclosure: 'AI' as const,
    correlationId,
    ...(usage === undefined ? {} : { usage }),
    ...(delegated === undefined ? {} : { delegation: delegated[1] }),
  }));

/**
 * `HelperAgentChatResponse` (DC-55): highlights plus at most one `proposeScenarioEdit`.
 * It never generates a delegation request, so a consumer that does not handle
 * delegation yet sees the same space as before DC-57. For the full space, use
 * `helperAgentChatResponseWithDelegationArbitrary`.
 */
export const helperAgentChatResponseArbitrary = fc
  .tuple(
    responseEnvelopeArbitrary,
    fc.array(helperUiActionArbitrary, { maxLength: 2 }),
    fc.option(helperProposeScenarioEditActionArbitrary, { nil: undefined }),
  )
  .map(([[sessionId, reply, citations, correlationId, usage], highlights, draft]) => ({
    sessionId,
    reply,
    citations,
    uiActions: draft === undefined ? highlights : [...highlights, draft],
    disclosure: 'AI' as const,
    correlationId,
    ...(usage === undefined ? {} : { usage }),
  }));
/**
 * `HelperAgentChatResponse` (DC-55, DC-57), full space: highlights, at most one
 * `proposeScenarioEdit`, and at most one `delegateToPlanning` or
 * `delegateToEvaluation` request.
 */
export const helperAgentChatResponseWithDelegationArbitrary = fc
  .tuple(
    responseEnvelopeArbitrary,
    fc.array(helperUiActionArbitrary, { maxLength: 2 }),
    fc.option(helperProposeScenarioEditActionArbitrary, { nil: undefined }),
    fc.option(
      fc.oneof(helperDelegateToPlanningActionArbitrary, helperDelegateToEvaluationActionArbitrary),
      { nil: undefined },
    ),
  )
  .map(([[sessionId, reply, citations, correlationId, usage], highlights, draft, delegate]) => ({
    sessionId,
    reply,
    citations,
    uiActions: [
      ...highlights,
      ...(draft === undefined ? [] : [draft]),
      ...(delegate === undefined ? [] : [delegate]),
    ],
    disclosure: 'AI' as const,
    correlationId,
    ...(usage === undefined ? {} : { usage }),
  }));

/** The reject body: always empty (DC-55). */
export const rejectCandidateRequestArbitrary = fc.constant({});

/** `CandidateDecision` (DC-55). */
export const candidateDecisionArbitrary = fc.record({
  proposalId: proposalIdArbitrary,
  candidateId: candidateIdArbitrary,
  decision: fc.constantFrom('ACCEPTED' as const, 'REJECTED' as const),
  decidedAt: utcTimestampArbitrary,
  correlationId: uuidArbitrary,
});

export const helperMemoryRecordArbitrary = fc.record({
  memoryId: helperMemoryIdArbitrary,
  kind: fc.constantFrom(...HELPER_MEMORY_KINDS),
  text: textArbitrary,
  createdAt: utcTimestampArbitrary,
});

export const helperMemoryListRequestArbitrary = fc.record(
  {
    projectId: projectIdArbitrary,
    kind: fc.constantFrom(...HELPER_MEMORY_KINDS),
    limit: fc.integer({ min: 1, max: 50 }),
    cursor: cursorArbitrary,
  },
  { requiredKeys: ['projectId'] },
);

export const helperMemoryListResponseArbitrary = fc.record({
  projectId: projectIdArbitrary,
  records: fc.array(helperMemoryRecordArbitrary, { maxLength: MAX_LIST }),
  nextCursor: fc.option(cursorArbitrary, { nil: null }),
  contextOnly: fc.constant(true as const),
  disclosure: fc.constant('AI' as const),
  correlationId: uuidArbitrary,
});

/** `scope: ALL` without `recordIds`, or `scope: SELECTED` with 1 to MAX_LIST of them. */
export const helperMemoryClearRequestArbitrary = fc
  .tuple(
    projectIdArbitrary,
    fc.boolean(),
    fc.array(helperMemoryIdArbitrary, { minLength: 1, maxLength: MAX_LIST }),
    helperIdempotencyKeyArbitrary,
  )
  .map(([projectId, selected, recordIds, idempotencyKey]) =>
    selected
      ? { projectId, scope: 'SELECTED' as const, recordIds, idempotencyKey }
      : { projectId, scope: 'ALL' as const, idempotencyKey },
  );

export const helperMemoryClearResponseArbitrary = fc.record({
  projectId: projectIdArbitrary,
  deletedCount: fc.integer({ min: 0, max: 10_000 }),
  correlationId: uuidArbitrary,
});

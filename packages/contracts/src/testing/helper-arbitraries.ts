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
  HELPER_MEMORY_KINDS,
  HELPER_PLAYBACK_LAYERS,
  HELPER_PLAYBACK_MODES,
  HELPER_PLAYBACK_VIEWS,
} from '../constants/helper-chat.js';
import {
  MAX_HELPER_PLAYBACK_RATE,
  MAX_RUN_DURATION_SECONDS,
  MIN_HELPER_PLAYBACK_RATE,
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
  sumoIdArbitrary,
  utcTimestampArbitrary,
  uuidArbitrary,
  versionIdArbitrary,
  planningLocaleArbitrary,
} from './arbitraries.js';
import { aiUsageArbitrary } from './ai-arbitraries.js';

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
/** `context`: any selection, with or without an active tool or playback state. */
export const helperChatContextArbitrary = fc.record(
  {
    selectedEdgeIds: idListArbitrary(0),
    selectedJunctionIds: idListArbitrary(0),
    selectedTransitRouteIds: idListArbitrary(0),
    activeTool: fc.constantFrom(...HELPER_ACTIVE_TOOLS),
    playback: helperPlaybackContextArbitrary,
  },
  { requiredKeys: ['selectedEdgeIds', 'selectedJunctionIds', 'selectedTransitRouteIds'] },
);

/**
 * A valid `HelperChatRequest`: the optional scope fields are present or absent at random,
 * and `networkRevisionId` is always present when an edge or junction is selected.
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
      sessionId,
      idempotencyKey,
      message,
      locale,
      context,
    ]) => {
      const needsRevision =
        context.selectedEdgeIds.length > 0 || context.selectedJunctionIds.length > 0;
      const networkRevisionId = needsRevision ? (maybeRevision ?? fallbackRevision) : maybeRevision;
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

export const helperChatResponseArbitrary = fc
  .tuple(
    helperSessionIdArbitrary,
    textArbitrary,
    fc.array(helperCitationArbitrary, { maxLength: MAX_LIST }),
    fc.array(helperUiActionArbitrary, { maxLength: 2 }),
    uuidArbitrary,
    fc.option(aiUsageArbitrary, { nil: undefined }),
  )
  .map(([sessionId, reply, citations, uiActions, correlationId, usage]) => ({
    sessionId,
    reply,
    citations,
    uiActions,
    disclosure: 'AI' as const,
    correlationId,
    ...(usage === undefined ? {} : { usage }),
  }));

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

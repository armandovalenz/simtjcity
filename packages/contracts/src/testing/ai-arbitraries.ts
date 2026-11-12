// fast-check arbitraries for the AI request contracts and the G-08 page contracts
// (DC-33). Kept apart from `arbitraries.ts`, like `run-arbitraries.ts`, so the shared
// file is untouched. Every generated document parses against its schema and holds the
// status couplings, the report couplings and the `outcome` sign rule.
import * as fc from 'fast-check';
import { BETTER_DIRECTION } from '../constants/comparison.js';
import {
  EVALUATION_REQUEST_STATUSES,
  PLANNING_REQUEST_STATUSES,
} from '../constants/ai-requests.js';
import { D02_METRICS } from '../constants/metrics.js';
import { ERROR_CODES, ERROR_CODE_TABLE } from '../errors/codes.js';
import { RUN_STATUSES } from '../run/lifecycle.js';
import {
  comparisonIdArbitrary,
  evaluationReportArbitrary,
  evaluationRequestIdArbitrary,
  planningGoalArbitrary,
  planningLocaleArbitrary,
  planningProposalArbitrary,
  projectIdArbitrary,
  runArbitrary,
  runIdArbitrary,
  scenarioArbitrary,
  scenarioIdArbitrary,
  scenarioVersionArbitrary,
  studyAreaArbitrary,
  zoneSetManifestArbitrary,
  zoneSetPointerArbitrary,
  demandPointerViewArbitrary,
  utcTimestampArbitrary,
  uuidArbitrary,
  versionIdArbitrary,
} from './arbitraries.js';

const MAX_CORPUS_ARRAY = 3;

/** Short printable ASCII text of 1 to 24 characters. */
const textArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', 'd', 'e', ' ', '1', '2'), { minLength: 1, maxLength: 24 })
  .map((chars) => `x${chars.join('')}`);

const cursorArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', '0', '1', '2', '-', '_'), { maxLength: 32 })
  .map((chars) => chars.join(''));

/** A valid `ErrorEnvelope`: a code from the enum with its table-correct `retryable` (RF-15). */
export const aiFailureEnvelopeArbitrary = fc
  .tuple(fc.constantFrom(...ERROR_CODES), textArbitrary, uuidArbitrary)
  .map(([code, message, correlationId]) => ({
    code,
    message,
    correlationId,
    retryable: ERROR_CODE_TABLE[code].retryable,
  }));

/** `usage` (attempts, tokens, latency), all within their bounds. */
export const aiUsageArbitrary = fc.record({
  attempts: fc.integer({ min: 0, max: 3 }),
  inputTokens: fc.integer({ min: 0, max: 40_000 }),
  outputTokens: fc.integer({ min: 0, max: 40_000 }),
  agentLatencyMs: fc.integer({ min: 0, max: 300_000 }),
});

function impliedOutcome(metric: string, delta: number): 'IMPROVED' | 'REGRESSED' | 'UNCHANGED' {
  if (delta === 0) return 'UNCHANGED';
  const better = BETTER_DIRECTION[metric as keyof typeof BETTER_DIRECTION];
  return (delta < 0 && better === 'LOWER') || (delta > 0 && better === 'HIGHER')
    ? 'IMPROVED'
    : 'REGRESSED';
}

/**
 * An `EvaluationReport` with the DC-33 additions present or absent at random: each
 * finding's `outcome` (from the delta sign), `numericDeltasRef` (the `comparisonId`),
 * `goal`, `locale`, `scenarioVersionIds` (one entry per run), the notes, caveats,
 * recommendation and the three version strings.
 */
export const evaluationReportWithExtrasArbitrary = fc
  .tuple(
    evaluationReportArbitrary,
    fc.boolean(), // outcomes on findings
    fc.boolean(), // numericDeltasRef
    fc.option(fc.option(planningGoalArbitrary, { nil: null }), { nil: undefined }),
    fc.option(planningLocaleArbitrary, { nil: undefined }),
    fc.option(fc.array(versionIdArbitrary, { minLength: 8, maxLength: 8 }), { nil: undefined }),
    fc.option(fc.array(textArbitrary, { maxLength: MAX_CORPUS_ARRAY }), { nil: undefined }),
    fc.option(fc.array(textArbitrary, { minLength: 1, maxLength: MAX_CORPUS_ARRAY }), {
      nil: undefined,
    }),
    fc.option(fc.oneof(fc.constant(''), textArbitrary), { nil: undefined }),
    fc.option(fc.tuple(textArbitrary, textArbitrary, textArbitrary), { nil: undefined }),
  )
  .map(([report, outcomes, ref, goal, locale, versions, notes, caveats, recommendation, ids]) => {
    const out: Record<string, unknown> = { ...report };
    if (outcomes) {
      out['findings'] = report.findings.map((f) => ({
        ...f,
        outcome: impliedOutcome(f['metric'] as string, f['delta'] as number),
      }));
    }
    if (ref) out['numericDeltasRef'] = report.comparisonId;
    if (goal !== undefined) out['goal'] = goal;
    if (locale !== undefined) out['locale'] = locale;
    if (versions !== undefined) {
      const runIds = [report.baselineRunId, ...report.comparisonRunIds];
      out['scenarioVersionIds'] = runIds.map((runId, i) => ({
        runId,
        scenarioVersionId: versions[i] ?? 'v000001',
      }));
    }
    if (notes !== undefined) out['comparabilityNotes'] = notes;
    if (caveats !== undefined) out['caveats'] = caveats;
    if (recommendation !== undefined) out['recommendation'] = recommendation;
    if (ids !== undefined) {
      out['modelId'] = ids[0];
      out['promptVersion'] = ids[1];
      out['toolSetVersion'] = ids[2];
    }
    return out;
  });

/** `CreateEvaluationRequest` bodies in either form (the comparison, or the pair). */
export const createEvaluationRequestArbitrary = fc
  .tuple(
    fc.boolean(),
    comparisonIdArbitrary,
    runIdArbitrary,
    fc.array(runIdArbitrary, { minLength: 1, maxLength: 4 }),
    planningLocaleArbitrary,
    fc.option(planningGoalArbitrary, { nil: undefined }),
  )
  .map(([byComparison, comparisonId, baselineRunId, comparisonRunIds, locale, goal]) => ({
    ...(byComparison ? { comparisonId } : { baselineRunId, comparisonRunIds }),
    locale,
    ...(goal === undefined ? {} : { goal }),
  }));

export const evaluationRequestAcceptedArbitrary = fc.record({
  requestId: evaluationRequestIdArbitrary,
  status: fc.constantFrom(...EVALUATION_REQUEST_STATUSES),
  correlationId: uuidArbitrary,
});

export const planningRequestAcceptedArbitrary = fc.record({
  requestId: evaluationRequestIdArbitrary,
  status: fc.constantFrom(...PLANNING_REQUEST_STATUSES),
  correlationId: uuidArbitrary,
});

const insufficientRunArbitrary = fc
  .tuple(
    runIdArbitrary,
    fc.constantFrom('RUN_NOT_SUCCEEDED', 'MANIFEST_MISSING', 'MANIFEST_INVALID', 'METRIC_MISSING'),
    fc.option(fc.constantFrom(...RUN_STATUSES), { nil: undefined }),
    fc.option(fc.constantFrom(...D02_METRICS), { nil: undefined }),
  )
  .map(([runId, reason, status, metric]) => ({
    runId,
    reason,
    ...(status === undefined ? {} : { status }),
    ...(metric === undefined ? {} : { metric }),
  }));

/** The status-independent fields shared by both request views. */
const viewTimesArbitrary = fc.record(
  {
    startedAt: utcTimestampArbitrary,
    finishedAt: utcTimestampArbitrary,
    usage: aiUsageArbitrary,
  },
  { requiredKeys: [] },
);

/** `EvaluationRequestView` in every status, holding the status couplings. */
export const evaluationRequestViewArbitrary = fc
  .tuple(
    evaluationRequestIdArbitrary,
    projectIdArbitrary,
    fc.option(comparisonIdArbitrary, { nil: null }),
    fc.option(planningGoalArbitrary, { nil: null }),
    planningLocaleArbitrary,
    fc.constantFrom(...EVALUATION_REQUEST_STATUSES),
    uuidArbitrary,
    utcTimestampArbitrary,
    viewTimesArbitrary,
    evaluationReportWithExtrasArbitrary,
    aiFailureEnvelopeArbitrary,
    fc.array(insufficientRunArbitrary, { minLength: 1, maxLength: MAX_CORPUS_ARRAY }),
    textArbitrary,
  )
  .map(
    ([
      requestId,
      projectId,
      comparisonId,
      goal,
      locale,
      status,
      correlationId,
      createdAt,
      times,
      report,
      failure,
      insufficientRuns,
      message,
    ]) => ({
      requestId,
      projectId,
      comparisonId,
      goal,
      locale,
      status,
      correlationId,
      createdAt,
      ...times,
      ...(status === 'SUCCEEDED' ? { report } : {}),
      ...(status === 'FAILED' ? { failure } : {}),
      ...(status === 'INSUFFICIENT_DATA'
        ? { insufficientRuns, message, suggestedAction: 'RERUN' as const }
        : {}),
    }),
  );

/** `PlanningRequestView` in every status, holding the status couplings. */
export const planningRequestViewArbitrary = fc
  .tuple(
    evaluationRequestIdArbitrary,
    projectIdArbitrary,
    scenarioIdArbitrary,
    versionIdArbitrary,
    planningGoalArbitrary,
    planningLocaleArbitrary,
    fc.constantFrom(...PLANNING_REQUEST_STATUSES),
    uuidArbitrary,
    utcTimestampArbitrary,
    viewTimesArbitrary,
    planningProposalArbitrary,
    aiFailureEnvelopeArbitrary,
  )
  .map(
    ([
      requestId,
      projectId,
      scenarioId,
      sourceScenarioVersionId,
      goal,
      locale,
      status,
      correlationId,
      createdAt,
      times,
      proposal,
      failure,
    ]) => ({
      requestId,
      projectId,
      scenarioId,
      sourceScenarioVersionId,
      goal,
      locale,
      status,
      correlationId,
      createdAt,
      ...times,
      ...(status === 'SUCCEEDED' ? { proposal } : {}),
      ...(status === 'FAILED' ? { failure } : {}),
    }),
  );

/** `RunPage` pages (G-08): 0 to 2 runs and a cursor or `null`. */
export const runPageArbitrary = fc.record({
  items: fc.array(runArbitrary, { maxLength: 2 }),
  nextCursor: fc.option(cursorArbitrary, { nil: null }),
});

/** `ScenarioPage` pages (G-08): 0 to MAX_CORPUS_ARRAY scenarios and a cursor or `null`. */
export const scenarioPageArbitrary = fc.record({
  items: fc.array(scenarioArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
  nextCursor: fc.option(cursorArbitrary, { nil: null }),
});

// 2d-editor G-03 (DC-36): the editor's list and create views.

/** `StudyAreaPage` pages: 0 to MAX_CORPUS_ARRAY study areas and a cursor or `null`. */
export const studyAreaPageArbitrary = fc.record({
  items: fc.array(studyAreaArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
  nextCursor: fc.option(cursorArbitrary, { nil: null }),
});

/** `ZoneSetPage` pages: 0 to MAX_CORPUS_ARRAY zone set pointers and a cursor or `null`. */
export const zoneSetPageArbitrary = fc.record({
  items: fc.array(zoneSetPointerArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
  nextCursor: fc.option(cursorArbitrary, { nil: null }),
});

/** `DemandRevisionPage` pages: 0 to MAX_CORPUS_ARRAY demand pointer views and a cursor or `null`. */
export const demandRevisionPageArbitrary = fc.record({
  items: fc.array(demandPointerViewArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
  nextCursor: fc.option(cursorArbitrary, { nil: null }),
});

/** `CreateScenarioResponse`: a scenario and a version, each valid on its own. */
export const createScenarioResponseArbitrary = fc.record({
  scenario: scenarioArbitrary,
  version: scenarioVersionArbitrary,
});

/** `ZoneSetWithManifest`: a pointer and a manifest, each valid on its own. */
export const zoneSetWithManifestArbitrary = fc.record({
  pointer: zoneSetPointerArbitrary,
  manifest: zoneSetManifestArbitrary,
});

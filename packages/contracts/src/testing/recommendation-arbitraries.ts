// fast-check arbitraries for the recommendation and delegation contracts
// (spin-agent-delegation). Kept apart from `arbitraries.ts` and `helper-arbitraries.ts`.
// Every generated document parses against its schema: cross streets only on a road
// segment, no duplicate run IDs, and no runs on a planning record. Text is short, well
// below the Contract_Constants.
import * as fc from 'fast-check';
import { HELPER_DELEGATION_TARGETS } from '../constants/helper-chat.js';
import { RECOMMENDATION_TARGET_KINDS } from '../constants/planning.js';
import { CURRENT_SCHEMA_VERSION } from '../primitives/schema-version.js';
import {
  candidateIdArbitrary,
  comparisonIdArbitrary,
  evaluationRequestIdArbitrary,
  networkRevisionIdArbitrary,
  planningGoalArbitrary,
  projectIdArbitrary,
  runIdArbitrary,
  scenarioIdArbitrary,
  sumoIdArbitrary,
  utcTimestampArbitrary,
  uuidArbitrary,
  versionIdArbitrary,
} from './arbitraries.js';

const MAX_LIST = 3;

/** Short printable text of 1 to 40 characters. */
const textArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', 'd', 'e', ' ', '1', '2', '.', ','), {
    minLength: 0,
    maxLength: 39,
  })
  .map((chars) => `x${chars.join('')}`);

/** A `rec-` recommendation record ID, matching `ID_SCHEMAS.rec`. */
export const recommendationIdArbitrary: fc.Arbitrary<string> = fc
  .stringMatching(/^[a-z0-9]{1,12}$/)
  .map((suffix) => `rec-${suffix}`);

/**
 * A place a recommendation names. A `ROAD_SEGMENT` may carry 1 to 2 cross streets; the
 * other kinds never do. `displayName` is absent for an unnamed feature.
 */
export const recommendationTargetArbitrary = fc
  .tuple(
    fc.constantFrom(...RECOMMENDATION_TARGET_KINDS),
    sumoIdArbitrary,
    networkRevisionIdArbitrary,
    fc.option(textArbitrary, { nil: undefined }),
    fc.option(fc.array(textArbitrary, { minLength: 1, maxLength: 2 }), { nil: undefined }),
  )
  .map(([kind, id, networkRevisionId, displayName, crossStreets]) => ({
    kind,
    id,
    networkRevisionId,
    ...(displayName === undefined ? {} : { displayName }),
    ...(crossStreets === undefined || kind !== 'ROAD_SEGMENT' ? {} : { crossStreets }),
  }));

/** 1 to MAX_LIST targets, for the optional `targets` of a recommendation. */
export const recommendationTargetsArbitrary = fc.array(recommendationTargetArbitrary, {
  minLength: 1,
  maxLength: MAX_LIST,
});

export const recommendationItemArbitrary = fc.record(
  {
    text: textArbitrary,
    targets: recommendationTargetsArbitrary,
    truncated: fc.boolean(),
    candidateId: candidateIdArbitrary,
  },
  { requiredKeys: ['text'] },
);

/** A durable `Recommendation` record: no runs for a planning source, distinct runs otherwise. */
export const recommendationArbitrary = fc
  .tuple(
    recommendationIdArbitrary,
    projectIdArbitrary,
    fc.constantFrom(...HELPER_DELEGATION_TARGETS),
    evaluationRequestIdArbitrary,
    scenarioIdArbitrary,
    versionIdArbitrary,
    fc.uniqueArray(runIdArbitrary, { minLength: 1, maxLength: MAX_LIST }),
    fc.array(recommendationItemArbitrary, { minLength: 1, maxLength: MAX_LIST }),
    utcTimestampArbitrary,
    uuidArbitrary,
  )
  .map(
    ([
      recommendationId,
      projectId,
      sourceAgent,
      sourceRequestId,
      scenarioId,
      scenarioVersionId,
      runIds,
      recommendations,
      createdAt,
      createdBy,
    ]) => ({
      schemaVersion: CURRENT_SCHEMA_VERSION.Recommendation,
      recommendationId,
      projectId,
      sourceAgent,
      sourceRequestId,
      scenarioId,
      scenarioVersionId,
      runIds: sourceAgent === 'planning' ? [] : runIds,
      recommendations,
      createdAt,
      createdBy,
    }),
  );

/** `delegateToPlanning`: a goal, a scenario version, and an optional note and stored recommendation. */
export const helperDelegateToPlanningActionArbitrary = fc.record(
  {
    type: fc.constant('delegateToPlanning' as const),
    goal: planningGoalArbitrary,
    scenarioVersionId: versionIdArbitrary,
    note: textArbitrary,
    recommendationId: recommendationIdArbitrary,
  },
  { requiredKeys: ['type', 'goal', 'scenarioVersionId'] },
);

const evaluationInputsArbitrary = fc.oneof(
  comparisonIdArbitrary.map((comparisonId) => ({ comparisonId })),
  fc
    .tuple(runIdArbitrary, fc.array(runIdArbitrary, { minLength: 1, maxLength: 4 }))
    .map(([baselineRunId, comparisonRunIds]) => ({ baselineRunId, comparisonRunIds })),
);

/** `delegateToEvaluation`: the comparison or the run pair, and an optional goal. */
export const helperDelegateToEvaluationActionArbitrary = fc
  .tuple(evaluationInputsArbitrary, fc.option(planningGoalArbitrary, { nil: undefined }))
  .map(([inputs, goal]) => ({
    type: 'delegateToEvaluation' as const,
    ...inputs,
    ...(goal === undefined ? {} : { goal }),
  }));

/** The public `showDelegation` action. */
export const helperShowDelegationActionArbitrary = fc.record({
  type: fc.constant('showDelegation' as const),
  target: fc.constantFrom(...HELPER_DELEGATION_TARGETS),
  requestId: evaluationRequestIdArbitrary,
});

const delegationResultArbitrary = fc.oneof(
  fc.constant({}),
  fc
    .tuple(
      recommendationIdArbitrary,
      fc.array(recommendationItemArbitrary, { minLength: 1, maxLength: MAX_LIST }),
    )
    .map(([recommendationId, recommendations]) => ({ recommendationId, recommendations })),
);

/** The `delegation` card payload for either target. */
export const helperDelegationArbitrary = fc.oneof(
  fc
    .tuple(
      evaluationRequestIdArbitrary,
      scenarioIdArbitrary,
      versionIdArbitrary,
      planningGoalArbitrary,
      fc.option(textArbitrary, { nil: undefined }),
      delegationResultArbitrary,
    )
    .map(([requestId, scenarioId, scenarioVersionId, goal, note, result]) => ({
      target: 'planning' as const,
      requestId,
      scenarioId,
      scenarioVersionId,
      goal,
      ...(note === undefined ? {} : { note }),
      ...result,
    })),
  fc
    .tuple(
      evaluationRequestIdArbitrary,
      evaluationInputsArbitrary,
      fc.option(planningGoalArbitrary, { nil: undefined }),
      delegationResultArbitrary,
    )
    .map(([requestId, inputs, goal, result]) => ({
      target: 'evaluation' as const,
      requestId,
      ...inputs,
      ...(goal === undefined ? {} : { goal }),
      ...result,
    })),
);

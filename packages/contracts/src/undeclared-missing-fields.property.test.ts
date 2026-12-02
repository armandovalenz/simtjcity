// Property 1 (design "Correctness Properties"; Requirements 1.3, 1.4, 6.5):
// undeclared and missing fields are rejected at their path.
//
// For any valid document of any Contract in `CONTRACTS`, and any object node in
// it, two mutations are rejected by `parseContract`, each at the mutated
// property's RFC 6901 JSON Pointer:
//
//   - Injecting a property that is not declared at the node makes the parse fail
//     with an UNDECLARED_PROPERTY field error at the injected property's pointer
//     (1.3, 6.5). Every Contract is a Strict_Object, so an unknown key is always
//     rejected at its own path.
//   - Deleting a property of the node, when that makes the parse fail, reports a
//     field error at the deleted property's pointer (1.4). Deleting an optional
//     property keeps the document valid and exercises nothing, so the assertion
//     fires only when the deletion actually breaks the document — that is, only
//     for a required property.
//
// The base document always comes from the package arbitraries, so each run
// starts from a value its Contract accepts; the single injection or deletion is
// the only mutation. Base selection is content-refinement-aware: a draw the
// Contract already rejects is discarded before mutating, because a few
// arbitraries emit floating-point values whose content refinement rejects the
// base on its own (for example a ComparisonResult `deltaPercent` that `round6`
// rounds outside the 1e-9 relative tolerance for a near-zero baseline). Filtering
// those out keeps the mutation the only defect under test without weakening the
// "every registered Contract" quantifier — every name in `CONTRACTS` is still
// walked. The injected key is drawn as a Well_Formed_String carrying a leading
// `$`, a character no contract property name uses, so it can never match a
// declared-but-absent optional key and is always genuinely undeclared. The key
// also mixes in `/` and `~`, so the expected pointer exercises the `~1`/`~0`
// escaping of RFC 6901.
//
// The contract-to-arbitrary table is annotated `Record<ContractName, ...>`, so
// the "every name in CONTRACTS" quantifier is checked by the compiler: a new
// registered Contract without an arbitrary here fails typecheck.
//
// Validates: Requirements 1.3, 1.4, 6.5

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseContract, type ContractName } from './validate.js';
import { CONTRACT_NAMES } from './registry.js';
import { ERROR_CODES, ERROR_CODE_TABLE } from './errors/codes.js';
import {
  allowlistUserArbitrary,
  changeRoleRequestArbitrary,
  comparisonDisclosureArbitrary,
  comparisonLimitationArbitrary,
  comparisonProvenanceEntryArbitrary,
  comparisonResultArbitrary,
  createAllowlistUserRequestArbitrary,
  createDemandBuildRequestArbitrary,
  createPlanningRequestArbitrary,
  createProjectRequestArbitrary,
  createRunRequestArbitrary,
  createScenarioVersionRequestArbitrary,
  createZoneSetRequestArbitrary,
  deltaEntryArbitrary,
  demandBuildArbitrary,
  demandOdInputsArbitrary,
  demandPointerArbitrary,
  demandRequestArbitrary,
  perClassCountsArbitrary,
  demandRevisionManifestArbitrary,
  demandSwitchArbitrary,
  demandSwitchRequestArbitrary,
  demandTotalsEntryArbitrary,
  evaluationFindingArbitrary,
  evaluationReportListArbitrary,
  evaluationReportSummaryArbitrary,
  networkIdIndexArbitrary,
  networkRevisionManifestArbitrary,
  odCellArbitrary,
  odMatrixArbitrary,
  patchSetArbitrary,
  planningCandidateArbitraryStandalone,
  planningProposalArbitrary,
  projectArbitrary,
  projectDeletionRecordArbitrary,
  projectMemberListResponseArbitrary,
  projectMemberViewArbitrary,
  projectMembershipArbitrary,
  resultManifestArbitrary,
  runArbitrary,
  runEventArbitrary,
  runMetricsArbitrary,
  scenarioArbitrary,
  scenarioVersionArbitrary,
  studyAreaArbitrary,
  telemetrySampleArbitrary,
  timeProfileArbitrary,
  trafficInputArbitrary,
  trajectoryChunkArbitrary,
  zoneArbitrary,
  zoneInputArbitrary,
  zoneSetArbitrary,
  zoneSetManifestArbitrary,
  createStudyAreaRequestArbitrary,
  createScenarioRequestArbitrary,
  createMembershipRequestArbitrary,
  approveCandidateRequestArbitrary,
  fixtureBoundaryResponseArbitrary,
  zoneSetPointerArbitrary,
  demandPointerViewArbitrary,
  presignedArtifactArbitrary,
  pageQueryArbitrary,
  projectPageArbitrary,
  allowlistUserPageArbitrary,
  createComparisonRequestArbitrary,
  comparisonSummaryArbitrary,
  comparisonListResponseArbitrary,
  edgeMetricItemArbitrary,
  edgeMetricsArbitrary,
  zoneSetQueryArbitrary,
  conversionSettingsArbitrary,
  idMappingArbitrary,
  featureIndexArbitrary,
  sidewalksFeatureCollectionArbitrary,
  transitStopCatalogManifestArbitrary,
  transitStopCatalogStopsArbitrary,
  networkGeometryArbitrary,
  signalStateChunkArbitrary,
  defaultDemandArbitrary,
  defaultDemandInputsArbitrary,
} from './testing/arbitraries.js';
import {
  candidateIdMapArbitrary,
  runInputManifestArbitrary,
  runResultsViewArbitrary,
  runnerFailureReportArbitrary,
  unroutableTripsArbitrary,
} from './testing/run-arbitraries.js';

import {
  helperChatContextArbitrary,
  helperChatRequestArbitrary,
  helperChatResponseArbitrary,
  helperAgentChatResponseWithDelegationArbitrary,
  helperComputedChangeArbitrary,
  helperProposeScenarioEditActionArbitrary,
  helperReviewScenarioProposalActionArbitrary,
  rejectCandidateRequestArbitrary,
  candidateDecisionArbitrary,
  helperMemoryRecordArbitrary,
  helperMemoryListRequestArbitrary,
  helperMemoryListResponseArbitrary,
  helperMemoryClearRequestArbitrary,
  helperMemoryClearResponseArbitrary,
} from './testing/helper-arbitraries.js';
import {
  helperDelegateToEvaluationActionArbitrary,
  helperDelegateToPlanningActionArbitrary,
  helperDelegationArbitrary,
  helperShowDelegationActionArbitrary,
  recommendationArbitrary,
  recommendationItemArbitrary,
  recommendationTargetArbitrary,
} from './testing/recommendation-arbitraries.js';
import {
  createEvaluationRequestArbitrary,
  evaluationReportWithExtrasArbitrary,
  evaluationRequestAcceptedArbitrary,
  evaluationRequestViewArbitrary,
  planningRequestAcceptedArbitrary,
  planningRequestViewArbitrary,
  runPageArbitrary,
  scenarioPageArbitrary,
  createScenarioResponseArbitrary,
  demandRevisionPageArbitrary,
  studyAreaPageArbitrary,
  zoneSetPageArbitrary,
  zoneSetWithManifestArbitrary,
} from './testing/ai-arbitraries.js';
/** A record shape the walker reads from. */
type Doc = Record<string, unknown>;

/**
 * A valid `ErrorEnvelope`. The package exports no envelope arbitrary, so the
 * test builds one locally: a code drawn from the full enum, its table-correct
 * `retryable` (RF-15), a short message and a UUID correlation id. `fieldErrors`
 * is left off so the only object node is the envelope itself.
 */
const errorEnvelopeArbitrary: fc.Arbitrary<Doc> = fc
  .tuple(
    fc.constantFrom(...ERROR_CODES),
    fc.string({ minLength: 0, maxLength: 16 }).map((s) => s.replaceAll(/[^ -~]/g, 'x')),
    fc.uuid().map((u) => u.toLowerCase()),
  )
  .map(([code, message, correlationId]) => ({
    code,
    message,
    correlationId,
    retryable: ERROR_CODE_TABLE[code].retryable,
  }));

/**
 * One arbitrary per registered Contract. The `Record<ContractName, …>` annotation
 * makes the compiler enforce that every name in `CONTRACTS` is present, so this
 * test quantifies over the whole registry.
 */
const CONTRACT_ARBITRARIES: Record<ContractName, fc.Arbitrary<unknown>> = {
  ErrorEnvelope: errorEnvelopeArbitrary,
  ProjectMembership: projectMembershipArbitrary,
  AllowlistUser: allowlistUserArbitrary,
  CreateAllowlistUserRequest: createAllowlistUserRequestArbitrary,
  ChangeRoleRequest: changeRoleRequestArbitrary,
  ProjectMemberView: projectMemberViewArbitrary,
  ProjectMemberListResponse: projectMemberListResponseArbitrary,
  Project: projectArbitrary,
  CreateProjectRequest: createProjectRequestArbitrary,
  StudyArea: studyAreaArbitrary,
  NetworkRevisionManifest: networkRevisionManifestArbitrary,
  NetworkIdIndex: networkIdIndexArbitrary,
  Zone: zoneArbitrary,
  ZoneInput: zoneInputArbitrary,
  CreateZoneSetRequest: createZoneSetRequestArbitrary,
  ZoneSet: zoneSetArbitrary,
  ZoneSetManifest: zoneSetManifestArbitrary,
  TrafficInput: trafficInputArbitrary,
  OdCell: odCellArbitrary,
  OdMatrix: odMatrixArbitrary,
  TimeProfile: timeProfileArbitrary,
  CreateDemandBuildRequest: createDemandBuildRequestArbitrary,
  DemandRequest: demandRequestArbitrary,
  DemandSwitch: demandSwitchArbitrary,
  DemandSwitchRequest: demandSwitchRequestArbitrary,
  DemandBuild: demandBuildArbitrary,
  DemandOdInputs: demandOdInputsArbitrary,
  DemandPointer: demandPointerArbitrary,
  PerClassCounts: perClassCountsArbitrary,
  DemandRevisionManifest: demandRevisionManifestArbitrary,
  PatchSet: patchSetArbitrary,
  Scenario: scenarioArbitrary,
  ScenarioVersion: scenarioVersionArbitrary,
  CreateScenarioVersionRequest: createScenarioVersionRequestArbitrary,
  Run: runArbitrary,
  CreateRunRequest: createRunRequestArbitrary,
  ResultManifest: resultManifestArbitrary,
  RunMetrics: runMetricsArbitrary,
  RunEvent: runEventArbitrary,
  TelemetrySample: telemetrySampleArbitrary,
  TrajectoryChunk: trajectoryChunkArbitrary,
  ComparisonResult: comparisonResultArbitrary,
  DeltaEntry: deltaEntryArbitrary,
  ComparisonDisclosure: comparisonDisclosureArbitrary,
  ComparisonLimitation: comparisonLimitationArbitrary,
  ComparisonProvenanceEntry: comparisonProvenanceEntryArbitrary,
  DemandTotalsEntry: demandTotalsEntryArbitrary,
  PlanningProposal: planningProposalArbitrary,
  PlanningCandidate: planningCandidateArbitraryStandalone,
  CreatePlanningRequest: createPlanningRequestArbitrary,
  EvaluationReport: evaluationReportWithExtrasArbitrary,
  EvaluationFinding: evaluationFindingArbitrary,
  EvaluationReportSummary: evaluationReportSummaryArbitrary,
  EvaluationReportList: evaluationReportListArbitrary,
  ProjectDeletionRecord: projectDeletionRecordArbitrary,
  CreateStudyAreaRequest: createStudyAreaRequestArbitrary,
  CreateScenarioRequest: createScenarioRequestArbitrary,
  CreateMembershipRequest: createMembershipRequestArbitrary,
  ApproveCandidateRequest: approveCandidateRequestArbitrary,
  FixtureBoundaryResponse: fixtureBoundaryResponseArbitrary,
  ZoneSetPointer: zoneSetPointerArbitrary,
  DemandPointerView: demandPointerViewArbitrary,
  PresignedArtifact: presignedArtifactArbitrary,
  PageQuery: pageQueryArbitrary,
  ZoneSetQuery: zoneSetQueryArbitrary,
  ConversionSettings: conversionSettingsArbitrary,
  IdMapping: idMappingArbitrary,
  FeatureIndex: featureIndexArbitrary,
  ProjectPage: projectPageArbitrary,
  AllowlistUserPage: allowlistUserPageArbitrary,
  // simulation-lifecycle gaps X-01, A-03, A-13 (DC-30). Appended last, for the same reason.
  RunInputManifest: runInputManifestArbitrary,
  CandidateIdMap: candidateIdMapArbitrary,
  UnroutableTrips: unroutableTripsArbitrary,
  RunnerFailureReport: runnerFailureReportArbitrary,
  RunResultsView: runResultsViewArbitrary,
  // scenario-comparison CR-03/CR-06 and 3d-playback A-01 (DC-31), appended last.
  CreateComparisonRequest: createComparisonRequestArbitrary,
  ComparisonSummary: comparisonSummaryArbitrary,
  ComparisonListResponse: comparisonListResponseArbitrary,
  EdgeMetricItem: edgeMetricItemArbitrary,
  EdgeMetrics: edgeMetricsArbitrary,
  // scenario-comparison G-08 and the AI request contracts (DC-33), appended last.
  RunPage: runPageArbitrary,
  ScenarioPage: scenarioPageArbitrary,
  CreateEvaluationRequest: createEvaluationRequestArbitrary,
  EvaluationRequestAccepted: evaluationRequestAcceptedArbitrary,
  EvaluationRequestView: evaluationRequestViewArbitrary,
  PlanningRequestAccepted: planningRequestAcceptedArbitrary,
  PlanningRequestView: planningRequestViewArbitrary,
  // 2d-editor G-03 (DC-36), appended last.
  CreateScenarioResponse: createScenarioResponseArbitrary,
  StudyAreaPage: studyAreaPageArbitrary,
  ZoneSetPage: zoneSetPageArbitrary,
  ZoneSetWithManifest: zoneSetWithManifestArbitrary,
  DemandRevisionPage: demandRevisionPageArbitrary,
  // contracts-network-geometry (DC-41), appended last.
  NetworkGeometry: networkGeometryArbitrary,
  // contracts-default-demand (DC-43), appended last.
  DefaultDemandInputs: defaultDemandInputsArbitrary,
  DefaultDemand: defaultDemandArbitrary,
  // 3d-sumo-scene Requirement 5 (DC-44), appended last.
  SignalStateChunk: signalStateChunkArbitrary,
  // sidewalk-geometry proposal C-1 (DC-46), appended last.
  SidewalksFeatureCollection: sidewalksFeatureCollectionArbitrary,
  // DC-48, appended last.
  TransitStopCatalogManifest: transitStopCatalogManifestArbitrary,
  TransitStopCatalogStops: transitStopCatalogStopsArbitrary,
  // AI Helper chat and memory (DC-49), appended last.
  HelperChatContext: helperChatContextArbitrary,
  HelperChatRequest: helperChatRequestArbitrary,
  HelperChatResponse: helperChatResponseArbitrary,
  HelperMemoryRecord: helperMemoryRecordArbitrary,
  HelperMemoryListRequest: helperMemoryListRequestArbitrary,
  HelperMemoryListResponse: helperMemoryListResponseArbitrary,
  HelperMemoryClearRequest: helperMemoryClearRequestArbitrary,
  HelperMemoryClearResponse: helperMemoryClearResponseArbitrary,
  HelperComputedChange: helperComputedChangeArbitrary,
  HelperReviewScenarioProposalAction: helperReviewScenarioProposalActionArbitrary,
  HelperProposeScenarioEditAction: helperProposeScenarioEditActionArbitrary,
  HelperAgentChatResponse: helperAgentChatResponseWithDelegationArbitrary,
  RejectCandidateRequest: rejectCandidateRequestArbitrary,
  CandidateDecision: candidateDecisionArbitrary,
  // Spín agent delegation and recommendations, appended last.
  HelperDelegateToPlanningAction: helperDelegateToPlanningActionArbitrary,
  HelperDelegateToEvaluationAction: helperDelegateToEvaluationActionArbitrary,
  HelperShowDelegationAction: helperShowDelegationActionArbitrary,
  HelperDelegation: helperDelegationArbitrary,
  RecommendationTarget: recommendationTargetArbitrary,
  RecommendationItem: recommendationItemArbitrary,
  Recommendation: recommendationArbitrary,
} as const satisfies Record<ContractName, fc.Arbitrary<unknown>>;

/** Escapes one reference token, matching the adapter: `~`→`~0`, then `/`→`~1`. */
function escapeToken(token: string): string {
  return token.replaceAll('~', '~0').replaceAll('/', '~1');
}

interface ObjectNode {
  /** The object value found at `pointer`. */
  readonly node: Doc;
  /** The RFC 6901 JSON Pointer of the node within the document. */
  readonly pointer: string;
}

/** True for a plain object (not an array, not null). */
function isPlainObject(value: unknown): value is Doc {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Collects every plain-object node in `value`, with its JSON Pointer. */
function collectObjectNodes(value: unknown, pointer: string, out: ObjectNode[]): void {
  if (isPlainObject(value)) {
    out.push({ node: value, pointer });
    for (const [key, child] of Object.entries(value)) {
      collectObjectNodes(child, `${pointer}/${escapeToken(key)}`, out);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((child, index) => {
      collectObjectNodes(child, `${pointer}/${String(index)}`, out);
    });
  }
}

/**
 * Sets the value at `pointer` to `next` in a structurally-cloned copy of `root`.
 * `pointer` is `''` for the root. Only object/array containers are traversed,
 * which is all the walker ever yields.
 */
function cloneWith(root: unknown, pointer: string, mutate: (node: Doc) => void): unknown {
  const clone: unknown = structuredClone(root);
  if (pointer === '') {
    mutate(clone as Doc);
    return clone;
  }
  const tokens = pointer.split('/').slice(1).map(unescapeToken);
  let cursor: unknown = clone;
  for (const token of tokens) {
    cursor = Array.isArray(cursor) ? cursor[Number(token)] : (cursor as Doc)[token];
  }
  mutate(cursor as Doc);
  return clone;
}

/** Inverse of `escapeToken`: `~1`→`/`, then `~0`→`~`. */
function unescapeToken(token: string): string {
  return token.replaceAll('~1', '/').replaceAll('~0', '~');
}

/**
 * An undeclared, Well_Formed_String property name for a node whose keys are
 * `existing`. The leading `$` is used by no contract property name, so the key
 * is always genuinely undeclared; the embedded `/` and `~` exercise pointer
 * escaping. The name is filtered against `existing` purely as a belt-and-braces
 * guard.
 */
function undeclaredKeyArbitrary(existing: readonly string[]): fc.Arbitrary<string> {
  const taken = new Set(existing);
  return fc
    .array(fc.constantFrom('a', 'b', '0', '/', '~', '-'), { minLength: 0, maxLength: 6 })
    .map((chars) => `$${chars.join('')}`)
    .filter((key) => !taken.has(key));
}

describe('Feature: data-contracts', () => {
  it('Property 1: Undeclared and missing fields are rejected at their path (TypeScript) (Validates: Requirements 1.3, 1.4, 6.5)', () => {
    for (const name of CONTRACT_NAMES) {
      const arbitrary = CONTRACT_ARBITRARIES[name];

      // --- Injecting an undeclared property is rejected at its pointer (1.3) ---
      fc.assert(
        fc.property(
          arbitrary
            // Only base documents the Contract already accepts: a few arbitraries
            // draw floating-point values whose content refinement (for example a
            // ComparisonResult delta/`deltaPercent` that `round6` pushes outside
            // the 1e-9 relative tolerance for a near-zero baseline) rejects the
            // base before any mutation. That is a generator artifact, not the
            // undeclared-property behavior Property 1 tests, so such a draw is
            // discarded here; the "every registered Contract" quantifier is
            // untouched — every name is still walked, and the compiler-checked
            // the `Record<ContractName, …>` annotation still proves full coverage.
            .filter((document) => parseContract(name, document).ok)
            .map((document) => {
              const nodes: ObjectNode[] = [];
              collectObjectNodes(document, '', nodes);
              return { document, nodes };
            })
            .filter(({ nodes }) => nodes.length > 0)
            .chain(({ document, nodes }) =>
              fc.integer({ min: 0, max: nodes.length - 1 }).chain((nodeIndex) => {
                const target = nodes[nodeIndex];
                if (target === undefined) throw new Error('node index out of range');
                return undeclaredKeyArbitrary(Object.keys(target.node)).map((key) => ({
                  document,
                  pointer: `${target.pointer}/${escapeToken(key)}`,
                  nodePointer: target.pointer,
                  key,
                }));
              }),
            ),
          ({ document, pointer, nodePointer, key }) => {
            // The base document the arbitrary produced is accepted.
            expect(parseContract(name, document).ok).toBe(true);

            const mutated = cloneWith(document, nodePointer, (node) => {
              node[key] = 'undeclared-value';
            });
            const result = parseContract(name, mutated);
            expect(result.ok).toBe(false);
            if (result.ok) return;
            // A single injected key adds exactly one defect: the undeclared
            // property at its own pointer.
            const atPointer = result.issues.fieldErrors.filter((fe) => fe.path === pointer);
            expect(atPointer).toHaveLength(1);
            expect(atPointer[0]?.code).toBe('UNDECLARED_PROPERTY');
          },
        ),
      );

      // `RejectCandidateRequest` (DC-55) is the empty object: it has no property to delete,
      // so the deletion property is vacuous and the generator below could never draw a key.
      if (name === 'RejectCandidateRequest') continue;
      // --- Deleting a required property is rejected at its pointer (1.4) ------
      // The document and the key to remove are drawn together in one chain.
      fc.assert(
        fc.property(
          arbitrary
            // Same refinement-neutral base selection as the injection case: a
            // base the Contract already rejects would carry an error at a path
            // unrelated to the deleted field, so `toContain(pointer)` could fire
            // spuriously. Discard such a draw; coverage over every registered
            // Contract is unchanged.
            .filter((document) => parseContract(name, document).ok)
            .map((document) => {
              const nodes: ObjectNode[] = [];
              collectObjectNodes(document, '', nodes);
              return {
                document,
                nodes: nodes.filter((n) => Object.keys(n.node).length > 0),
              };
            })
            .filter(({ nodes }) => nodes.length > 0)
            .chain(({ document, nodes }) =>
              fc.integer({ min: 0, max: nodes.length - 1 }).chain((nodeIndex) => {
                const target = nodes[nodeIndex];
                if (target === undefined) throw new Error('node index out of range');
                const keys = Object.keys(target.node);
                return fc.integer({ min: 0, max: keys.length - 1 }).map((keyIndex) => {
                  const key = keys[keyIndex];
                  if (key === undefined) throw new Error('key index out of range');
                  return {
                    document,
                    nodePointer: target.pointer,
                    pointer: `${target.pointer}/${escapeToken(key)}`,
                    key,
                  };
                });
              }),
            ),
          ({ document, nodePointer, pointer, key }) => {
            const mutated = cloneWith(document, nodePointer, (node) => {
              // `Reflect.deleteProperty` removes the key without the `delete`
              // operator, which the dynamic-delete lint rule forbids.
              Reflect.deleteProperty(node, key);
            });
            const result = parseContract(name, mutated);
            // Deleting an optional property keeps the document valid; the
            // property only claims a failure for a required field, and that
            // failure must name the deleted field's pointer.
            if (result.ok) return;
            const paths = result.issues.fieldErrors.map((fe) => fe.path);
            // DC-55 coupling: `origin` is optional, and removing `HELPER_CHAT` turns the
            // proposal into a planning-request proposal, which RF-14b rejects for its
            // missing `goal`, at `/goal`. The deleted key itself stays valid to omit.
            if (
              name === 'PlanningProposal' &&
              pointer === '/origin' &&
              (document as Doc)['origin'] === 'HELPER_CHAT'
            ) {
              expect(paths).toEqual(['/goal']);
              return;
            }
            expect(paths).toContain(pointer);
          },
        ),
      );
    }
    // Measured ~0.7 s alone, 4.0 s with root `pnpm test` plus web tests running
    // in parallel; the 5 s default left almost no headroom.
  }, 15_000);
});

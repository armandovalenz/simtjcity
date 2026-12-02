// TypeScript parity artifact generation step (Requirements 3.6, 17.6, 21.3,
// 22.5, 23.20, 23.21, 24.53, 25.8, 26.19; design "Parity artifacts"). Pure in
// the sense of `tools/`: it turns the registered Contracts and the package's
// pure functions into the contents of `fixtures/parity/ts/*.jsonl.gz` and never
// touches the file system. `tools/generate.ts` writes the returned files, after
// the bound fixtures and before the Pydantic models.
//
// Each artifact is a gzipped JSON Lines file: one JSON object per line, keys
// sorted at every depth, LF line endings. The Python parity tests (tasks
// 16.5–16.18, not in this task) read each file in their normal single-shot run
// and assert that the Python twin of the same function, or the Pydantic model
// of the same Contract, agrees with the recorded TypeScript output. Because the
// artifacts are committed and `check:generated` (task 16.3) regenerates them for
// a byte comparison, every value here is produced deterministically:
//
//   - finite corpora (`authorize` 440, `resolve-role` 32) enumerate their whole
//     domain in a fixed order;
//   - sampled corpora (`reference-checker`, `fingerprint`, `keys`,
//     `operation-merge`, `corpus-<Contract>`, `project-deletion-candidates`) use
//     `fc.sample` with a fixed per-artifact seed and a fixed count;
//   - `invalid-paths` walks the committed invalid fixtures in directory order.
//
// gzip is written with `mtime` 0 and a fixed compression level so the bytes do
// not depend on the clock or the zlib build. The generators live here (a tool,
// not a `*.test.ts` file), so repo-scaffold's WS-PBT check, which forbids
// per-test run-count and seed overrides, does not apply.

import { gzipSync, constants as zlibConstants } from 'node:zlib';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { authorize, type AuthzInput, type AuthzResult } from '../access/authorize.js';
import { PERMISSIONS } from '../access/permissions.js';
import { ROLES, type Role } from '../access/roles.js';
import { resolveRole } from '../access/roles.js';
import { checkPatchSetReferences, type ReferenceError } from '../network/reference-checker.js';
import type { NetworkIdIndex } from '../network/network-revision.js';
import type { Operation } from '../scenario/operations.js';
import type { PatchSet } from '../scenario/patch-set.js';
import { mergeCandidateOperations, operationTargetKey } from '../scenario/operation-target.js';
import { computeRunFingerprint, type RunFingerprintInputs } from '../run/fingerprint.js';
import {
  aiResultKey,
  evaluationReportKey,
  comparisonResultKey,
  demandBuildInputsKey,
  demandManifestKey,
  demandOdInputsKey,
  demandRoutesKey,
  demandTripsKey,
  demandVtypesKey,
  networkBoundaryKey,
  networkConversionSettingsKey,
  networkFeatureIndexKey,
  networkGeometryKey,
  networkIdIndexKey,
  networkIdMappingKey,
  networkManifestKey,
  networkNetXmlKey,
  networkRoadsKey,
  networkSidewalksKey,
  networkSourceOsmKey,
  projectDeletionRecordKey,
  projectItemsPartitionValue,
  runInputKey,
  runMetricsKey,
  runOutputKey,
  runResultManifestKey,
  runTrajectoryKey,
  signalStateChunkKey,
  scenarioInterventionsKey,
  scenarioManifestKey,
  zoneSetGeojsonKey,
  zoneSetManifestKey,
  zoneSetTazKey,
  type ProjectDeletionRecordDynamoKey,
} from '../storage/keys.js';
import { PROJECT_DELETION_RECORD_RETENTION_SECONDS } from '../constants/bounds.js';
import { ERROR_CODES, ERROR_CODE_TABLE } from '../errors/codes.js';
import { PROJECT_DELETION_STATUSES } from '../project/project-deletion.js';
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
} from '../testing/ai-arbitraries.js';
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
} from '../testing/helper-arbitraries.js';
import {
  helperDelegateToEvaluationActionArbitrary,
  helperDelegateToPlanningActionArbitrary,
  helperDelegationArbitrary,
  helperShowDelegationActionArbitrary,
  recommendationArbitrary,
  recommendationItemArbitrary,
  recommendationTargetArbitrary,
} from '../testing/recommendation-arbitraries.js';
import { parseContract, type ContractName } from '../validate.js';
import { CONTRACT_FIXTURES_DIR } from '../fixtures-path.js';
import { RECIPE_SUFFIX, recipeDocument } from './growth-rules.js';
import { sortKeysDeep, type JsonValue } from './json-schema.js';

/**
 * A generated binary artifact (a gzipped parity corpus). Kept distinct from the
 * text-only `GeneratedFile` so the schema and Python generators stay string-typed;
 * `generate.ts` writes both kinds.
 */
export interface BinaryFile {
  /** Path relative to the package root, `/`-separated. */
  readonly path: string;
  readonly content: Uint8Array;
}
import {
  comparisonResultArbitrary,
  createDemandBuildRequestArbitrary,
  createPlanningRequestArbitrary,
  createProjectRequestArbitrary,
  createRunRequestArbitrary,
  createScenarioVersionRequestArbitrary,
  createZoneSetRequestArbitrary,
  demandBuildArbitrary,
  demandOdInputsArbitrary,
  demandPointerArbitrary,
  demandRequestArbitrary,
  perClassCountsArbitrary,
  demandRevisionManifestArbitrary,
  demandSwitchRequestArbitrary,
  evaluationReportListArbitrary,
  networkIdIndexArbitrary,
  networkRevisionManifestArbitrary,
  patchSetArbitrary,
  planningProposalArbitrary,
  projectArbitrary,
  resultManifestWithChunksArbitrary,
  runArbitrary,
  runEventArbitrary,
  runMetricsArbitrary,
  scenarioArbitrary,
  scenarioVersionArbitrary,
  studyAreaArbitrary,
  trajectoryChunkArbitrary,
  zoneSetArbitrary,
  zoneSetManifestArbitrary,
  allowlistUserArbitrary,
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
} from '../testing/arbitraries.js';
import {
  candidateIdMapArbitrary,
  runInputManifestArbitrary,
  runResultsViewWithChunksArbitrary,
  runnerFailureReportArbitrary,
  unroutableTripsArbitrary,
} from '../testing/run-arbitraries.js';

/** Directory that holds the TS-written parity artifacts, relative to the package root. */
export const TS_PARITY_DIR = 'fixtures/parity/ts';

/** Number of sampled cases per sampled corpus (design "Parity artifacts"). */
const SAMPLE_COUNT = 200;

// A distinct, fixed seed per sampled artifact. Changing a seed changes the
// committed bytes, so the number is recorded here, never read from the clock.
const SEEDS = Object.freeze({
  referenceChecker: 0x5e_ed_00_01,
  fingerprint: 0x5e_ed_00_02,
  keys: 0x5e_ed_00_03,
  operationMerge: 0x5e_ed_00_04,
  projectDeletionCandidates: 0x5e_ed_00_05,
  corpus: 0x5e_ed_01_00,
});

// ---------------------------------------------------------------------------
// JSON Lines + gzip
// ---------------------------------------------------------------------------

/** One record serialized as a single line with keys sorted at every depth. */
function recordLine(value: JsonValue): string {
  return JSON.stringify(sortKeysDeep(value));
}

/**
 * A `.jsonl.gz` BinaryFile: the records joined by LF with a trailing LF, gzipped
 * with a header `mtime` of 0 and a fixed level so the bytes are reproducible.
 */
function jsonlGzFile(name: string, records: readonly JsonValue[]): BinaryFile {
  const text = records.map(recordLine).join('\n') + (records.length > 0 ? '\n' : '');
  // Node's gzipSync writes an mtime of 0 in the gzip header by default, so the
  // bytes do not depend on the clock. A fixed compression level keeps them
  // stable across runs for the byte-exact drift check.
  const content = gzipSync(Buffer.from(text, 'utf8'), {
    level: zlibConstants.Z_BEST_COMPRESSION,
  });
  return { path: `${TS_PARITY_DIR}/${name}.jsonl.gz`, content };
}

/** `unknown` from an arbitrary to the JSON value it serializes to. */
function asJson(value: unknown): JsonValue {
  return value as JsonValue;
}

/**
 * A string of `minLength`..`maxLength` characters drawn from `alphabet`. Built
 * from `fc.array` of single characters, matching the style used throughout
 * `src/testing/arbitraries.ts`, so this tool never calls `fc.string` (which the
 * DC-24 well-formedness guard scans for across `src`).
 */
function stringFromChars(
  alphabet: readonly string[],
  minLength: number,
  maxLength: number,
): fc.Arbitrary<string> {
  return fc
    .array(fc.constantFrom(...alphabet), { minLength, maxLength })
    .map((chars) => chars.join(''));
}

// ---------------------------------------------------------------------------
// authorize (exhaustive 440) and resolve-role (exhaustive 32)
// ---------------------------------------------------------------------------

const ROLE_OR_NULL: readonly (Role | null)[] = [...ROLES, null];
const BOOLS: readonly boolean[] = [true, false];

/**
 * Every `authorize` input, in a fixed nested order
 * (role × permission × isProjectMember × isRunCreator = 5 × 22 × 2 × 2 = 440),
 * paired with its result. Python reads `{ input, result }` and asserts its
 * `authorize` returns the same `result` (23.20).
 */
function authorizeRecords(): JsonValue[] {
  const records: JsonValue[] = [];
  for (const role of ROLE_OR_NULL) {
    for (const permission of PERMISSIONS) {
      for (const isProjectMember of BOOLS) {
        for (const isRunCreator of BOOLS) {
          const input: AuthzInput = { role, permission, isProjectMember, isRunCreator };
          const result: AuthzResult = authorize(input);
          records.push(asJson({ input, result }));
        }
      }
    }
  }
  return records;
}

/**
 * Every subset of the four Role group names plus one unrecognized name, in a
 * fixed order (2^5 = 32), paired with `resolveRole`'s result. The group list
 * keeps the subset's members in `ROLES` order followed by the extra name, so the
 * ordering is deterministic. Python reads `{ groups, result }` (23.21).
 */
function resolveRoleRecords(): JsonValue[] {
  const names: readonly string[] = [...ROLES, 'not-a-role'];
  const records: JsonValue[] = [];
  for (let mask = 0; mask < 1 << names.length; mask += 1) {
    const groups = names.filter((_name, index) => (mask & (1 << index)) !== 0);
    records.push(asJson({ groups, result: resolveRole(groups) }));
  }
  return records;
}

// ---------------------------------------------------------------------------
// reference-checker (sampled 200)
// ---------------------------------------------------------------------------

/** IDs an index names, per category; operations draw targets from this pool. */
interface IndexPool {
  networkRevisionId: string;
  edgeIds: string[];
  signals: { junctionId: string; phaseIds: string[] }[];
  transitStopIds: string[];
  transitRouteIds: string[];
}

const SUMO_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789_'.split('');
const LOWER_DIGIT = 'abcdefghijklmnopqrstuvwxyz0123456789'.split('');

const sumoIdArbitrary: fc.Arbitrary<string> = stringFromChars(SUMO_ALPHABET, 1, 6);
const refOpIdArbitrary: fc.Arbitrary<string> = stringFromChars(LOWER_DIGIT, 1, 10).map(
  (s) => `op-${s}`,
);
const netIdArbitrary: fc.Arbitrary<string> = stringFromChars(LOWER_DIGIT, 1, 10).map(
  (s) => `net-${s}`,
);

const indexPoolArbitrary: fc.Arbitrary<IndexPool> = fc.record({
  networkRevisionId: netIdArbitrary,
  edgeIds: fc.uniqueArray(sumoIdArbitrary, { minLength: 0, maxLength: 6 }),
  signals: fc.uniqueArray(
    fc.record({
      junctionId: sumoIdArbitrary,
      phaseIds: fc.uniqueArray(sumoIdArbitrary, { minLength: 0, maxLength: 4 }),
    }),
    { selector: (s) => s.junctionId, minLength: 0, maxLength: 5 },
  ),
  transitStopIds: fc.uniqueArray(sumoIdArbitrary, { minLength: 0, maxLength: 6 }),
  transitRouteIds: fc.uniqueArray(sumoIdArbitrary, { minLength: 0, maxLength: 5 }),
});

/** Draws from the pool about half the time (resolves), otherwise fresh (unresolved). */
function idMaybeFrom(pool: readonly string[]): fc.Arbitrary<string> {
  if (pool.length === 0) return sumoIdArbitrary;
  return fc.oneof(fc.constantFrom(...pool), sumoIdArbitrary);
}

function refOperationArbitrary(pool: IndexPool): fc.Arbitrary<Operation> {
  const junctionIds = pool.signals.map((s) => s.junctionId);
  const phaseIds = pool.signals.flatMap((s) => s.phaseIds);
  return fc.oneof(
    fc.record({
      opId: refOpIdArbitrary,
      type: fc.constant('REVERSE_DIRECTION' as const),
      edgeId: idMaybeFrom(pool.edgeIds),
    }),
    fc.record({
      opId: refOpIdArbitrary,
      type: fc.constant('SET_EDGE_DIRECTION' as const),
      edgeId: idMaybeFrom(pool.edgeIds),
      direction: fc.constantFrom(
        'ONE_WAY_FORWARD' as const,
        'ONE_WAY_REVERSE' as const,
        'TWO_WAY' as const,
      ),
    }),
    fc.record({
      opId: refOpIdArbitrary,
      type: fc.constant('SET_SIGNAL_PHASE' as const),
      junctionId: idMaybeFrom(junctionIds),
      phaseId: idMaybeFrom(phaseIds),
      durationSeconds: fc.integer({ min: 1, max: 300 }),
    }),
    fc.record({
      opId: refOpIdArbitrary,
      type: fc.constant('UPSERT_TRANSIT_ROUTE' as const),
      routeId: idMaybeFrom(pool.transitRouteIds),
      mode: fc.constant('BUS' as const),
      stopIds: fc.uniqueArray(idMaybeFrom(pool.transitStopIds), { minLength: 2, maxLength: 6 }),
      headwayMinutes: fc.integer({ min: 1, max: 120 }),
    }),
    fc.record({
      opId: refOpIdArbitrary,
      type: fc.constant('REMOVE_TRANSIT_ROUTE' as const),
      routeId: idMaybeFrom(pool.transitRouteIds),
    }),
  );
}

/** The Operation_Target_Key, used only to de-duplicate so the PatchSet is RF-02 valid. */
function refTargetKey(op: Operation): string {
  switch (op.type) {
    case 'REVERSE_DIRECTION':
    case 'SET_EDGE_DIRECTION':
      return `edge:${op.edgeId}`;
    case 'SET_SIGNAL_PHASE':
      return `signal:${op.junctionId}:${op.phaseId}`;
    case 'UPSERT_TRANSIT_ROUTE':
    case 'REMOVE_TRANSIT_ROUTE':
      return `route:${op.routeId}`;
    case 'ADD_TRAFFIC_SIGNAL':
    case 'REMOVE_TRAFFIC_SIGNAL':
      return `signalProgram:${op.junctionId}`;
  }
}

/** Keeps the first operation per opId and per target key, preserving order (RF-01, RF-02). */
function dedupeOperations(operations: readonly Operation[]): Operation[] {
  const seenOpIds = new Set<string>();
  const seenTargets = new Set<string>();
  const kept: Operation[] = [];
  for (const op of operations) {
    const key = refTargetKey(op);
    if (seenOpIds.has(op.opId) || seenTargets.has(key)) continue;
    seenOpIds.add(op.opId);
    seenTargets.add(key);
    kept.push(op);
  }
  return kept;
}

interface ReferenceCase {
  pool: IndexPool;
  operations: Operation[];
  baseNetworkRevisionId: string;
}

const referenceCaseArbitrary: fc.Arbitrary<ReferenceCase> = indexPoolArbitrary.chain((pool) =>
  fc
    .record({
      operations: fc.array(refOperationArbitrary(pool), { minLength: 0, maxLength: 8 }),
      // ~20% of cases target a different revision, exercising the mismatch branch (3.3).
      matchRevision: fc.oneof(
        { weight: 4, arbitrary: fc.constant(true) },
        { weight: 1, arbitrary: fc.constant(false) },
      ),
      otherNetId: netIdArbitrary,
    })
    .map(({ operations, matchRevision, otherNetId }) => {
      const dedupedOps = dedupeOperations(operations);
      const baseNetworkRevisionId = matchRevision
        ? pool.networkRevisionId
        : otherNetId === pool.networkRevisionId
          ? `${otherNetId}-x`
          : otherNetId;
      return { pool, operations: dedupedOps, baseNetworkRevisionId };
    }),
);

function buildIndex(pool: IndexPool): NetworkIdIndex {
  return {
    schemaVersion: '1.0.0',
    networkRevisionId: pool.networkRevisionId,
    edgeIds: pool.edgeIds,
    junctionIds: pool.signals.map((s) => s.junctionId),
    signalizedJunctionIds: pool.signals,
    transitStopIds: pool.transitStopIds,
    transitRouteIds: pool.transitRouteIds,
  };
}

/**
 * `{ patchSet, index, errors }` for 200 sampled cases. Python
 * `check_patch_set_references(patch_set, index)` must equal `errors` (3.6). Only
 * schema-valid pairs are recorded, so the artifact matches the checker's
 * precondition.
 */
function referenceCheckerRecords(): JsonValue[] {
  const cases = fc.sample(referenceCaseArbitrary, {
    seed: SEEDS.referenceChecker,
    numRuns: SAMPLE_COUNT,
  });
  const records: JsonValue[] = [];
  for (const { pool, operations, baseNetworkRevisionId } of cases) {
    const index = buildIndex(pool);
    const patchSet: PatchSet = { schemaVersion: '1.0.0', baseNetworkRevisionId, operations };
    if (!parseContract('NetworkIdIndex', index).ok) continue;
    if (!parseContract('PatchSet', patchSet).ok) continue;
    const errors: ReferenceError[] = checkPatchSetReferences(patchSet, index);
    records.push(asJson({ patchSet, index, errors }));
  }
  return records;
}

// ---------------------------------------------------------------------------
// fingerprint (sampled 200)
// ---------------------------------------------------------------------------

const hexArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...'0123456789abcdef'.split('')), { minLength: 64, maxLength: 64 })
  .map((chars) => `sha256:${chars.join('')}`);

const fingerprintInputsArbitrary: fc.Arbitrary<RunFingerprintInputs> = fc.record({
  networkRevisionId: stringFromChars(LOWER_DIGIT, 1, 12).map((s) => `net-${s}`),
  scenarioVersionId: fc
    .integer({ min: 1, max: 999_999 })
    .map((n) => `v${String(n).padStart(6, '0')}`),
  interventionsChecksum: hexArbitrary,
  demandRevisionId: stringFromChars(LOWER_DIGIT, 1, 12).map((s) => `demand-${s}`),
  sumoVersion: fc
    .tuple(
      fc.integer({ min: 1, max: 9 }),
      fc.integer({ min: 0, max: 30 }),
      fc.integer({ min: 0, max: 9 }),
    )
    .map(([a, b, c]) => `${String(a)}.${String(b)}.${String(c)}`),
  seed: fc.integer({ min: 0, max: 2_147_483_647 }),
  durationSeconds: fc.integer({ min: 60, max: 7_200 }),
  sumoConfigChecksum: hexArbitrary,
});

/**
 * `{ inputs, fingerprint }` for 200 sampled inputs. Python
 * `compute_run_fingerprint(inputs)` must equal `fingerprint` (21.3), which proves
 * the shared JCS + SHA-256 produce the same digest in both languages.
 */
function fingerprintRecords(): JsonValue[] {
  const inputs = fc.sample(fingerprintInputsArbitrary, {
    seed: SEEDS.fingerprint,
    numRuns: SAMPLE_COUNT,
  });
  return inputs.map((input) =>
    asJson({ inputs: input, fingerprint: computeRunFingerprint(input) }),
  );
}

// ---------------------------------------------------------------------------
// keys (sampled 200 spread across every builder)
// ---------------------------------------------------------------------------

const idArb = (prefix: string): fc.Arbitrary<string> =>
  stringFromChars(LOWER_DIGIT, 1, 12).map((s) => `${prefix}-${s}`);
const scenarioVersionIdArb: fc.Arbitrary<string> = fc
  .integer({ min: 1, max: 999_999 })
  .map((n) => `v${String(n).padStart(6, '0')}`);
const runInputNameArb: fc.Arbitrary<string> = stringFromChars(
  'abcdefghijklmnopqrstuvwxyz0123456789._-'.split(''),
  1,
  20,
).filter((s) => /^[a-z0-9][a-z0-9._-]{0,127}$/.test(s) && !s.includes('..'));
const chunkIndexArb: fc.Arbitrary<number> = fc.integer({ min: 1, max: 9_999 });

/** One `{ fn, args, key }` record builder: builds the args and calls the named builder. */
interface KeyBuilderSpec {
  readonly fn: string;
  readonly args: fc.Arbitrary<Record<string, unknown>>;
  readonly build: (args: Record<string, unknown>) => string | ProjectDeletionRecordDynamoKey;
}

const projectArgs = fc.record({ projectId: idArb('prj') });
const networkArgs = fc.record({
  projectId: idArb('prj'),
  areaId: idArb('area'),
  networkRevisionId: idArb('net'),
});
const scenarioVersionArgs = fc.record({
  projectId: idArb('prj'),
  scenarioId: idArb('scn'),
  scenarioVersionId: scenarioVersionIdArb,
});
const runArgs = fc.record({ projectId: idArb('prj'), runId: idArb('run') });
const zoneSetArgs = fc.record({
  projectId: idArb('prj'),
  areaId: idArb('area'),
  zoneSetRevisionId: idArb('zones'),
});

const KEY_BUILDERS: readonly KeyBuilderSpec[] = [
  { fn: 'networkBoundaryKey', args: networkArgs, build: (a) => networkBoundaryKey(a as never) },
  { fn: 'networkSourceOsmKey', args: networkArgs, build: (a) => networkSourceOsmKey(a as never) },
  { fn: 'networkRoadsKey', args: networkArgs, build: (a) => networkRoadsKey(a as never) },
  { fn: 'networkNetXmlKey', args: networkArgs, build: (a) => networkNetXmlKey(a as never) },
  { fn: 'networkManifestKey', args: networkArgs, build: (a) => networkManifestKey(a as never) },
  {
    fn: 'networkConversionSettingsKey',
    args: networkArgs,
    build: (a) => networkConversionSettingsKey(a as never),
  },
  { fn: 'networkIdMappingKey', args: networkArgs, build: (a) => networkIdMappingKey(a as never) },
  { fn: 'networkIdIndexKey', args: networkArgs, build: (a) => networkIdIndexKey(a as never) },
  {
    fn: 'networkFeatureIndexKey',
    args: networkArgs,
    build: (a) => networkFeatureIndexKey(a as never),
  },
  { fn: 'networkSidewalksKey', args: networkArgs, build: (a) => networkSidewalksKey(a as never) },
  { fn: 'networkGeometryKey', args: networkArgs, build: (a) => networkGeometryKey(a as never) },
  {
    fn: 'scenarioInterventionsKey',
    args: scenarioVersionArgs,
    build: (a) => scenarioInterventionsKey(a as never),
  },
  {
    fn: 'scenarioManifestKey',
    args: scenarioVersionArgs,
    build: (a) => scenarioManifestKey(a as never),
  },
  {
    fn: 'runInputKey',
    args: fc.record({ projectId: idArb('prj'), runId: idArb('run'), name: runInputNameArb }),
    build: (a) => runInputKey(a as never),
  },
  // The 'x' prefix keeps a generated name clear of the reserved output names.
  {
    fn: 'runOutputKey',
    args: fc.record({
      projectId: idArb('prj'),
      runId: idArb('run'),
      name: runInputNameArb.map((n) => `x${n}`.slice(0, 128)),
    }),
    build: (a) => runOutputKey(a as never),
  },
  { fn: 'runMetricsKey', args: runArgs, build: (a) => runMetricsKey(a as never) },
  { fn: 'runResultManifestKey', args: runArgs, build: (a) => runResultManifestKey(a as never) },
  {
    fn: 'runTrajectoryKey',
    args: fc.record({ projectId: idArb('prj'), runId: idArb('run'), chunkIndex: chunkIndexArb }),
    build: (a) => runTrajectoryKey(a as never),
  },
  {
    fn: 'signalStateChunkKey',
    args: fc.record({ projectId: idArb('prj'), runId: idArb('run'), chunkIndex: chunkIndexArb }),
    build: (a) => signalStateChunkKey(a as never),
  },
  {
    fn: 'aiResultKey',
    args: fc.record({ projectId: idArb('prj'), requestId: idArb('req') }),
    build: (a) => aiResultKey(a as never),
  },
  {
    fn: 'demandManifestKey',
    args: fc.record({ projectId: idArb('prj'), demandRevisionId: idArb('demand') }),
    build: (a) => demandManifestKey(a as never),
  },
  {
    fn: 'demandOdInputsKey',
    args: fc.record({ projectId: idArb('prj'), demandRevisionId: idArb('demand') }),
    build: (a) => demandOdInputsKey(a as never),
  },
  {
    fn: 'demandVtypesKey',
    args: fc.record({ projectId: idArb('prj'), demandRevisionId: idArb('demand') }),
    build: (a) => demandVtypesKey(a as never),
  },
  {
    fn: 'evaluationReportKey',
    args: fc.record({ projectId: idArb('prj'), reportId: idArb('rep') }),
    build: (a) => evaluationReportKey(a as never),
  },
  {
    fn: 'demandTripsKey',
    args: fc.record({ projectId: idArb('prj'), demandRevisionId: idArb('demand') }),
    build: (a) => demandTripsKey(a as never),
  },
  {
    fn: 'demandRoutesKey',
    args: fc.record({ projectId: idArb('prj'), demandRevisionId: idArb('demand') }),
    build: (a) => demandRoutesKey(a as never),
  },
  {
    fn: 'demandBuildInputsKey',
    args: fc.record({ projectId: idArb('prj'), demandBuildId: idArb('dbuild') }),
    build: (a) => demandBuildInputsKey(a as never),
  },
  { fn: 'zoneSetGeojsonKey', args: zoneSetArgs, build: (a) => zoneSetGeojsonKey(a as never) },
  { fn: 'zoneSetTazKey', args: zoneSetArgs, build: (a) => zoneSetTazKey(a as never) },
  { fn: 'zoneSetManifestKey', args: zoneSetArgs, build: (a) => zoneSetManifestKey(a as never) },
  {
    fn: 'comparisonResultKey',
    args: fc.record({ projectId: idArb('prj'), comparisonId: idArb('cmp') }),
    build: (a) => comparisonResultKey(a as never),
  },
  // The two DynamoDB key functions (DC-19): a string value and an { PK, SK } object.
  {
    fn: 'projectDeletionRecordKey',
    args: projectArgs,
    build: (a) => projectDeletionRecordKey(a as never),
  },
  {
    fn: 'projectItemsPartitionValue',
    args: projectArgs,
    build: (a) => projectItemsPartitionValue(a as never),
  },
];

/**
 * `{ fn, args, key }` for 200 cases spread evenly across every builder, so each
 * builder (including both DynamoDB key functions) appears. `key` is a string, or
 * the `{ PK, SK }` object for `projectDeletionRecordKey`. Python's identically
 * named builder must return the same `key` (22.5, 24.44, 26.16).
 */
function keyRecords(): JsonValue[] {
  // Spread the budget so every builder is covered, including both DynamoDB key
  // functions: a base count per builder plus the remainder across the first few,
  // totalling exactly SAMPLE_COUNT. Every builder gets at least `base` cases.
  const count = KEY_BUILDERS.length;
  const base = Math.floor(SAMPLE_COUNT / count);
  const remainder = SAMPLE_COUNT - base * count;
  const records: JsonValue[] = [];
  KEY_BUILDERS.forEach((spec, index) => {
    const numRuns = base + (index < remainder ? 1 : 0);
    const argsList = fc.sample(spec.args, { seed: SEEDS.keys + index, numRuns });
    for (const args of argsList) {
      records.push(asJson({ fn: spec.fn, args, key: spec.build(args) as JsonValue }));
    }
  });
  return records;
}

// ---------------------------------------------------------------------------
// operation-merge (sampled >= 200, about half replacing a source operation)
// ---------------------------------------------------------------------------

// A shared target pool so a source target and a candidate target collide often.
// Each builder makes an operation for one exact Operation_Target_Key; the opId is
// supplied by the caller so identity stays globally unique across the two lists.
type TargetBuilder = (opId: string) => fc.Arbitrary<Operation>;

const directionArb = fc.constantFrom(
  'ONE_WAY_FORWARD' as const,
  'ONE_WAY_REVERSE' as const,
  'TWO_WAY' as const,
);
const stopsArb = fc.uniqueArray(fc.constantFrom('s1', 's2', 's3', 's4'), {
  minLength: 2,
  maxLength: 4,
});

const TARGET_POOL: readonly TargetBuilder[] = [
  (opId) => fc.constant({ opId, type: 'REVERSE_DIRECTION', edgeId: 'e1' } as const),
  (opId) =>
    fc.record({
      opId: fc.constant(opId),
      type: fc.constant('SET_EDGE_DIRECTION' as const),
      edgeId: fc.constant('e2'),
      direction: directionArb,
    }),
  (opId) =>
    fc.record({
      opId: fc.constant(opId),
      type: fc.constant('SET_EDGE_DIRECTION' as const),
      edgeId: fc.constant('e3'),
      direction: directionArb,
    }),
  (opId) =>
    fc.record({
      opId: fc.constant(opId),
      type: fc.constant('SET_SIGNAL_PHASE' as const),
      junctionId: fc.constant('j1'),
      phaseId: fc.constant('p0'),
      durationSeconds: fc.integer({ min: 1, max: 300 }),
    }),
  (opId) =>
    fc.record({
      opId: fc.constant(opId),
      type: fc.constant('SET_SIGNAL_PHASE' as const),
      junctionId: fc.constant('j1'),
      phaseId: fc.constant('p1'),
      durationSeconds: fc.integer({ min: 1, max: 300 }),
    }),
  (opId) =>
    fc.record({
      opId: fc.constant(opId),
      type: fc.constant('SET_SIGNAL_PHASE' as const),
      junctionId: fc.constant('j2'),
      phaseId: fc.constant('p0'),
      durationSeconds: fc.integer({ min: 1, max: 300 }),
    }),
  (opId) =>
    stopsArb.map((stopIds): Operation => ({
      opId,
      type: 'UPSERT_TRANSIT_ROUTE',
      routeId: 'r1',
      mode: 'BUS',
      stopIds,
      headwayMinutes: 10,
    })),
  (opId) => fc.constant({ opId, type: 'REMOVE_TRANSIT_ROUTE', routeId: 'r2' } as const),
] as const;

/** A list drawn from a unique subset of the pool, so its target keys are distinct (RF-02). */
function operationListArbitrary(prefix: string): fc.Arbitrary<Operation[]> {
  const indices = Array.from({ length: TARGET_POOL.length }, (_unused, i) => i);
  return fc
    .uniqueArray(fc.constantFrom(...indices), { maxLength: TARGET_POOL.length })
    .chain((chosen): fc.Arbitrary<Operation[]> => {
      if (chosen.length === 0) return fc.constant([]);
      const builders = chosen.map((targetIndex, position) => {
        const build = TARGET_POOL[targetIndex];
        if (build === undefined) throw new Error('target index out of range');
        return build(`op-${prefix}${String(position)}`);
      });
      return fc.tuple(...builders);
    });
}

const mergePairArbitrary: fc.Arbitrary<{ source: Operation[]; candidate: Operation[] }> = fc.record(
  {
    source: operationListArbitrary('s'),
    candidate: operationListArbitrary('c'),
  },
);

/**
 * `{ source, candidate, sourceKeys, candidateKeys, merged }` for 200 sampled
 * pairs. Python `operation_target_key` must equal each key and
 * `merge_candidate_operations` must equal `merged` after `to_wire` (25.8).
 */
function operationMergeRecords(): JsonValue[] {
  const pairs = fc.sample(mergePairArbitrary, {
    seed: SEEDS.operationMerge,
    numRuns: SAMPLE_COUNT,
  });
  return pairs.map(({ source, candidate }) =>
    asJson({
      source,
      candidate,
      sourceKeys: source.map(operationTargetKey),
      candidateKeys: candidate.map(operationTargetKey),
      merged: mergeCandidateOperations(source, candidate),
    }),
  );
}

// ---------------------------------------------------------------------------
// corpus-<Contract> (sampled 200 valid documents per Contract)
// ---------------------------------------------------------------------------

/**
 * The valid-document arbitrary for every Contract that has one, keyed by its
 * registered name. The Python parity tests read `ts/corpus-<Contract>.jsonl.gz`
 * and assert the Pydantic model accepts each document and
 * `canonical(to_wire(parse))` equals `canonical(input)` (17.6, 24.53).
 */
const CORPUS_ARBITRARIES: Readonly<Partial<Record<ContractName, fc.Arbitrary<unknown>>>> = {
  Project: projectArbitrary,
  CreateProjectRequest: createProjectRequestArbitrary,
  StudyArea: studyAreaArbitrary,
  NetworkRevisionManifest: networkRevisionManifestArbitrary,
  NetworkIdIndex: networkIdIndexArbitrary,
  ZoneSet: zoneSetArbitrary,
  ZoneSetManifest: zoneSetManifestArbitrary,
  CreateZoneSetRequest: createZoneSetRequestArbitrary,
  CreateDemandBuildRequest: createDemandBuildRequestArbitrary,
  DemandRequest: demandRequestArbitrary,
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
  ResultManifest: resultManifestWithChunksArbitrary,
  RunMetrics: runMetricsArbitrary,
  RunEvent: runEventArbitrary,
  TrajectoryChunk: trajectoryChunkArbitrary,
  ComparisonResult: comparisonResultArbitrary,
  PlanningProposal: planningProposalArbitrary,
  CreatePlanningRequest: createPlanningRequestArbitrary,
  EvaluationReport: evaluationReportWithExtrasArbitrary,
  EvaluationReportList: evaluationReportListArbitrary,
  // DC-25 (geospatial-persistence). Appended last: the corpus seed is
  // `SEEDS.corpus + index`, so appending leaves every earlier corpus unchanged.
  AllowlistUser: allowlistUserArbitrary,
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
  // web-shell-auth gap G-1, appended last for the same reason.
  ProjectPage: projectPageArbitrary,
  AllowlistUserPage: allowlistUserPageArbitrary,
  // simulation-lifecycle gaps X-01, A-03, A-13 (DC-30). Appended last, for the same reason.
  RunInputManifest: runInputManifestArbitrary,
  CandidateIdMap: candidateIdMapArbitrary,
  UnroutableTrips: unroutableTripsArbitrary,
  RunnerFailureReport: runnerFailureReportArbitrary,
  RunResultsView: runResultsViewWithChunksArbitrary,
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
};

/** The registered Contract names that have a corpus arbitrary, in registration order. */
const CORPUS_CONTRACTS = Object.keys(CORPUS_ARBITRARIES) as ContractName[];

/**
 * One `corpus-<Contract>.jsonl.gz` per Contract: 200 valid documents from its
 * arbitrary with a per-Contract fixed seed. Every document is first checked with
 * `parseContract`, so the TS side records only documents its own schema accepts.
 */
function corpusFiles(): BinaryFile[] {
  return CORPUS_CONTRACTS.map((name, index) => {
    const arbitrary = CORPUS_ARBITRARIES[name];
    if (arbitrary === undefined) throw new Error(`no corpus arbitrary for ${name}`);
    const samples = fc.sample(arbitrary, { seed: SEEDS.corpus + index, numRuns: SAMPLE_COUNT });
    const records: JsonValue[] = [];
    for (const sample of samples) {
      if (!parseContract(name, sample).ok) continue;
      records.push(asJson(sample));
    }
    return jsonlGzFile(`corpus-${name}`, records);
  });
}

// ---------------------------------------------------------------------------
// invalid-paths (every invalid fixture)
// ---------------------------------------------------------------------------

const INVALID_DIR = join(CONTRACT_FIXTURES_DIR, 'invalid');
const EXPECTED_SUFFIX = '.expected.json';

/** `error-envelope` -> `ErrorEnvelope`, mirroring the fixture runner's rule. */
function toPascal(kebab: string): ContractName {
  return kebab
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('') as ContractName;
}

function subdirectories(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}
function jsonFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();
}
function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

/**
 * `{ fixture, code, paths }` for every committed invalid fixture, in directory
 * order (`<contract>/<case>`). A `bound-*.recipe.json` is materialized in memory
 * first (DC-23). Python asserts `parse_contract` returns the same top-level
 * `code` and the same path set for the same fixture (6.6).
 */
function invalidPathsRecords(): JsonValue[] {
  const records: JsonValue[] = [];
  for (const contractDir of subdirectories(INVALID_DIR)) {
    const name = toPascal(contractDir);
    for (const file of jsonFiles(join(INVALID_DIR, contractDir))) {
      if (file.endsWith(EXPECTED_SUFFIX)) continue;
      const raw = readJson(join(INVALID_DIR, contractDir, file));
      const doc = file.endsWith(RECIPE_SUFFIX)
        ? recipeDocument(raw, `invalid/${contractDir}/${file}`)
        : raw;
      const result = parseContract(name, doc);
      if (result.ok) {
        throw new Error(`invalid fixture ${contractDir}/${file} unexpectedly parsed`);
      }
      const caseName = file.endsWith(RECIPE_SUFFIX)
        ? file.slice(0, -RECIPE_SUFFIX.length)
        : file.slice(0, -'.json'.length);
      const paths = [...new Set(result.issues.fieldErrors.map((fe) => fe.path))].sort();
      records.push(
        asJson({ fixture: `${contractDir}/${caseName}`, code: result.issues.code, paths }),
      );
    }
  }
  return records;
}

// ---------------------------------------------------------------------------
// project-deletion-candidates (sampled 200 from the Property 49 generator)
// ---------------------------------------------------------------------------

/**
 * The Property 49 candidate generator: a status and an independent presence
 * pattern for every status-dependent field, plus the raw values RF-34 and RF-15
 * constrain, so acceptance turns only on the coupling. This reproduces the
 * document construction of `deletion-status-coupling.property.test.ts` so the
 * corpus exercises the same accept/reject boundary.
 */
const deletionCandidateArbitrary: fc.Arbitrary<Record<string, unknown>> = fc
  .record({
    status: fc.constantFrom(...PROJECT_DELETION_STATUSES),
    hasFinishedAt: fc.boolean(),
    hasObjectCount: fc.boolean(),
    hasItemCount: fc.boolean(),
    hasExpiresAt: fc.boolean(),
    hasFailure: fc.boolean(),
    startedMillis: fc.integer({
      min: Date.UTC(1970, 0, 2, 0, 0, 0),
      max: Date.UTC(3000, 0, 1, 0, 0, 0),
    }),
    elapsedMillis: fc.integer({ min: -5_000, max: 86_400_000 }),
    expiresAtCorrect: fc.boolean(),
    failureCode: fc.constantFrom(...ERROR_CODES),
    retryableCorrect: fc.boolean(),
  })
  .map((c) => {
    const UUID = '11111111-2222-3333-4444-555555555555';
    const finishedMillis = c.startedMillis + c.elapsedMillis;
    const doc: Record<string, unknown> = {
      schemaVersion: '1.0.0',
      projectId: 'prj-tijuana',
      status: c.status,
      requestedBy: UUID,
      startedAt: new Date(c.startedMillis).toISOString(),
      correlationId: UUID,
    };
    if (c.hasFinishedAt) doc['finishedAt'] = new Date(finishedMillis).toISOString();
    if (c.hasObjectCount) doc['deletedObjectCount'] = 7;
    if (c.hasItemCount) doc['deletedItemCount'] = 3;
    if (c.hasExpiresAt) {
      const correct =
        Math.floor(finishedMillis / 1_000) + PROJECT_DELETION_RECORD_RETENTION_SECONDS;
      doc['expiresAt'] = c.expiresAtCorrect ? correct : correct + 1;
    }
    if (c.hasFailure) {
      const tableRetryable = ERROR_CODE_TABLE[c.failureCode].retryable;
      doc['failure'] = {
        code: c.failureCode,
        retryable: c.retryableCorrect ? tableRetryable : !tableRetryable,
      };
    }
    return doc;
  });

/**
 * `{ candidate, accepted, code, paths }` for 200 sampled candidates. Python
 * `parse_contract('ProjectDeletionRecord', candidate)` must return the same
 * `accepted`, `code` and path set (26.19).
 */
function projectDeletionCandidateRecords(): JsonValue[] {
  const candidates = fc.sample(deletionCandidateArbitrary, {
    seed: SEEDS.projectDeletionCandidates,
    numRuns: SAMPLE_COUNT,
  });
  return candidates.map((candidate) => {
    const result = parseContract('ProjectDeletionRecord', candidate);
    if (result.ok) {
      return asJson({ candidate, accepted: true, code: null, paths: [] });
    }
    const paths = [...new Set(result.issues.fieldErrors.map((fe) => fe.path))].sort();
    return asJson({ candidate, accepted: false, code: result.issues.code, paths });
  });
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Every `fixtures/parity/ts/*.jsonl.gz` file (design "Parity artifacts"), in a
 * fixed order. Pure: it builds file contents only; `tools/generate.ts` writes
 * them after the bound fixtures and before the Pydantic models.
 */
export function generateTsParityArtifacts(): BinaryFile[] {
  return [
    jsonlGzFile('reference-checker', referenceCheckerRecords()),
    jsonlGzFile('fingerprint', fingerprintRecords()),
    jsonlGzFile('keys', keyRecords()),
    jsonlGzFile('authorize', authorizeRecords()),
    jsonlGzFile('resolve-role', resolveRoleRecords()),
    jsonlGzFile('operation-merge', operationMergeRecords()),
    ...corpusFiles(),
    jsonlGzFile('invalid-paths', invalidPathsRecords()),
    jsonlGzFile('project-deletion-candidates', projectDeletionCandidateRecords()),
  ];
}

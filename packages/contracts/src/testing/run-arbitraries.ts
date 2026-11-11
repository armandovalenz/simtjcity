// fast-check arbitraries for the simulation-lifecycle documents (gaps X-01, A-03, A-13).
// Kept apart from `arbitraries.ts` so the shared file is touched only for the existing
// Run, ResultManifest and CreateRunRequest additions.
import * as fc from 'fast-check';
import { ERROR_CODES } from '../errors/codes.js';
import { CURRENT_SCHEMA_VERSION } from '../primitives/schema-version.js';
import {
  CANDIDATE_CHANGE_KINDS,
  CANDIDATE_CHANGE_TYPES,
  RUN_INPUT_ARTIFACT_ROLES,
} from '../run/run-documents.js';
import { FAILURE_CATEGORIES } from '../run/lifecycle.js';
import {
  networkRevisionIdArbitrary,
  demandRevisionIdArbitrary,
  opIdArbitrary,
  projectIdArbitrary,
  resultManifestArbitrary,
  resultManifestWithChunksArbitrary,
  runArbitrary,
  runIdArbitrary,
  s3KeyArbitrary,
  scenarioIdArbitrary,
  sha256ChecksumArbitrary,
  sumoIdArbitrary,
  utcTimestampArbitrary,
  uuidArbitrary,
  versionIdArbitrary,
} from './arbitraries.js';

const MAX_CORPUS_ARRAY = 3;

/** A decimal fraction string in [0, 1] with up to six digits. */
const fractionStringArbitrary: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom('0', '1', '0.5', '0.05', '1.0', '0.000001'),
  fc.integer({ min: 1, max: 999_999 }).map((n) => `0.${String(n).padStart(6, '0')}`),
);

/** `RunInputManifest` documents: exactly one artifact per role, distinct S3 keys (RF-28). */
export const runInputManifestArbitrary = fc
  .record({
    schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.RunInputManifest),
    runId: runIdArbitrary,
    projectId: projectIdArbitrary,
    scenarioId: scenarioIdArbitrary,
    scenarioVersionId: versionIdArbitrary,
    networkRevisionId: networkRevisionIdArbitrary,
    demandRevisionId: demandRevisionIdArbitrary,
    interventionsChecksum: sha256ChecksumArbitrary,
    seed: fc.integer({ min: 0, max: 2_147_483_647 }),
    durationSeconds: fc.integer({ min: 60, max: 7_200 }),
    maxRuntimeSeconds: fc.integer({ min: 1, max: 86_400 }),
    maxUnroutableFraction: fractionStringArbitrary,
    telemetry: fc.boolean(),
    outputPrefix: s3KeyArbitrary,
    correlationId: uuidArbitrary,
    createdAt: utcTimestampArbitrary,
    checksums: fc.array(sha256ChecksumArbitrary, {
      minLength: RUN_INPUT_ARTIFACT_ROLES.length,
      maxLength: RUN_INPUT_ARTIFACT_ROLES.length,
    }),
  })
  .map(({ checksums, ...rest }) => ({
    ...rest,
    artifacts: RUN_INPUT_ARTIFACT_ROLES.map((role, i) => ({
      role,
      s3Key: `projects/${rest.projectId}/inputs/${role}-${String(i)}`,
      checksum: checksums[i] ?? `sha256:${'0'.repeat(64)}`,
    })),
  }));

/** `CandidateIdMap` documents. */
export const candidateIdMapArbitrary = fc.record({
  schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.CandidateIdMap),
  runId: runIdArbitrary,
  networkRevisionId: networkRevisionIdArbitrary,
  scenarioVersionId: versionIdArbitrary,
  changes: fc.array(
    fc.record({
      kind: fc.constantFrom(...CANDIDATE_CHANGE_KINDS),
      id: sumoIdArbitrary,
      change: fc.constantFrom(...CANDIDATE_CHANGE_TYPES),
      opIds: fc.array(opIdArbitrary, { minLength: 0, maxLength: MAX_CORPUS_ARRAY }),
    }),
    { maxLength: MAX_CORPUS_ARRAY },
  ),
});

/** `UnroutableTrips` documents. */
export const unroutableTripsArbitrary = fc.record({
  schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.UnroutableTrips),
  runId: runIdArbitrary,
  unroutableTripIds: fc.array(sumoIdArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
});

/** `RunnerFailureReport` documents. */
export const runnerFailureReportArbitrary = fc.record(
  {
    schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.RunnerFailureReport),
    runId: runIdArbitrary,
    exitCode: fc.constantFrom(2, 3, 4, 5, 6),
    category: fc.constantFrom(...FAILURE_CATEGORIES),
    code: fc.constantFrom(...ERROR_CODES),
    detailCode: fc.stringMatching(/^[A-Z][A-Z0-9_]{0,15}$/),
    message: fc.stringMatching(/^[a-z ]{0,32}$/),
    opId: opIdArbitrary,
    routeId: sumoIdArbitrary,
    ids: fc.array(sumoIdArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
    counts: fc
      .tuple(fc.integer({ min: 0, max: 1_000 }), fc.integer({ min: 0, max: 1_000 }))
      .map(([routedTrips, unroutableTrips]) => ({
        requestedTrips: routedTrips + unroutableTrips,
        routedTrips,
        unroutableTrips,
      })),
  },
  {
    requiredKeys: [
      'schemaVersion',
      'runId',
      'exitCode',
      'category',
      'code',
      'detailCode',
      'message',
    ],
  },
);

/** `RunResultsView` views: a run, a manifest and one URL per listed key. */
export const runResultsViewArbitrary = fc.record({
  run: runArbitrary,
  manifest: resultManifestArbitrary,
  urls: fc.array(
    fc.record({
      s3Key: s3KeyArbitrary,
      url: fc.stringMatching(/^[a-z0-9]{1,16}$/).map((path) => `https://example.test/${path}`),
      expiresAt: utcTimestampArbitrary,
    }),
    { maxLength: MAX_CORPUS_ARRAY },
  ),
});

/** `RunResultsView` whose manifest carries the DC-32 fields (corpus use; see
 * `resultManifestWithChunksArbitrary`). */
export const runResultsViewWithChunksArbitrary = fc.record({
  run: runArbitrary,
  manifest: resultManifestWithChunksArbitrary,
  urls: runResultsViewArbitrary.map((view) => view.urls),
});

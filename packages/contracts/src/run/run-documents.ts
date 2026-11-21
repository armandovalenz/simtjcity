// Run documents written and read by the simulation workflow (simulation-lifecycle gap
// X-01; DC-30): the input manifest the API writes for the runner, the three documents
// the runner writes (candidate ID map, unroutable trips, failure report) and the view the
// results route returns. The Run, ResultManifest and CreateRunRequest additions are in
// `run.ts`.
import { z } from 'zod';
import { boundedArray, boundedInt, boundedString } from '../primitives/bounded.js';
import { Sha256ChecksumSchema } from '../primitives/checksum.js';
import { ID_SCHEMAS, SumoIdSchema, UuidSchema, VersionIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { ErrorCodeSchema } from '../errors/envelope.js';
import { PresignedArtifactSchema } from '../api/views.js';
import { RoutabilityCountsSchema } from '../demand/demand-builds.js';
import { FailureCategorySchema, ResultManifestSchema, RunSchema } from './run.js';

// ---------------------------------------------------------------------------
// RunInputManifest (`inputs/run-input.json`)
// ---------------------------------------------------------------------------

/** The seven artifact roles of a run input manifest, each present exactly once (RF-28). */
export const RUN_INPUT_ARTIFACT_ROLES = [
  'network',
  'networkManifest',
  'roads',
  'patchSet',
  'demandManifest',
  'vtypes',
  'routes',
] as const;
export type RunInputArtifactRole = (typeof RUN_INPUT_ARTIFACT_ROLES)[number];
export const RunInputArtifactRoleSchema = z.enum(RUN_INPUT_ARTIFACT_ROLES);

/** One input the runner fetches and verifies by SHA-256 before it uses it. */
export const RunInputArtifactSchema = z.strictObject({
  role: RunInputArtifactRoleSchema,
  s3Key: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
  checksum: Sha256ChecksumSchema,
});
export type RunInputArtifact = z.infer<typeof RunInputArtifactSchema>;

/**
 * `maxUnroutableFraction`: a decimal string in [0, 1] with at most six fraction digits.
 * A string, so the TypeScript and Python sides compare it exactly (`Fraction`).
 */
export const MAX_UNROUTABLE_FRACTION_PATTERN = /^(0(\.[0-9]{1,6})?|1(\.0{1,6})?)$/;

const RunInputManifestBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('RunInputManifest'),
  runId: ID_SCHEMAS.run,
  projectId: ID_SCHEMAS.prj,
  scenarioId: ID_SCHEMAS.scn,
  scenarioVersionId: VersionIdSchema,
  networkRevisionId: ID_SCHEMAS.net,
  demandRevisionId: ID_SCHEMAS.demand,
  interventionsChecksum: Sha256ChecksumSchema,
  seed: boundedInt(0, 'MAX_SEED'),
  durationSeconds: boundedInt('MIN_RUN_DURATION_SECONDS', 'MAX_RUN_DURATION_SECONDS'),
  maxRuntimeSeconds: boundedInt(1, 'MAX_RUN_RUNTIME_SECONDS'),
  maxUnroutableFraction: boundedString('MAX_VERSION_STRING_LENGTH', {
    min: 1,
    pattern: MAX_UNROUTABLE_FRACTION_PATTERN,
  }),
  telemetry: z.boolean(),
  outputPrefix: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
  correlationId: UuidSchema,
  createdAt: UtcTimestampSchema,
  artifacts: boundedArray(RunInputArtifactSchema, 'MAX_ARTIFACTS'),
});

/**
 * RF-28 on `RunInputManifest`, in field order: `artifacts` holds each role exactly once
 * (`INVARIANT_VIOLATED` at `/artifacts`, one issue per role not present exactly once), and
 * `artifacts[].s3Key` is unique (`DUPLICATE` at `/artifacts/{k}/s3Key` of each repeat).
 */
export const RunInputManifestSchema = RunInputManifestBaseSchema.superRefine((value, ctx) => {
  for (const role of RUN_INPUT_ARTIFACT_ROLES) {
    if (value.artifacts.filter((artifact) => artifact.role === role).length !== 1) {
      addRefinementIssue(
        ctx,
        ['artifacts'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The manifest must have exactly one artifact per role.',
      );
    }
  }
  const seen = new Set<string>();
  value.artifacts.forEach((artifact, index) => {
    if (seen.has(artifact.s3Key)) {
      addRefinementIssue(
        ctx,
        ['artifacts', index, 's3Key'],
        { fieldCode: 'DUPLICATE' },
        'Each artifact must have a distinct S3 key.',
      );
    } else {
      seen.add(artifact.s3Key);
    }
  });
});
export type RunInputManifest = z.infer<typeof RunInputManifestSchema>;

// ---------------------------------------------------------------------------
// CandidateIdMap (`outputs/candidate-id-map.json`)
// ---------------------------------------------------------------------------

export const CANDIDATE_CHANGE_KINDS = ['EDGE', 'JUNCTION', 'TLS_PROGRAM', 'ROUTE', 'STOP'] as const;
export const CandidateChangeKindSchema = z.enum(CANDIDATE_CHANGE_KINDS);

export const CANDIDATE_CHANGE_TYPES = [
  'REMOVED',
  'ADDED',
  'REVERSED',
  'REGENERATED',
  'PROGRAM_ADDED',
  'ROUTE_ADDED',
  'ROUTE_REPLACED',
  'ROUTE_REMOVED',
] as const;
export const CandidateChangeTypeSchema = z.enum(CANDIDATE_CHANGE_TYPES);

/** One changed or generated ID, with the operations that caused it. */
export const CandidateIdChangeSchema = z.strictObject({
  kind: CandidateChangeKindSchema,
  id: SumoIdSchema,
  change: CandidateChangeTypeSchema,
  opIds: boundedArray(ID_SCHEMAS.op, 'MAX_OPERATIONS_PER_PATCH_SET'),
});
export type CandidateIdChange = z.infer<typeof CandidateIdChangeSchema>;

/** Written for every run; `changes` is empty when the patch set changes nothing. */
export const CandidateIdMapSchema = z.strictObject({
  schemaVersion: schemaVersionField('CandidateIdMap'),
  runId: ID_SCHEMAS.run,
  networkRevisionId: ID_SCHEMAS.net,
  scenarioVersionId: VersionIdSchema,
  changes: boundedArray(CandidateIdChangeSchema, 'MAX_INDEX_EDGES'),
});
export type CandidateIdMap = z.infer<typeof CandidateIdMapSchema>;

// ---------------------------------------------------------------------------
// UnroutableTrips (`outputs/unroutable-trips.json`)
// ---------------------------------------------------------------------------

/** The IDs of the demand trips the candidate network could not route, sorted. */
export const UnroutableTripsSchema = z.strictObject({
  schemaVersion: schemaVersionField('UnroutableTrips'),
  runId: ID_SCHEMAS.run,
  unroutableTripIds: boundedArray(SumoIdSchema, 'MAX_TRIP_COUNT'),
});
export type UnroutableTrips = z.infer<typeof UnroutableTripsSchema>;

// ---------------------------------------------------------------------------
// RunnerFailureReport (`outputs/runner-failure.json`)
// ---------------------------------------------------------------------------

/** The runner exit codes that carry a report: 2 to 6 (6 is an upload failure). */
export const RunnerExitCodeSchema = boundedInt(2, 'MAX_RUNNER_EXIT_CODE');

export const DETAIL_CODE_PATTERN = /^[A-Z][A-Z0-9_]*$/;

export const RunnerFailureReportSchema = z.strictObject({
  schemaVersion: schemaVersionField('RunnerFailureReport'),
  runId: ID_SCHEMAS.run,
  exitCode: RunnerExitCodeSchema,
  category: FailureCategorySchema,
  code: ErrorCodeSchema,
  detailCode: boundedString('MAX_CODE_LENGTH', { min: 1, pattern: DETAIL_CODE_PATTERN }),
  message: boundedString('MAX_MESSAGE_LENGTH'),
  opId: ID_SCHEMAS.op.optional(),
  routeId: SumoIdSchema.optional(),
  ids: boundedArray(SumoIdSchema, 'MAX_REASON_IDS').optional(),
  counts: RoutabilityCountsSchema.optional(),
});
export type RunnerFailureReport = z.infer<typeof RunnerFailureReportSchema>;

// ---------------------------------------------------------------------------
// RunResultsView (`GET /runs/{runId}/results`)
// ---------------------------------------------------------------------------

/** One presigned download: the manifest-listed S3 key, its URL and its expiry. */
export const RunResultUrlSchema = z.strictObject({
  s3Key: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
  url: PresignedArtifactSchema.shape.url,
  expiresAt: UtcTimestampSchema,
});
export type RunResultUrl = z.infer<typeof RunResultUrlSchema>;

export const RunResultsViewSchema = z.strictObject({
  run: RunSchema,
  manifest: ResultManifestSchema,
  /**
   * The metrics key, each trajectory key, each signal state key and, when listed, the edge metrics key
   * (X-02, DC-32, DC-44).
   */
  urls: boundedArray(RunResultUrlSchema, 'MAX_RESULT_URLS'),
});
export type RunResultsView = z.infer<typeof RunResultsViewSchema>;

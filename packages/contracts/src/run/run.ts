// Run record, run creation request, result manifest and run metrics
// (Requirements 1.1, 1.8, 10.1–10.11; design "Run, results, events,
// trajectories", DC-7, RF-07, RF-08). These shapes make a false success
// unrepresentable: a SUCCEEDED run must carry its manifest key and fingerprint,
// a FAILED run must carry a failure, and a SUCCEEDED manifest must carry a
// metrics key, trajectory keys and a checksum for each (10.3, 10.4, 10.8).
//
// Refinements:
// - RF-07 (10.3, 10.4): on `Run` — SUCCEEDED requires `resultManifestS3Key` and
//   `runFingerprint`; `failure` is present exactly when `status` is FAILED.
//   Reported at `/resultManifestS3Key`, `/runFingerprint`, `/failure`.
// - RF-08 (10.8, 10.10): on `ResultManifest` — SUCCEEDED requires `metricsKey`,
//   at least one `trajectoryKeys`, and one `artifactChecksums` entry for the
//   metrics key and for each trajectory key; `labels` contains both SIMULATED
//   and SYNTHETIC_DEMAND; `trajectoryKeys` is unique. Reported at `/metricsKey`,
//   `/trajectoryKeys`, `/artifactChecksums`, `/labels`.
// - X-01 (DC-32): optional `trajectoryChunks`, one time range per trajectory key, ordered,
//   non-overlapping and within `durationSeconds`; optional `edgeMetricsKey` (X-02), which
//   a SUCCEEDED manifest must checksum.

import { z } from 'zod';
import {
  MAX_RUN_DURATION_SECONDS,
  MAX_S3_KEY_LENGTH,
  MAX_SIM_TIME_SECONDS,
  MIN_RUN_DURATION_SECONDS,
} from '../constants/bounds.js';
import { DATA_LABELS, SIMULATED, SYNTHETIC_DEMAND } from '../constants/labels.js';
import { D02_METRICS } from '../constants/metrics.js';
import { boundedArray, boundedInt, boundedNumber, boundedString } from '../primitives/bounded.js';
import { Sha256ChecksumSchema } from '../primitives/checksum.js';
import {
  ID_SCHEMAS,
  IdempotencyKeySchema,
  UuidSchema,
  VersionIdSchema,
} from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { ErrorCodeSchema } from '../errors/envelope.js';
import { FAILURE_CATEGORIES, RUN_STATUSES } from './lifecycle.js';
import {
  RunMeasurementsSchema,
  RunRoutabilitySchema,
  StageTimingsSchema,
  VehicleCountsSchema,
  refineRunRoutability,
} from './run-routability.js';

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

/** The run `status` enum (10.2). */
export const RunStatusSchema = z.enum(RUN_STATUSES);

/** The run failure `category` enum (10.5). */
export const FailureCategorySchema = z.enum(FAILURE_CATEGORIES);

/** A data label: `SIMULATED` or `SYNTHETIC_DEMAND` (10.10). */
export const DataLabelSchema = z.enum(DATA_LABELS);

/**
 * `sumoVersion` form `^[0-9]+\.[0-9]+\.[0-9]+`, so a placeholder such as
 * `RECORD_ACTUAL_VERSION` fails the pattern (10.9). Portable regex; a prefix
 * match, so `1.20.0+build` is accepted.
 */
const SUMO_VERSION_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+/;

export const SumoVersionSchema = boundedString('MAX_VERSION_STRING_LENGTH', {
  min: 1,
  pattern: SUMO_VERSION_PATTERN,
});

/**
 * The `Run.failure` object (10.5): a failure `category`, an `ErrorEnvelope`
 * code and a bounded message. It carries no `retryable` (RF-15 note), so only
 * the code enum applies. Strict, so any other key is rejected.
 */
export const RunFailureSchema = z.strictObject({
  category: FailureCategorySchema,
  code: ErrorCodeSchema,
  message: boundedString('MAX_MESSAGE_LENGTH'),
});

export type RunFailure = z.infer<typeof RunFailureSchema>;

// ---------------------------------------------------------------------------
// Run (10.1–10.6)
// ---------------------------------------------------------------------------

const RunBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('Run'),
  runId: ID_SCHEMAS.run,
  projectId: ID_SCHEMAS.prj,
  scenarioId: ID_SCHEMAS.scn,
  scenarioVersionId: VersionIdSchema,
  networkRevisionId: ID_SCHEMAS.net,
  demandRevisionId: ID_SCHEMAS.demand,
  seed: boundedInt(0, 'MAX_SEED'),
  durationSeconds: boundedInt('MIN_RUN_DURATION_SECONDS', 'MAX_RUN_DURATION_SECONDS'),
  status: RunStatusSchema,
  idempotencyKey: IdempotencyKeySchema,
  correlationId: UuidSchema,
  /** Cognito `sub` of the creator (DC-7): `authorize()` needs `isRunCreator` on `run.cancel`. */
  createdBy: UuidSchema,
  createdAt: UtcTimestampSchema,
  updatedAt: UtcTimestampSchema,
  executionArn: boundedString('MAX_ARN_LENGTH', { min: 1 }).optional(),
  ecsTaskArn: boundedString('MAX_ARN_LENGTH', { min: 1 }).optional(),
  resultManifestS3Key: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }).optional(),
  runFingerprint: Sha256ChecksumSchema.optional(),
  failure: RunFailureSchema.optional(),
  /** Wall-clock, queue and estimated cost, recorded at the terminal write (A-03, 17.1). */
  measurements: RunMeasurementsSchema.optional(),
  /** SHA-256 of `manifest.json`, set by the runner after the manifest upload (SL-9). */
  resultManifestChecksum: Sha256ChecksumSchema.optional(),
  /** Set when a cancel was requested, so the reconciler can tell CANCELLED from FAILED (A-03). */
  cancelRequestedAt: UtcTimestampSchema.optional(),
});

/**
 * RF-07 (10.3, 10.4), checks in field order so the first defect a reader sees is
 * the earliest field:
 *
 * - SUCCEEDED requires `resultManifestS3Key` (INVARIANT_VIOLATED at
 *   `/resultManifestS3Key`) and `runFingerprint` (at `/runFingerprint`);
 * - `failure` is present exactly when `status` is FAILED (at `/failure`).
 *
 * A non-SUCCEEDED run may carry neither manifest key nor fingerprint, and both
 * are optional in the base shape, so only the SUCCEEDED coupling is checked here.
 */
export const RunSchema = RunBaseSchema.superRefine((value, ctx) => {
  if (value.status === 'SUCCEEDED') {
    if (value.resultManifestS3Key === undefined) {
      addRefinementIssue(
        ctx,
        ['resultManifestS3Key'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A succeeded run must have a result manifest key.',
      );
    }
    if (value.runFingerprint === undefined) {
      addRefinementIssue(
        ctx,
        ['runFingerprint'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A succeeded run must have a run fingerprint.',
      );
    }
  }
  if ((value.status === 'FAILED') !== (value.failure !== undefined)) {
    addRefinementIssue(
      ctx,
      ['failure'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A failure is present exactly when the run failed.',
    );
  }
});

export type Run = z.infer<typeof RunSchema>;

/**
 * `CreateRunRequest` (1.8; `simulation-lifecycle` Requirement 1 criterion 1):
 * the body of `POST …/runs`. It holds the scenario version to run and the
 * optional `seed` and `durationSeconds`; the server sets `runId`, `status`,
 * `idempotencyKey`, `createdBy` and every other field, so the strict object
 * rejects them as undeclared properties (1.8).
 */
export const CreateRunRequestSchema = z.strictObject({
  projectId: ID_SCHEMAS.prj,
  scenarioId: ID_SCHEMAS.scn,
  scenarioVersionId: VersionIdSchema,
  seed: boundedInt(0, 'MAX_SEED').optional(),
  durationSeconds: boundedInt('MIN_RUN_DURATION_SECONDS', 'MAX_RUN_DURATION_SECONDS').optional(),
  /** Opt in to bounded telemetry samples during the run (X-01); absent means off. */
  telemetry: z.boolean().optional(),
});

export type CreateRunRequest = z.infer<typeof CreateRunRequestSchema>;

// ---------------------------------------------------------------------------
// ResultManifest (10.7, 10.8, 10.9, 10.10)
// ---------------------------------------------------------------------------

/** A finished run's three terminal states (10.7). */
export const RESULT_MANIFEST_STATUSES = ['SUCCEEDED', 'FAILED', 'CANCELLED'] as const;

export const ResultManifestStatusSchema = z.enum(RESULT_MANIFEST_STATUSES);

/** One `artifactChecksums` entry: an S3 key and its SHA-256 checksum. */
export const ArtifactChecksumEntrySchema = z.strictObject({
  s3Key: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
  checksum: Sha256ChecksumSchema,
});

export type ArtifactChecksumEntry = z.infer<typeof ArtifactChecksumEntrySchema>;

/**
 * One `trajectoryChunks` entry (3d-playback X-01; DC-32): the simulation-time window
 * of one trajectory chunk, so playback fetches only the window it needs. The entry at
 * position `k` describes `trajectoryKeys[k]`; its `chunkIndex` is `k + 1` (the index
 * `runTrajectoryKey` embeds in the key). The values equal the chunk's own
 * `startSimTimeSeconds` and `endSimTimeSeconds`.
 */
export const TrajectoryChunkRangeSchema = z
  .strictObject({
    chunkIndex: boundedInt(1, 'MAX_TRAJECTORY_CHUNK_INDEX'),
    startSimTimeSeconds: boundedNumber(0, 'MAX_SIM_TIME_SECONDS'),
    endSimTimeSeconds: boundedNumber(0, 'MAX_SIM_TIME_SECONDS'),
  })
  .meta({ title: 'TrajectoryChunkRange' }); // distinct from the TrajectoryChunk document in the generated models
export type TrajectoryChunkRange = z.infer<typeof TrajectoryChunkRangeSchema>;
/** True when a sim-time value is within its own bound, so a refinement reading it stays
 * silent when the base bound already reported it (R-01). */
function chunkTimeInRange(n: number): boolean {
  return Number.isFinite(n) && n >= 0 && n <= MAX_SIM_TIME_SECONDS;
}
/**
 * One `signalStateChunks` entry (DC-44): the simulation-time window of one signal-state chunk.
 * The entry at position `k` describes `signalStateKeys[k]`; its `chunkIndex` is `k + 1`. The values
 * equal the chunk's own `startSeconds` and `endSeconds`.
 */
export const SignalStateChunkRangeSchema = z
  .strictObject({
    chunkIndex: boundedInt(1, 'MAX_SIGNAL_STATE_KEYS'),
    startSeconds: boundedNumber(0, 'MAX_SIM_TIME_SECONDS'),
    endSeconds: boundedNumber(0, 'MAX_SIM_TIME_SECONDS'),
  })
  .meta({ title: 'SignalStateChunkRange' }); // distinct from the SignalStateChunk document
export type SignalStateChunkRange = z.infer<typeof SignalStateChunkRangeSchema>;
/**
 * Counts of what the run's inputs contained, written by the Runner (DC-44): transit routes applied
 * and signalized junctions, so the replay can say "no transit lines" without re-reading the inputs.
 */
export const InputSummarySchema = z
  .strictObject({
    transitRouteCount: boundedInt(0, 'MAX_OPERATIONS_PER_PATCH_SET'),
    signalizedJunctionCount: boundedInt(0, 'MAX_NETWORK_GEOMETRY_JUNCTIONS'),
  })
  .meta({ title: 'InputSummary' });
export type InputSummary = z.infer<typeof InputSummarySchema>;
const ResultManifestBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('ResultManifest'),
  runId: ID_SCHEMAS.run,
  status: ResultManifestStatusSchema,
  sumoVersion: SumoVersionSchema,
  scenarioVersionId: VersionIdSchema,
  networkRevisionId: ID_SCHEMAS.net,
  demandRevisionId: ID_SCHEMAS.demand,
  seed: boundedInt(0, 'MAX_SEED'),
  durationSeconds: boundedInt('MIN_RUN_DURATION_SECONDS', 'MAX_RUN_DURATION_SECONDS'),
  runFingerprint: Sha256ChecksumSchema,
  correlationId: UuidSchema,
  /** The two DataLabels; RF-08 requires both and uniqueness, capped at MAX_DATA_LABELS. */
  labels: boundedArray(DataLabelSchema, 'MAX_DATA_LABELS'),
  metricsKey: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }).optional(),
  trajectoryKeys: boundedArray(
    boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
    'MAX_TRAJECTORY_KEYS',
  ),
  /**
   * Time window of each chunk, aligned by position with `trajectoryKeys` (X-01, DC-32).
   * Optional so a manifest written before it existed still parses.
   */
  trajectoryChunks: boundedArray(TrajectoryChunkRangeSchema, 'MAX_TRAJECTORY_KEYS').optional(),
  /**
   * Keys of the signal-state chunks, in chunk order (DC-44). Optional: absent means signal states
   * were not recorded for this run; present and empty means they were exported and the network has
   * no signalized junction.
   */
  signalStateKeys: boundedArray(
    boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
    'MAX_SIGNAL_STATE_KEYS',
  ).optional(),
  /** Time window of each signal-state chunk, aligned by position with `signalStateKeys` (DC-44). */
  signalStateChunks: boundedArray(SignalStateChunkRangeSchema, 'MAX_SIGNAL_STATE_KEYS').optional(),
  /** What the run's inputs contained (DC-44). Optional so a manifest written before it still parses. */
  inputSummary: InputSummarySchema.optional(),
  artifactChecksums: boundedArray(ArtifactChecksumEntrySchema, 'MAX_ARTIFACT_CHECKSUMS'),
  /** SHA-256 of the `.sumocfg`, which covers every simulated input (A-03, 10.3). */
  sumoConfigChecksum: Sha256ChecksumSchema,
  /** Routable and unroutable trips per Vehicle_Class (A-13); no `bus` key. */
  routability: RunRoutabilitySchema,
  /** From `stats.xml` `teleports/@total`. */
  teleportCount: boundedInt(0, 'MAX_TRIP_COUNT'),
  vehicleCounts: VehicleCountsSchema,
  stageTimings: StageTimingsSchema,
  /** Key of `candidate-id-map.json`, written for every run. */
  candidateIdMapKey: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
  /** Key of `unroutable-trips.json`, present when any trip was unroutable. */
  unroutableTripsKey: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }).optional(),
  /**
   * Key of the `EdgeMetrics` document under the run's `outputs/` prefix, written from
   * SUMO `edgeData` output (X-02, DC-32). Optional; when present on a SUCCEEDED
   * manifest it is covered by `artifactChecksums`.
   */
  edgeMetricsKey: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }).optional(),
});

/**
 * RF-08 (10.8, 10.10) on `ResultManifest`, in field order:
 *
 * - `labels` contains both SIMULATED and SYNTHETIC_DEMAND (INVARIANT_VIOLATED at
 *   `/labels`), so no major-1 manifest can omit a truthfulness label;
 * - `trajectoryKeys` has no duplicate (DUPLICATE at the second occurrence);
 * - when `status` is SUCCEEDED: `metricsKey` is present (at `/metricsKey`),
 *   `trajectoryKeys` is non-empty (TOO_FEW_ITEMS at `/trajectoryKeys`), and
 *   `artifactChecksums` has one entry whose `s3Key` equals the metrics key and
 *   one for each trajectory key (INVARIANT_VIOLATED at `/artifactChecksums`).
 *
 * - the `routability` counts balance, as RF-25 states for the demand manifest.
 *
 * The SUCCEEDED checks run only when the required keys are present, so a missing
 * `metricsKey` is one issue, not two.
 */
type ManifestBase = z.infer<typeof ResultManifestBaseSchema>;
/**
 * X-01 refinement on `trajectoryChunks` (DC-32), when present, in order:
 * - one entry per `trajectoryKeys` entry (INVARIANT_VIOLATED at `/trajectoryChunks`);
 * - `chunkIndex` is the 1-based position (INVARIANT_VIOLATED at `/trajectoryChunks/{k}/chunkIndex`);
 * - `start < end` (INVARIANT_VIOLATED at `.../endSimTimeSeconds`);
 * - `end <= durationSeconds` (OUT_OF_RANGE at `.../endSimTimeSeconds`);
 * - ordered and non-overlapping: `start >= ` the previous `end` (INVARIANT_VIOLATED at
 *   `.../startSimTimeSeconds`). One issue per defect; out-of-bound values are left to
 *   their base bound (R-01).
 */
function refineTrajectoryChunks(value: ManifestBase, ctx: z.RefinementCtx): void {
  const chunks = value.trajectoryChunks;
  if (chunks === undefined) return;
  if (chunks.length !== value.trajectoryKeys.length) {
    addRefinementIssue(
      ctx,
      ['trajectoryChunks'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'There must be one trajectory chunk range for each trajectory key.',
    );
  }
  const durationOk =
    Number.isInteger(value.durationSeconds) &&
    value.durationSeconds >= MIN_RUN_DURATION_SECONDS &&
    value.durationSeconds <= MAX_RUN_DURATION_SECONDS;
  let previousEnd: number | null = null;
  chunks.forEach((chunk, k) => {
    if (chunk.chunkIndex !== k + 1) {
      addRefinementIssue(
        ctx,
        ['trajectoryChunks', k, 'chunkIndex'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The chunk index must be the 1-based position of its trajectory key.',
      );
    }
    const start = chunk.startSimTimeSeconds;
    const end = chunk.endSimTimeSeconds;
    if (!chunkTimeInRange(start) || !chunkTimeInRange(end)) {
      previousEnd = null;
      return;
    }
    if (start >= end) {
      addRefinementIssue(
        ctx,
        ['trajectoryChunks', k, 'endSimTimeSeconds'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The chunk end time must be after its start time.',
      );
    } else if (durationOk && end > value.durationSeconds) {
      addRefinementIssue(
        ctx,
        ['trajectoryChunks', k, 'endSimTimeSeconds'],
        { fieldCode: 'OUT_OF_RANGE' },
        'The chunk end time must not exceed the run duration.',
      );
    }
    if (previousEnd !== null && start < previousEnd) {
      addRefinementIssue(
        ctx,
        ['trajectoryChunks', k, 'startSimTimeSeconds'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'Chunk time ranges must be ordered and must not overlap.',
      );
    }
    previousEnd = end;
  });
}
/**
 * DC-44 refinement on `signalStateKeys` and `signalStateChunks`, when present, in order:
 * - `signalStateKeys` has no duplicate (DUPLICATE at the second occurrence);
 * - `signalStateChunks` needs `signalStateKeys` and has one entry per key (INVARIANT_VIOLATED at
 *   `/signalStateChunks`);
 * - `chunkIndex` is the 1-based position; `start < end`; `end <= durationSeconds` (OUT_OF_RANGE);
 *   ordered and non-overlapping. Paths and codes mirror `refineTrajectoryChunks`.
 */
function refineSignalStates(value: ManifestBase, ctx: z.RefinementCtx): void {
  const keys = value.signalStateKeys;
  const seen = new Set<string>();
  keys?.forEach((key, index) => {
    if (seen.has(key)) {
      addRefinementIssue(
        ctx,
        ['signalStateKeys', index],
        { fieldCode: 'DUPLICATE' },
        'Each signal state key must be distinct.',
      );
    } else {
      seen.add(key);
    }
  });
  const chunks = value.signalStateChunks;
  if (chunks === undefined) return;
  if (keys === undefined || chunks.length !== keys.length) {
    addRefinementIssue(
      ctx,
      ['signalStateChunks'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'There must be one signal state chunk range for each signal state key.',
    );
  }
  const durationOk =
    Number.isInteger(value.durationSeconds) &&
    value.durationSeconds >= MIN_RUN_DURATION_SECONDS &&
    value.durationSeconds <= MAX_RUN_DURATION_SECONDS;
  let previousEnd: number | null = null;
  chunks.forEach((chunk, k) => {
    if (chunk.chunkIndex !== k + 1) {
      addRefinementIssue(
        ctx,
        ['signalStateChunks', k, 'chunkIndex'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The chunk index must be the 1-based position of its signal state key.',
      );
    }
    const start = chunk.startSeconds;
    const end = chunk.endSeconds;
    if (!chunkTimeInRange(start) || !chunkTimeInRange(end)) {
      previousEnd = null;
      return;
    }
    if (start >= end) {
      addRefinementIssue(
        ctx,
        ['signalStateChunks', k, 'endSeconds'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The chunk end time must be after its start time.',
      );
    } else if (durationOk && end > value.durationSeconds) {
      addRefinementIssue(
        ctx,
        ['signalStateChunks', k, 'endSeconds'],
        { fieldCode: 'OUT_OF_RANGE' },
        'The chunk end time must not exceed the run duration.',
      );
    }
    if (previousEnd !== null && start < previousEnd) {
      addRefinementIssue(
        ctx,
        ['signalStateChunks', k, 'startSeconds'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'Chunk time ranges must be ordered and must not overlap.',
      );
    }
    previousEnd = end;
  });
}
export const ResultManifestSchema = ResultManifestBaseSchema.superRefine((value, ctx) => {
  // routability balance (RF-25 rules, A-13).
  refineRunRoutability(value.routability, ['routability'], ctx);
  // labels contain both required data labels (10.10).
  const labelSet = new Set(value.labels);
  if (!labelSet.has(SIMULATED) || !labelSet.has(SYNTHETIC_DEMAND)) {
    addRefinementIssue(
      ctx,
      ['labels'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'The manifest labels must contain SIMULATED and SYNTHETIC_DEMAND.',
    );
  }

  // trajectoryKeys unique.
  const seenKeys = new Set<string>();
  value.trajectoryKeys.forEach((key, index) => {
    if (seenKeys.has(key)) {
      addRefinementIssue(
        ctx,
        ['trajectoryKeys', index],
        { fieldCode: 'DUPLICATE' },
        'Each trajectory key must be distinct.',
      );
    } else {
      seenKeys.add(key);
    }
  });

  refineTrajectoryChunks(value, ctx);
  refineSignalStates(value, ctx);
  if (value.status !== 'SUCCEEDED') return;

  // SUCCEEDED: metricsKey present.
  if (value.metricsKey === undefined) {
    addRefinementIssue(
      ctx,
      ['metricsKey'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A succeeded manifest must have a metrics key.',
    );
  }
  // SUCCEEDED: at least one trajectory key.
  if (value.trajectoryKeys.length === 0) {
    addRefinementIssue(
      ctx,
      ['trajectoryKeys'],
      { fieldCode: 'TOO_FEW_ITEMS' },
      'A succeeded manifest must have at least one trajectory key.',
    );
  }
  // SUCCEEDED: one artifactChecksums entry for the metrics key and each trajectory
  // key. Guard against a key that is itself out of its own length bound: the base
  // S3-key bound already reported it, so comparing it against the checksum set
  // here would add a misleading second defect (R-01). Skip when any required key
  // or checksummed key is not a valid-length S3 key.
  const required: string[] = [...value.trajectoryKeys];
  if (value.metricsKey !== undefined) required.push(value.metricsKey);
  if (value.edgeMetricsKey !== undefined) required.push(value.edgeMetricsKey);
  if (value.signalStateKeys !== undefined) required.push(...value.signalStateKeys);
  const validKey = (key: string): boolean => key.length >= 1 && key.length <= MAX_S3_KEY_LENGTH;
  const keysInRange =
    required.every(validKey) && value.artifactChecksums.every((entry) => validKey(entry.s3Key));
  if (keysInRange) {
    const checksummed = new Set(value.artifactChecksums.map((entry) => entry.s3Key));
    const missing = required.some((key) => !checksummed.has(key));
    if (missing) {
      addRefinementIssue(
        ctx,
        ['artifactChecksums'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A succeeded manifest must have a checksum for the metrics key and each trajectory and signal state key.',
      );
    }
  }
});

export type ResultManifest = z.infer<typeof ResultManifestSchema>;

// ---------------------------------------------------------------------------
// RunMetrics (10.11)
// ---------------------------------------------------------------------------

/**
 * `RunMetrics` (10.11): `schemaVersion`, `runId` and one finite, non-negative
 * number in [0, MAX_METRIC_VALUE] per D-02 metric, built from `D02_METRICS` so a
 * metric never drops and no extra key appears. `METRIC_UNITS` fixes each unit.
 */
export const RunMetricsSchema = z.strictObject({
  schemaVersion: schemaVersionField('RunMetrics'),
  runId: ID_SCHEMAS.run,
  ...(Object.fromEntries(
    D02_METRICS.map((metric) => [metric, boundedNumber(0, 'MAX_METRIC_VALUE')]),
  ) as Record<(typeof D02_METRICS)[number], ReturnType<typeof boundedNumber>>),
});

export type RunMetrics = z.infer<typeof RunMetricsSchema>;

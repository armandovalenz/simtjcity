#!/usr/bin/env node
// P1 demo Fallback_Seeder — the I/O wrapper around the pure `checkSeedSource`
// core. Requirements 7.3, 7.4, 7.5, 7.6, 7.8; design "Operator scripts".
//
// It copies ONE verified real completed run's artifacts into the canonical `demo`
// run keys so the demo has something to replay while the Fallback_Flag is
// `precomputed`, and labels the seeded run SIMULATED, SYNTHETIC_DEMAND and
// PRECOMPUTED so it is never presented as a live run (product truthfulness rules
// 1–3). It REFUSES to copy anything that is not a verified real SUMO success.
//
// Flow (7.3–7.8):
//   1. Validate `--run-id` against `ID_PATTERNS.run`.
//   2. Read the source run's result manifest and its artifact objects from the
//      SOURCE Environment's Artifact_Bucket (metrics + trajectories).
//   3. Compute each object's real SHA-256 and call `checkSeedSource`.
//   4. ONLY on `ok`: copy the objects to the canonical `demo` run keys (built
//      with the `@simtj/contracts` Key_Builder), then write the demo run record
//      with labels SIMULATED, SYNTHETIC_DEMAND, PRECOMPUTED carrying the original
//      `runId`, completion time and source Environment.
//   5. Print the source run ID, the number of objects copied and the label set,
//      and exit 0 (7.8).
//
// A-09 GAP (requirements A-09): the `PRECOMPUTED` label and the run-record origin
// fields require a `data-contracts` change (Requirement 10 criterion 10 lists
// only SIMULATED and SYNTHETIC_DEMAND today). Until that contract PR merges, the
// label-write path is GATED behind a clear error naming A-09 (see
// `assertPrecomputedLabelAvailable`), so this seeder REFUSES to run rather than
// writing an unlabeled or mislabeled demo run. Everything else is implemented;
// once A-09 lands, delete the gate and use the contract's PRECOMPUTED constant.
//
// This script performs real AWS I/O and must never run inside the pure core or a
// property test. It is driven by `scripts/seed-demo-fallback.sh`.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { checkSeedSource, SeedRefusal } from './lib/seed-check.mjs';

const EXIT_OK = 0;
const EXIT_USAGE = 2;
const EXIT_REFUSED = 1;
const EXIT_BLOCKED_A09 = 6;

// The three Environments an operator may name. The demo is always the target.
const SOURCE_ENVS = Object.freeze(['dev', 'demo']);
const TARGET_ENV = 'demo';

// The IAM role the SUMO Fargate task assumes to write the result manifest. A
// manifest written by any other principal is not a real SUMO execution (7.6).
// The real ARN is environment-specific; the operator passes it, or the Simulation
// stack exports it. Kept as a parameter so the attestation is explicit.
const SUMO_TASK_ROLE_ENV = 'SIMTJ_SUMO_TASK_ROLE_ARN';

/**
 * Resolve `@simtj/contracts` from an operator `.mjs` that lives in `scripts/`,
 * which is not itself a workspace package. The package is a declared dependency
 * of `infrastructure/cdk`, so Node resolves it when the resolution is anchored at
 * that package's manifest. This is the same installed build the property test
 * imports; no copy, no bundling.
 * @returns {Promise<Record<string, unknown>>}
 */
async function loadContracts() {
  const here = dirname(fileURLToPath(import.meta.url));
  const anchor = join(here, '..', 'infrastructure', 'cdk', 'package.json');
  const require = createRequire(pathToFileURL(anchor));
  const entry = require.resolve('@simtj/contracts');
  return import(pathToFileURL(entry).href);
}

/** Parse `--run-id <id>` and `--source-env <env>` from argv; no other flags. */
function parseArgs(argv) {
  /** @type {{ runId?: string, sourceEnv?: string }} */
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--run-id') {
      out.runId = argv[(i += 1)];
    } else if (arg === '--source-env') {
      out.sourceEnv = argv[(i += 1)];
    } else {
      throw new UsageError(`unknown argument: ${arg}`);
    }
  }
  return out;
}

class UsageError extends Error {}

/** Fail loudly if the contracts build does not yet carry the A-09 PRECOMPUTED label. */
function assertPrecomputedLabelAvailable(contracts) {
  if (contracts['PRECOMPUTED'] === undefined) {
    throw new BlockedByA09Error(
      'BLOCKED by requirements A-09: @simtj/contracts does not export a PRECOMPUTED ' +
        'data label yet. The demo Fallback_Seeder must write the run record with ' +
        'SIMULATED, SYNTHETIC_DEMAND and PRECOMPUTED (Requirement 7 criterion 5), ' +
        'but data-contracts Requirement 10 criterion 10 lists only SIMULATED and ' +
        'SYNTHETIC_DEMAND. Land the data-contracts A-09 change (PRECOMPUTED label ' +
        'plus run-record origin fields) before running this seeder. Refusing to ' +
        'write an unlabeled or mislabeled demo run.',
    );
  }
}

class BlockedByA09Error extends Error {}

// --- AWS I/O (thin `aws` CLI shims; the test replaces `aws` with a fake) ------

/**
 * Run the `aws` CLI with the given args, returning stdout; throws on non-zero.
 * Arguments are passed as an array (never a shell string), so no value is
 * interpolated into a shell command.
 * @param {string[]} args
 * @param {{ input?: Buffer }} [opts]
 * @returns {Buffer}
 */
function aws(args, opts = {}) {
  const result = spawnSync('aws', args, { input: opts.input, maxBuffer: 1024 * 1024 * 256 });
  if (result.status !== 0) {
    const stderr = result.stderr ? result.stderr.toString('utf8') : '';
    throw new Error(`aws ${args[0]} ${args[1]} failed (exit ${result.status}): ${stderr.trim()}`);
  }
  return result.stdout;
}

/**
 * Read an object's bytes from S3 into memory.
 * @param {string} bucket
 * @param {string} key
 * @returns {Uint8Array}
 */
function getObjectBytes(bucket, key) {
  // `s3api get-object` writes the body to a file argument; stream to stdout via
  // `/dev/stdout` so nothing touches the local disk.
  const stdout = aws(['s3api', 'get-object', '--bucket', bucket, '--key', key, '/dev/stdout']);
  return new Uint8Array(stdout);
}

/**
 * The manifest-writer principal attested by the SUMO task, read from the object's
 * S3 metadata (`x-amz-meta-writer-role`), which the SUMO task sets when it writes
 * the manifest. Returns an empty string when absent so the gate refuses.
 * @param {string} bucket
 * @param {string} key
 * @returns {string}
 */
function readManifestWriterRole(bucket, key) {
  const head = JSON.parse(
    aws(['s3api', 'head-object', '--bucket', bucket, '--key', key]).toString('utf8'),
  );
  const meta = head && typeof head === 'object' ? head.Metadata : undefined;
  const role = meta && typeof meta === 'object' ? meta['writer-role'] : undefined;
  return typeof role === 'string' ? role : '';
}

/**
 * The last-modified time of the source manifest object, used as the original
 * completion timestamp recorded on the seeded run (7.5). `ResultManifest` has no
 * completion field, so the manifest object's `LastModified` is the authoritative
 * completion time.
 * @param {string} bucket
 * @param {string} key
 * @returns {string}
 */
function readManifestCompletionTime(bucket, key) {
  const head = JSON.parse(
    aws(['s3api', 'head-object', '--bucket', bucket, '--key', key]).toString('utf8'),
  );
  return head && typeof head.LastModified === 'string' ? head.LastModified : '';
}

/**
 * Copy `bytes` to `key` in `bucket` (the demo Artifact_Bucket). Streams the body
 * from stdin so nothing is written to local disk.
 * @param {string} bucket
 * @param {string} key
 * @param {Uint8Array} bytes
 */
function putObjectBytes(bucket, key, bytes) {
  aws(['s3api', 'put-object', '--bucket', bucket, '--key', key, '--body', '/dev/stdin'], {
    input: Buffer.from(bytes),
  });
}

// --- Main --------------------------------------------------------------------

async function main() {
  const contracts = await loadContracts();
  const { parseContract, ID_PATTERNS, runResultManifestKey, runMetricsKey, runTrajectoryKey } =
    /** @type {any} */ (contracts);

  const { runId, sourceEnv } = parseArgs(process.argv.slice(2));

  // Validate --run-id against the contract run-id pattern (7.3).
  if (typeof runId !== 'string' || !ID_PATTERNS.run.test(runId)) {
    throw new UsageError('`--run-id` must be a valid run ID (e.g. run-abc123).');
  }
  if (!SOURCE_ENVS.includes(sourceEnv)) {
    throw new UsageError(`\`--source-env\` must be one of: ${SOURCE_ENVS.join(', ')}.`);
  }

  // The seeder needs a projectId to build canonical keys; the source run belongs
  // to a project, supplied via the environment by the ops wrapper.
  const projectId = process.env['SIMTJ_SEED_PROJECT_ID'];
  if (typeof projectId !== 'string' || !ID_PATTERNS.prj.test(projectId)) {
    throw new UsageError('SIMTJ_SEED_PROJECT_ID must be a valid project ID (prj-...).');
  }

  const sourceBucket = requireEnv('SIMTJ_SOURCE_ARTIFACT_BUCKET');
  const demoBucket = requireEnv('SIMTJ_DEMO_ARTIFACT_BUCKET');
  const expectedRole = requireEnv(SUMO_TASK_ROLE_ENV);

  // 2. Read the source manifest and parse it enough to find its artifact keys.
  const manifestKey = runResultManifestKey({ projectId, runId });
  const manifestBytes = getObjectBytes(sourceBucket, manifestKey);
  /** @type {unknown} */
  let manifestJson;
  try {
    manifestJson = JSON.parse(Buffer.from(manifestBytes).toString('utf8'));
  } catch {
    fail(SeedRefusal.INVALID_MANIFEST, 'source manifest is not valid JSON');
    return;
  }

  // Collect the artifact objects named by the manifest's artifactChecksums into
  // an in-memory map keyed by S3 key, so the pure core can verify them.
  const parsedForKeys = parseContract('ResultManifest', manifestJson);
  /** @type {Map<string, Uint8Array>} */
  const objects = new Map();
  if (parsedForKeys.ok) {
    for (const entry of parsedForKeys.value.artifactChecksums) {
      objects.set(entry.s3Key, getObjectBytes(sourceBucket, entry.s3Key));
    }
  }

  // 3. The writer-role attestation comes from the source manifest object metadata.
  const writer = {
    manifestWriterRole: readManifestWriterRole(sourceBucket, manifestKey),
    expectedRole,
  };

  // 4. The gate. Copy NOTHING unless it returns ok (7.3, 7.4, 7.6).
  const verdict = checkSeedSource(parseContract, manifestJson, objects, writer);
  if (!verdict.ok) {
    fail(verdict.reason, refusalMessage(verdict.reason));
    return;
  }

  // A-09 gate: refuse before any write if the contract cannot label the run.
  assertPrecomputedLabelAvailable(contracts);

  // --- Everything below is reached only once A-09 lands and the run verifies. ---

  const manifest = parsedForKeys.ok ? parsedForKeys.value : {};
  const completedAt = readManifestCompletionTime(sourceBucket, manifestKey);

  // Copy each verified object to its canonical demo run key. The keys are the
  // same relative shape in the demo bucket; the Key_Builder rejects a malformed
  // id, so a bad projectId/runId never produces a key.
  let copied = 0;
  for (const entry of manifest.artifactChecksums) {
    const bytes = objects.get(entry.s3Key);
    const demoKey = toDemoKey(entry.s3Key, manifestKey, {
      runMetricsKey,
      runTrajectoryKey,
      projectId,
      runId,
    });
    putObjectBytes(demoBucket, demoKey, bytes);
    copied += 1;
  }
  // Copy the manifest object itself last so a partially-seeded run is never
  // discoverable through its manifest.
  putObjectBytes(demoBucket, runResultManifestKey({ projectId, runId }), manifestBytes);
  copied += 1;

  // Write the demo run record with the three labels and the provenance (7.5).
  // Uses the A-09 PRECOMPUTED constant now that `assertPrecomputedLabelAvailable`
  // passed.
  const labels = [contracts['SIMULATED'], contracts['SYNTHETIC_DEMAND'], contracts['PRECOMPUTED']];
  writeDemoRunRecord({
    runId,
    labels,
    originRunId: manifest.runId ?? runId,
    completedAt,
    sourceEnv,
    manifestSha256: `sha256:${createHash('sha256').update(manifestBytes).digest('hex')}`,
  });

  // 5. Report (7.8).
  process.stdout.write(
    `Seeded demo run: runId=${runId} objectsCopied=${copied} labels=${labels.join(',')}\n`,
  );
  process.exitCode = EXIT_OK;
}

/**
 * Map a source artifact S3 key to its canonical `demo` run key. The metrics and
 * manifest keys are rebuilt from the Key_Builder; trajectory chunk keys keep
 * their chunk index. A source key that is neither is copied under the same
 * relative shape via the builders, never by string splicing.
 */
function toDemoKey(sourceKey, manifestKey, { runMetricsKey, runTrajectoryKey, projectId, runId }) {
  if (sourceKey === manifestKey) return sourceKey;
  const metrics = runMetricsKey({ projectId, runId });
  if (sourceKey.endsWith('/outputs/metrics.json')) return metrics;
  const chunk = /\/outputs\/trajectories-([0-9]{4})\.json\.gz$/.exec(sourceKey);
  if (chunk) return runTrajectoryKey({ projectId, runId, chunkIndex: Number(chunk[1]) });
  // Unknown artifact shape: keep the same canonical key (same project/run keyspace).
  return sourceKey;
}

/**
 * Write the demo run record to the Metadata table. Placeholder for the DynamoDB
 * `put-item` call; the record shape (origin fields + PRECOMPUTED) depends on the
 * A-09 contract change and is finalized when that lands. Structured here so the
 * I/O surface and provenance fields are explicit.
 */
function writeDemoRunRecord(record) {
  // Intentionally minimal: the authoritative run-record shape and the Metadata
  // table name arrive with the A-09 contract change (origin fields on the run
  // record). The call is gated upstream by `assertPrecomputedLabelAvailable`, so
  // this is never reached until the contract can describe the record.
  const tableName = requireEnv('SIMTJ_DEMO_METADATA_TABLE');
  const item = JSON.stringify({
    PK: { S: `RUN#${record.runId}` },
    SK: { S: 'META' },
    labels: { SS: record.labels },
    originRunId: { S: record.originRunId },
    completedAt: { S: record.completedAt },
    sourceEnv: { S: record.sourceEnv },
    manifestSha256: { S: record.manifestSha256 },
    env: { S: TARGET_ENV },
  });
  aws(['dynamodb', 'put-item', '--table-name', tableName, '--item', item]);
}

/** A human-readable line for each refusal reason; no object bytes or secrets. */
function refusalMessage(reason) {
  switch (reason) {
    case SeedRefusal.INVALID_MANIFEST:
      return 'source manifest is not a valid ResultManifest';
    case SeedRefusal.NOT_SUCCEEDED:
      return 'source run did not succeed (status is not SUCCEEDED)';
    case SeedRefusal.BAD_SUMO_VERSION:
      return 'source manifest sumoVersion fails the contract pattern';
    case SeedRefusal.NOT_SUMO_WRITTEN:
      return 'source manifest was not written by the SUMO task role';
    case SeedRefusal.MISSING_OBJECT:
      return 'a checksummed artifact object is missing from the source run';
    case SeedRefusal.CHECKSUM_MISMATCH:
      return 'an artifact object SHA-256 does not match the stored checksum';
    default:
      return 'source run refused';
  }
}

/** Print a refusal and set the non-zero exit code; copy nothing (7.4). */
function fail(reason, detail) {
  process.stderr.write(`REFUSED (${reason}): ${detail}\n`);
  process.exitCode = EXIT_REFUSED;
}

/** Require an environment variable or throw a usage error (name only, no value). */
function requireEnv(name) {
  const value = process.env[name];
  if (typeof value !== 'string' || value.length === 0) {
    throw new UsageError(`missing required environment variable: ${name}`);
  }
  return value;
}

main().catch((error) => {
  if (error instanceof BlockedByA09Error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = EXIT_BLOCKED_A09;
    return;
  }
  if (error instanceof UsageError) {
    process.stderr.write(
      `usage: seed-demo-fallback.mjs --source-env <dev|demo> --run-id <runId>\n${error.message}\n`,
    );
    process.exitCode = EXIT_USAGE;
    return;
  }
  process.stderr.write(`${error instanceof Error ? error.message : 'unexpected failure'}\n`);
  process.exitCode = EXIT_REFUSED;
});

// Pure verification core for the P1 demo Fallback_Seeder (`scripts/seed-demo-fallback.sh`
// → `scripts/seed-demo-fallback.mjs`). Requirements 7.3, 7.4, 7.6; design "Correctness
// Properties" Property 18.
//
// `checkSeedSource` decides whether a source run may be copied into the `demo`
// Environment as precomputed replay data. It is the truthfulness gate behind the
// product rule that a demo replay is only ever a VERIFIED real SUCCEEDED run,
// never fabricated: it returns `ok` only when the source manifest validates as a
// `ResultManifest`, the run really succeeded, its `sumoVersion` is real, the
// manifest was written by the authoritative SUMO task role, and every artifact's
// stored SHA-256 matches the actual object's computed SHA-256. On any defect it
// returns the FIRST failing reason in a fixed `SeedRefusal` order.
//
// This module is PURE: it takes the manifest JSON, an in-memory map of object
// bytes and the writer-role attestation as arguments and performs NO file or S3
// I/O and reads no clock or environment. The I/O wrapper (`seed-demo-fallback.mjs`)
// supplies the real S3 bytes and the real manifest-writer principal; this keeps
// the fast-check property test (task 25.9) able to feed synthetic inputs.
//
// `@simtj/contracts` is loaded from the caller through `parseContract` rather than
// imported here, so the core stays framework-free and trivially testable. The
// wrapper (and the property test) pass the real `parseContract`.

import { createHash } from 'node:crypto';

/**
 * The reasons the Fallback_Seeder may refuse a source run, matching
 * design `SeedRefusal`. The checks are applied in THIS order and the first
 * failing reason is returned (design Property 18: "otherwise it returns the
 * first failing reason in SeedRefusal order"):
 *
 *  1. INVALID_MANIFEST  — the source JSON is not a valid `ResultManifest` (7.3).
 *  2. NOT_SUCCEEDED     — `status` is not `SUCCEEDED` (7.4).
 *  3. BAD_SUMO_VERSION  — `sumoVersion` fails the contract pattern (7.4).
 *  4. NOT_SUMO_WRITTEN  — the manifest was not written by the SUMO task role (7.6).
 *  5. MISSING_OBJECT    — an `artifactChecksums` entry names an object that is
 *                         absent from the object map (7.3).
 *  6. CHECKSUM_MISMATCH — a present object's SHA-256 differs from the stored
 *                         checksum (7.3, 7.4).
 *
 * @readonly
 * @enum {string}
 */
export const SeedRefusal = Object.freeze({
  INVALID_MANIFEST: 'INVALID_MANIFEST',
  NOT_SUCCEEDED: 'NOT_SUCCEEDED',
  BAD_SUMO_VERSION: 'BAD_SUMO_VERSION',
  NOT_SUMO_WRITTEN: 'NOT_SUMO_WRITTEN',
  MISSING_OBJECT: 'MISSING_OBJECT',
  CHECKSUM_MISMATCH: 'CHECKSUM_MISMATCH',
});

/**
 * The order the checks run in; the first failing one is reported. Kept as data
 * so the reference predicate in the property test can mirror it exactly.
 * @type {readonly string[]}
 */
export const SEED_REFUSAL_ORDER = Object.freeze([
  SeedRefusal.INVALID_MANIFEST,
  SeedRefusal.NOT_SUCCEEDED,
  SeedRefusal.BAD_SUMO_VERSION,
  SeedRefusal.NOT_SUMO_WRITTEN,
  SeedRefusal.MISSING_OBJECT,
  SeedRefusal.CHECKSUM_MISMATCH,
]);

// `sumoVersion` form `^[0-9]+\.[0-9]+\.[0-9]+` (contract `SumoVersionSchema`,
// 10.9). `parseContract` already enforces this, so a parsed manifest always
// passes; the independent re-check keeps BAD_SUMO_VERSION a distinct, nameable
// reason for Requirement 7.4 and guards against the contract pattern loosening.
const SUMO_VERSION_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+/;

// A stored artifact checksum is `sha256:` + 64 lowercase hex (contract
// `Sha256ChecksumSchema`, 4.4). The computed digest is compared in this form.
const CHECKSUM_PREFIX = 'sha256:';

/**
 * The SHA-256 of `bytes` as the contract checksum string `sha256:<64 hex>`.
 * Pure: hashing in-memory bytes touches no I/O.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function sha256Checksum(bytes) {
  return CHECKSUM_PREFIX + createHash('sha256').update(bytes).digest('hex');
}

/**
 * @typedef {'INVALID_MANIFEST' | 'NOT_SUCCEEDED' | 'BAD_SUMO_VERSION'
 *   | 'NOT_SUMO_WRITTEN' | 'MISSING_OBJECT' | 'CHECKSUM_MISMATCH'} SeedRefusalReason
 */

/**
 * @typedef {{ ok: true } | { ok: false, reason: SeedRefusalReason }} SeedCheckResult
 */

/**
 * Decide whether the source run may be seeded into the `demo` Environment.
 *
 * Returns `{ ok: true }` only when ALL hold; otherwise `{ ok: false, reason }`
 * with the first failing `SeedRefusal`:
 *
 *  - `parseContract('ResultManifest', manifestJson)` succeeds (7.3);
 *  - the parsed `status` is `SUCCEEDED` (7.4) — RF-08 then guarantees
 *    `metricsKey`, at least one `trajectoryKeys` and one `artifactChecksums`
 *    entry per required key, so a SUCCEEDED manifest is a real completed run;
 *  - `sumoVersion` matches the contract pattern (7.4);
 *  - the manifest was written by the authoritative SUMO task role, i.e.
 *    `writer.manifestWriterRole === writer.expectedRole` (7.6) — a run without a
 *    manifest written by the SUMO task is not a real SUMO execution;
 *  - every `artifactChecksums` entry names an object present in `objects` (7.3)
 *    whose computed SHA-256 equals the stored `checksum` (7.3, 7.4).
 *
 * PURE. `parseContract` is injected (the `@simtj/contracts` export), `objects`
 * is an in-memory byte map keyed by S3 key, and `writer` carries the attested
 * manifest-writer role and the expected SUMO task role. No I/O, no clock.
 *
 * @param {(name: 'ResultManifest', input: unknown) =>
 *   ({ ok: true, value: Record<string, unknown> } | { ok: false, issues: unknown })} parseContract
 *   The `@simtj/contracts` validation adapter, bound to the `ResultManifest`
 *   contract by the caller passing the name through.
 * @param {unknown} manifestJson The source run's result manifest, as parsed JSON.
 * @param {ReadonlyMap<string, Uint8Array>} objects
 *   The source run's S3 objects, keyed by their canonical S3 key.
 * @param {{ manifestWriterRole: string, expectedRole: string }} writer
 *   The attested principal/role that wrote the manifest, and the role the
 *   authoritative SUMO task runs as.
 * @returns {SeedCheckResult}
 */
export function checkSeedSource(parseContract, manifestJson, objects, writer) {
  // 1. INVALID_MANIFEST — must validate as a ResultManifest (7.3).
  const parsed = parseContract('ResultManifest', manifestJson);
  if (!parsed.ok) return { ok: false, reason: SeedRefusal.INVALID_MANIFEST };
  const manifest = parsed.value;

  // 2. NOT_SUCCEEDED — only a real completed run may seed the demo (7.4).
  if (manifest['status'] !== 'SUCCEEDED') {
    return { ok: false, reason: SeedRefusal.NOT_SUCCEEDED };
  }

  // 3. BAD_SUMO_VERSION — a real SUMO version, never a placeholder (7.4).
  const sumoVersion = manifest['sumoVersion'];
  if (typeof sumoVersion !== 'string' || !SUMO_VERSION_PATTERN.test(sumoVersion)) {
    return { ok: false, reason: SeedRefusal.BAD_SUMO_VERSION };
  }

  // 4. NOT_SUMO_WRITTEN — the manifest must come from the SUMO task role (7.6):
  //    a run without a manifest written by the SUMO task is not a real SUMO run.
  if (
    typeof writer.manifestWriterRole !== 'string' ||
    writer.manifestWriterRole.length === 0 ||
    writer.manifestWriterRole !== writer.expectedRole
  ) {
    return { ok: false, reason: SeedRefusal.NOT_SUMO_WRITTEN };
  }

  // 5 & 6. Every checksummed artifact must be present (MISSING_OBJECT) and its
  //         bytes must hash to the stored checksum (CHECKSUM_MISMATCH) (7.3, 7.4).
  //         RF-08 already guarantees a SUCCEEDED manifest has a checksum entry
  //         for the metrics key and every trajectory key, so verifying every
  //         `artifactChecksums` entry covers all seeded objects.
  const entries = Array.isArray(manifest['artifactChecksums']) ? manifest['artifactChecksums'] : [];
  for (const entry of entries) {
    if (!objects.has(entry.s3Key)) {
      return { ok: false, reason: SeedRefusal.MISSING_OBJECT };
    }
  }
  for (const entry of entries) {
    const bytes = objects.get(entry.s3Key);
    if (bytes === undefined || sha256Checksum(bytes) !== entry.checksum) {
      return { ok: false, reason: SeedRefusal.CHECKSUM_MISMATCH };
    }
  }

  return { ok: true };
}

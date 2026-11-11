// Feature: infrastructure-security, Property 18: The fallback seeder copies only verified real runs
//
// Property 18 (design "Correctness Properties"; Requirements 7.3, 7.4, 7.6):
// `checkSeedSource(parseContract, manifestJson, objects, writer)` returns
// `{ ok: true }` IFF the source is a VERIFIED real run — i.e. ALL of:
//   (a) the manifest parses as a `ResultManifest` (parseContract ok)        (7.3)
//   (b) `status === 'SUCCEEDED'`                                            (7.4)
//   (c) `sumoVersion` matches `^[0-9]+\.[0-9]+\.[0-9]+`                      (7.4)
//   (d) `writer.manifestWriterRole === writer.expectedRole` (non-empty)     (7.6)
//   (e) every `artifactChecksums` entry's object is present in `objects`
//       and its real SHA-256 equals the stored checksum                  (7.3, 7.4)
// — and when NOT ok the returned `reason` is the FIRST failing check in
// `SEED_REFUSAL_ORDER`.
//
// The generator builds a genuinely-ok base: a VALID SUCCEEDED `ResultManifest`
// drawn from the contracts `resultManifestArbitrary`, whose `artifactChecksums`
// are REBUILT so each entry's checksum is the real `sha256:<hex>` of bytes this
// test controls (the contracts arbitrary fills checksums with fixed placeholder
// digests that match no real bytes, so the valid case is constructed here by
// replacing those placeholders with the real SHA-256 of generated object bytes
// and a writer whose roles agree). Random MUTATIONS then each break exactly one
// condition (corrupt the manifest, flip status, bad sumoVersion, writer-role
// mismatch, drop an object, or tamper bytes). For every generated case the
// EXPECTED verdict is re-derived INDEPENDENTLY here — which checks pass and which
// is the first failing one per `SEED_REFUSAL_ORDER` — and `checkSeedSource` is
// asserted to match it exactly. That proves both the "only verified real runs"
// direction and the refusal ordering, without reusing the implementation logic.
//
// Validates: Requirements 7.3, 7.4, 7.6

import { parseContract } from '@simtj/contracts';
import { resultManifestArbitrary } from '@simtj/contracts/testing';
import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

// --- Module under test, loaded by URL href ---------------------------------
//
// The repo pins no `.d.ts` for `scripts/lib/seed-check.mjs` and the CDK tsconfig
// has `allowJs` off, so a static import of the `.mjs` would fail typecheck with
// TS7016. Resolving the specifier to a URL href (the pattern p17 uses) keeps the
// exact relative path from `test/properties/` while giving the exports a locally
// declared type instead of an implicit `any`.

type SeedRefusalReason =
  | 'INVALID_MANIFEST'
  | 'NOT_SUCCEEDED'
  | 'BAD_SUMO_VERSION'
  | 'NOT_SUMO_WRITTEN'
  | 'MISSING_OBJECT'
  | 'CHECKSUM_MISMATCH';

type SeedCheckResult = { ok: true } | { ok: false; reason: SeedRefusalReason };

interface SeedWriter {
  manifestWriterRole: string;
  expectedRole: string;
}

type ParseContractFn = typeof parseContract;

type CheckSeedSourceFn = (
  parseContract: ParseContractFn,
  manifestJson: unknown,
  objects: ReadonlyMap<string, Uint8Array>,
  writer: SeedWriter,
) => SeedCheckResult;

interface SeedCheckModule {
  checkSeedSource: CheckSeedSourceFn;
  SeedRefusal: Readonly<Record<SeedRefusalReason, SeedRefusalReason>>;
  SEED_REFUSAL_ORDER: readonly SeedRefusalReason[];
}

const moduleHref = new URL('../../../../scripts/lib/seed-check.mjs', import.meta.url).href;
const { checkSeedSource, SEED_REFUSAL_ORDER } = (await import(moduleHref)) as SeedCheckModule;

// The sumoVersion form the implementation re-checks, mirrored here for the
// independent reference predicate (contract `SumoVersionSchema`, 10.9).
const SUMO_VERSION_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+/;
const CHECKSUM_PREFIX = 'sha256:';

/** The contract checksum string `sha256:<64 hex>` for `bytes`. */
function sha256Checksum(bytes: Uint8Array): string {
  return CHECKSUM_PREFIX + createHash('sha256').update(bytes).digest('hex');
}

// --- Mutations -------------------------------------------------------------
//
// `none` leaves the genuinely-ok case intact. Each other kind breaks exactly one
// condition. `mismatchWriter` carries a concrete replacement role so a role that
// differs from `expectedRole` is always produced (including the empty-string and
// otherwise-equal edge). `dropObject` / `tamperObject` carry an index that is
// taken modulo the artifact count so they always hit a real entry when one
// exists (and degrade to no-ops when there are none, which the reference models).

type Mutation =
  | { kind: 'none' }
  | { kind: 'corruptManifest' }
  | { kind: 'notSucceeded'; status: string }
  | { kind: 'badSumoVersion'; version: string }
  | { kind: 'mismatchWriter'; writerRole: string }
  | { kind: 'dropObject'; index: number }
  | { kind: 'tamperObject'; index: number };

const mutationArb: fc.Arbitrary<Mutation> = fc.oneof(
  fc.constant<Mutation>({ kind: 'none' }),
  fc.constant<Mutation>({ kind: 'corruptManifest' }),
  fc
    .constantFrom('FAILED', 'CANCELLED', 'RUNNING', 'succeeded', '')
    .map((status): Mutation => ({ kind: 'notSucceeded', status })),
  fc
    .constantFrom('1.2', 'v1.2.3', 'latest', 'dev', '1.2.x', '')
    .map((version): Mutation => ({ kind: 'badSumoVersion', version })),
  fc
    .constantFrom('', 'some-other-role', 'arn:aws:iam::role/intruder')
    .map((writerRole): Mutation => ({ kind: 'mismatchWriter', writerRole })),
  fc.nat({ max: 20 }).map((index): Mutation => ({ kind: 'dropObject', index })),
  fc.nat({ max: 20 }).map((index): Mutation => ({ kind: 'tamperObject', index })),
);

// A manifest that is guaranteed to fail `parseContract` (not an object).
const CORRUPT_MANIFEST: unknown = 'not-a-manifest';

interface Case {
  manifestJson: unknown;
  objects: Map<string, Uint8Array>;
  writer: SeedWriter;
  // Independent re-derivation of whether each ordered check passes.
  expectedOk: boolean;
  expectedReason: SeedRefusalReason | undefined;
}

// The authoritative SUMO task role the writer attestation is compared against.
const EXPECTED_ROLE = 'arn:aws:iam::123456789012:role/SimTJ-Sim-SumoTaskRole';

/**
 * Build a (possibly-mutated) case from a VALID SUCCEEDED manifest and a byte
 * seed. The base case is genuinely ok: real-SHA-256 checksums over bytes placed
 * in the object map and a writer whose roles agree. The mutation then breaks one
 * condition, and the EXPECTED verdict is re-derived here from the mutated state
 * — never from `checkSeedSource`.
 */
function buildCase(
  manifest: Record<string, unknown>,
  byteSeeds: number[],
  mutation: Mutation,
): Case {
  // Rebuild artifactChecksums so every entry's checksum is the real SHA-256 of
  // bytes we control, keyed by the manifest's own s3Key. The arbitrary always
  // yields at least a metrics-key entry for a SUCCEEDED manifest.
  const baseEntries = Array.isArray(manifest['artifactChecksums'])
    ? (manifest['artifactChecksums'] as { s3Key: string; checksum: string }[])
    : [];

  const objects = new Map<string, Uint8Array>();
  const entries = baseEntries.map((entry, i) => {
    // Deterministic, per-entry distinct bytes so each object hashes uniquely.
    const seed = byteSeeds[i % Math.max(byteSeeds.length, 1)] ?? 0;
    const bytes = Uint8Array.from([seed & 0xff, i & 0xff, (seed >> 8) & 0xff, (i * 7) & 0xff]);
    objects.set(entry.s3Key, bytes);
    return { s3Key: entry.s3Key, checksum: sha256Checksum(bytes) };
  });

  let manifestJson: unknown = { ...manifest, artifactChecksums: entries };
  const writer: SeedWriter = {
    manifestWriterRole: EXPECTED_ROLE,
    expectedRole: EXPECTED_ROLE,
  };

  // Apply the single mutation.
  switch (mutation.kind) {
    case 'none':
      break;
    case 'corruptManifest':
      manifestJson = CORRUPT_MANIFEST;
      break;
    case 'notSucceeded':
      manifestJson = { ...manifest, artifactChecksums: entries, status: mutation.status };
      break;
    case 'badSumoVersion':
      manifestJson = { ...manifest, artifactChecksums: entries, sumoVersion: mutation.version };
      break;
    case 'mismatchWriter':
      writer.manifestWriterRole = mutation.writerRole;
      break;
    case 'dropObject': {
      const target = entries.length > 0 ? entries[mutation.index % entries.length] : undefined;
      if (target !== undefined) objects.delete(target.s3Key);
      break;
    }
    case 'tamperObject': {
      const target = entries.length > 0 ? entries[mutation.index % entries.length] : undefined;
      const original = target === undefined ? undefined : objects.get(target.s3Key);
      if (target !== undefined && original !== undefined) {
        // Flip the first byte so the stored checksum no longer matches.
        const tampered = Uint8Array.from(original);
        tampered[0] = ((tampered[0] ?? 0) + 1) & 0xff;
        objects.set(target.s3Key, tampered);
      }
      break;
    }
  }

  // --- Independent reference: re-derive the expected verdict ---------------
  // Re-run the SAME ordered checks against the mutated state, using the real
  // parseContract for (a) so the test and implementation agree on validity, but
  // computing (b)-(e) directly from the mutated values and object map.
  const parsed = parseContract('ResultManifest', manifestJson);

  let reason: SeedRefusalReason | undefined;
  if (!parsed.ok) {
    reason = 'INVALID_MANIFEST';
  } else {
    const m = parsed.value as Record<string, unknown>;
    const sumoVersion = m['sumoVersion'];
    const refEntries = Array.isArray(m['artifactChecksums'])
      ? (m['artifactChecksums'] as { s3Key: string; checksum: string }[])
      : [];
    if (m['status'] !== 'SUCCEEDED') {
      reason = 'NOT_SUCCEEDED';
    } else if (typeof sumoVersion !== 'string' || !SUMO_VERSION_PATTERN.test(sumoVersion)) {
      reason = 'BAD_SUMO_VERSION';
    } else if (
      typeof writer.manifestWriterRole !== 'string' ||
      writer.manifestWriterRole.length === 0 ||
      writer.manifestWriterRole !== writer.expectedRole
    ) {
      reason = 'NOT_SUMO_WRITTEN';
    } else if (refEntries.some((entry) => !objects.has(entry.s3Key))) {
      reason = 'MISSING_OBJECT';
    } else if (
      refEntries.some((entry) => {
        const bytes = objects.get(entry.s3Key);
        return bytes === undefined || sha256Checksum(bytes) !== entry.checksum;
      })
    ) {
      reason = 'CHECKSUM_MISMATCH';
    }
  }

  return {
    manifestJson,
    objects,
    writer,
    expectedOk: reason === undefined,
    expectedReason: reason,
  };
}

// A base manifest arbitrary forced to the SUCCEEDED branch so the ok case is
// reachable; non-SUCCEEDED coverage comes from the `notSucceeded` mutation,
// which the reference models exactly.
const succeededManifestArb: fc.Arbitrary<Record<string, unknown>> = resultManifestArbitrary
  .filter((m) => m.status === 'SUCCEEDED')
  .map((m) => m as unknown as Record<string, unknown>);

// Per-artifact byte seeds; bounded, and long enough to vary the small artifact
// counts the contracts arbitrary produces.
const byteSeedsArb = fc.array(fc.nat({ max: 65535 }), { minLength: 1, maxLength: 12 });

describe('Feature: infrastructure-security', () => {
  it('Property 18: The fallback seeder copies only verified real runs (Validates: Requirements 7.3, 7.4, 7.6)', () => {
    fc.assert(
      fc.property(
        succeededManifestArb,
        byteSeedsArb,
        mutationArb,
        (manifest, byteSeeds, mutation) => {
          const testCase = buildCase(manifest, byteSeeds, mutation);

          const result = checkSeedSource(
            parseContract,
            testCase.manifestJson,
            testCase.objects,
            testCase.writer,
          );

          if (testCase.expectedOk) {
            // IFF direction (verified real run ⇒ ok): every ordered check passes.
            expect(result).toEqual({ ok: true });
          } else {
            // Refusal with the FIRST failing reason in SEED_REFUSAL_ORDER.
            expect(result.ok).toBe(false);
            expect(testCase.expectedReason).not.toBeUndefined();
            expect(result).toEqual({ ok: false, reason: testCase.expectedReason });
            // The returned reason is a known member of the fixed order.
            if (!result.ok) {
              expect(SEED_REFUSAL_ORDER).toContain(result.reason);
            }
          }

          // Determinism: identical inputs yield an identical verdict.
          expect(
            checkSeedSource(
              parseContract,
              testCase.manifestJson,
              testCase.objects,
              testCase.writer,
            ),
          ).toEqual(result);
        },
      ),
    );
  });
});

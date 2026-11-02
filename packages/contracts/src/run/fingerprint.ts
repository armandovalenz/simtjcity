// Run fingerprint (Requirement 21; design "Fingerprint (run/fingerprint.ts)").
//
// `computeRunFingerprint` is a pure function (its only side effect is the
// SHA-256 hash primitive) that turns the exact 8 run inputs of 21.1 into one
// deterministic `sha256:<64 hex>` value, so two runs with identical inputs are
// recognized as identical in both languages (the Python twin is
// `simtj_contracts.fingerprint.compute_run_fingerprint`).
//
// The inputs are validated against the strict `RunFingerprintInputsSchema`
// before hashing; invalid input throws `ContractValidationError` (its message
// and issues never include the rejected value). The hash is SHA-256 over the
// RFC 8785 (JCS) serialization of an object holding exactly those 8 fields,
// through the one shared `canonicalJson` / `sha256Hex`, so TS and Python format
// the JSON and the digest identically (21.2, 21.3).

import { z } from 'zod';
import { canonicalJson, sha256Hex } from '../canonical-json.js';
import { ContractValidationError, toContractIssues } from '../errors/adapter.js';
import { boundedInt } from '../primitives/bounded.js';
import { Sha256ChecksumSchema, type Sha256Checksum } from '../primitives/checksum.js';
import { ID_SCHEMAS, VersionIdSchema } from '../primitives/ids.js';
import { SumoVersionSchema } from './run.js';

/**
 * The exactly-8 inputs of a run fingerprint (21.1). Strict, so any extra or
 * missing field is rejected before hashing. Each field reuses the same primitive
 * as its home Contract: the IDs and version from `Run`, the two checksums in the
 * `sha256:<64 hex>` form, `sumoVersion` in the `Run`/`ResultManifest` form, and
 * `seed` / `durationSeconds` with the `Run` bounds.
 */
export const RunFingerprintInputsSchema = z.strictObject({
  networkRevisionId: ID_SCHEMAS.net,
  scenarioVersionId: VersionIdSchema,
  interventionsChecksum: Sha256ChecksumSchema,
  demandRevisionId: ID_SCHEMAS.demand,
  sumoVersion: SumoVersionSchema,
  seed: boundedInt(0, 'MAX_SEED'),
  durationSeconds: boundedInt('MIN_RUN_DURATION_SECONDS', 'MAX_RUN_DURATION_SECONDS'),
  sumoConfigChecksum: Sha256ChecksumSchema,
});

export type RunFingerprintInputs = z.infer<typeof RunFingerprintInputsSchema>;

/**
 * The deterministic fingerprint of a run's inputs (21.2): `sha256:` followed by
 * 64 lowercase hex characters.
 *
 * 1. Validate `inputs` against `RunFingerprintInputsSchema`; a bad value throws
 *    `ContractValidationError` before any hashing, without echoing the value.
 * 2. Serialize the parsed object (exactly the 8 fields) with JCS.
 * 3. Return `sha256:` + the lowercase hex SHA-256 of its UTF-8 bytes.
 *
 * The inputs are strings and integers only, so JCS number formatting is never
 * exercised beyond integers; TS and Python therefore produce the same bytes and
 * the same digest for equal inputs (21.3).
 */
export function computeRunFingerprint(inputs: RunFingerprintInputs): Sha256Checksum {
  const parsed = RunFingerprintInputsSchema.safeParse(inputs, { reportInput: true });
  if (!parsed.success) {
    throw new ContractValidationError(
      'invalid run fingerprint inputs',
      toContractIssues(parsed.error),
    );
  }
  return `sha256:${sha256Hex(canonicalJson(parsed.data))}`;
}
